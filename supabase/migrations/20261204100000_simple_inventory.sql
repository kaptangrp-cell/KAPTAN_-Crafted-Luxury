BEGIN;
-- Additive migration. Original identities, quantities and operational history remain intact.
CREATE TABLE public.inventory_upgrade_backup AS
 SELECT 'products'::text AS source, to_jsonb(p) AS record, now() AS backed_up_at FROM public.products p
 UNION ALL SELECT 'product_variants',to_jsonb(v),now() FROM public.product_variants v
 UNION ALL SELECT 'inventory_units',to_jsonb(u),now() FROM public.inventory_units u
 UNION ALL SELECT 'inventory_events',to_jsonb(e),now() FROM public.inventory_events e;
ALTER TABLE public.inventory_upgrade_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_upgrade_backup FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.inventory_upgrade_backup TO service_role;
ALTER TABLE public.inventory_units ADD COLUMN barcode_enabled boolean NOT NULL DEFAULT true;
-- Lost units use the existing damaged accounting state, with a separate loss marker.
ALTER TABLE public.inventory_units ADD COLUMN is_lost boolean NOT NULL DEFAULT false;
ALTER TABLE public.inventory_units ADD CONSTRAINT inventory_lost_state CHECK (NOT is_lost OR state='damaged');
CREATE TABLE public.inventory_locations(name text PRIMARY KEY CHECK(length(trim(name)) BETWEEN 1 AND 80), active boolean NOT NULL DEFAULT true);
INSERT INTO public.inventory_locations(name) SELECT DISTINCT location FROM public.inventory_units ON CONFLICT DO NOTHING;
INSERT INTO public.inventory_locations(name) VALUES ('Warehouse'),('Shop'),('Market Stall'),('In Transit') ON CONFLICT DO NOTHING;
ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_locations FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.inventory_locations TO service_role;
CREATE FUNCTION public.inventory_simple_read() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT (is_admin() OR EXISTS(SELECT 1 FROM warehouse_staff WHERE user_id=auth.uid() AND cardinality(permissions)>0)) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 RETURN warehouse_access() || jsonb_build_object(
 'products',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'stock',p.stock_quantity,'managed',p.qr_inventory,'variants',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'name',v.variant_value,'stock',v.stock_quantity,'active',v.is_available) ORDER BY v.variant_value),'[]') FROM product_variants v WHERE v.product_id=p.id)) ORDER BY p.name),'[]') FROM products p),
 'locations',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.name),'[]') FROM inventory_locations l),
 'units',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]') FROM (SELECT u.*,p.name,p.sku,v.variant_value AS variant,CASE WHEN u.is_lost THEN 'lost' WHEN u.state='available' THEN 'in_stock' WHEN u.state IN ('packed','reserved') THEN 'reserved' WHEN u.state IN ('dispatched','sold') THEN 'sold' WHEN u.state='quarantine' THEN 'returned' ELSE u.state END AS status FROM inventory_units u JOIN products p ON p.id=u.product_id JOIN product_variants v ON v.id=u.variant_id) x),
 'events',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id DESC),'[]') FROM (SELECT e.*,u.unit_number,p.name FROM inventory_events e JOIN inventory_units u ON u.id=e.unit_id JOIN products p ON p.id=u.product_id ORDER BY e.id DESC LIMIT 500) x));
END $$;
CREATE FUNCTION public.inventory_simple_write(p_operation uuid,p_action text,p_data jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior warehouse_operations; body jsonb; result jsonb; line jsonb; u inventory_units; p products; v product_variants; ids uuid[]; target text; loc text; why text; n integer; vid uuid; total integer; permission text;
BEGIN
 permission=CASE WHEN p_action IN ('add','transfer','barcode') THEN 'receive' WHEN p_action='status' THEN CASE p_data->>'status' WHEN 'sold' THEN 'sell' WHEN 'returned' THEN 'return' ELSE 'inspect' END ELSE 'admin' END;
 IF p_action='status' AND p_data->>'status'='in_stock' AND NOT EXISTS(SELECT 1 FROM inventory_units WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text(p_data->'ids')) AND state<>'expected') THEN permission='receive'; END IF;
 IF NOT is_admin() AND (permission='admin' OR NOT warehouse_allowed(permission)) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 body=jsonb_build_object('action',p_action,'data',p_data);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,7));
 SELECT * INTO prior FROM warehouse_operations WHERE id=p_operation;
 IF FOUND THEN IF prior.actor_id<>auth.uid() OR prior.payload IS DISTINCT FROM body THEN RAISE EXCEPTION 'Operation mismatch'; END IF; RETURN prior.result; END IF;
 why=trim(coalesce(p_data->>'reason',''));
 IF length(why)>300 THEN RAISE EXCEPTION 'Reason too long'; END IF;
 PERFORM set_config('warehouse.reason',coalesce(nullif(why,''),'Inventory: '||p_action),true);
 IF p_action='location' THEN
  loc=trim(p_data->>'name');
  IF loc IS NULL OR length(loc) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Location required'; END IF;
  INSERT INTO inventory_locations(name,active) VALUES(loc,coalesce((p_data->>'active')::boolean,true)) ON CONFLICT(name) DO UPDATE SET active=excluded.active;
 ELSIF p_action='activate' THEN
  SELECT * INTO p FROM products WHERE id=(p_data->>'product')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product missing'; END IF;
  IF p.qr_inventory THEN RAISE EXCEPTION 'Already tracked'; END IF;
  IF p.stock_quantity IS NULL THEN RAISE EXCEPTION 'Set a finite counted stock balance first'; END IF;
  IF EXISTS(SELECT 1 FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.product_id=p.id AND o.status NOT IN ('cancelled','delivered')) OR EXISTS(SELECT 1 FROM checkout_drafts d JOIN order_checkouts c ON c.order_id=d.id CROSS JOIN LATERAL jsonb_array_elements(d.item_data) i WHERE c.state='reserved' AND (i->>'product_id')::uuid=p.id) THEN RAISE EXCEPTION 'Finish existing orders and payment holds before converting this product'; END IF;
  IF EXISTS(SELECT 1 FROM inventory_units WHERE product_id=p.id) THEN RAISE EXCEPTION 'Existing units need reconciliation'; END IF;
  PERFORM 1 FROM product_variants WHERE product_id=p.id ORDER BY id FOR UPDATE;
  IF jsonb_array_length(p_data->'lines')=0 THEN RAISE EXCEPTION 'Allocation required'; END IF;
  SELECT sum((x->>'quantity')::integer) INTO total FROM jsonb_array_elements(p_data->'lines') x;
  IF (SELECT count(*) FROM jsonb_array_elements(p_data->'lines'))<>(SELECT count(DISTINCT coalesce(x->>'variant','default')) FROM jsonb_array_elements(p_data->'lines') x) THEN RAISE EXCEPTION 'Duplicate variant allocation'; END IF;
  IF total IS DISTINCT FROM p.stock_quantity THEN RAISE EXCEPTION 'Allocation must equal existing product stock: %',p.stock_quantity; END IF;
  IF NOT EXISTS(SELECT 1 FROM product_variants WHERE product_id=p.id) THEN
   INSERT INTO product_variants(product_id,variant_type,variant_value,stock_quantity,is_available,price_modifier) VALUES(p.id,'Size','One size',0,true,0) RETURNING id INTO vid;
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p_data->'lines') LOOP
   SELECT * INTO v FROM product_variants WHERE id=coalesce((line->>'variant')::uuid,vid) AND product_id=p.id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Variant does not belong to product'; END IF;
   n=(line->>'quantity')::integer;
   IF n NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
   IF v.stock_quantity IS NOT NULL AND v.stock_quantity<>n AND vid IS NULL THEN RAISE EXCEPTION 'Allocation differs from existing variant balance'; END IF;
   INSERT INTO inventory_units(product_id,variant_id,batch_id,state,location,barcode_enabled) SELECT p.id,v.id,p_operation,'available','Warehouse',false FROM generate_series(1,n);
  END LOOP;
  IF EXISTS(SELECT 1 FROM product_variants WHERE product_id=p.id AND coalesce(stock_quantity,0)<>(SELECT count(*) FROM inventory_units WHERE variant_id=product_variants.id AND state='available')) THEN RAISE EXCEPTION 'Every stocked variant must be allocated'; END IF;
  UPDATE product_variants SET stock_quantity=coalesce(stock_quantity,0) WHERE product_id=p.id;
  UPDATE products SET qr_inventory=true WHERE id=p.id;
 ELSIF p_action='add' THEN
  IF jsonb_typeof(p_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Provide 1 to 100 lines'; END IF;
  IF (SELECT sum((x->>'quantity')::integer) FROM jsonb_array_elements(p_data->'lines') x)>1000 THEN RAISE EXCEPTION 'Maximum 1000 units per entry'; END IF;
  PERFORM 1 FROM products WHERE id IN (SELECT product_id FROM product_variants WHERE id IN (SELECT (x->>'variant')::uuid FROM jsonb_array_elements(p_data->'lines') x)) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM product_variants WHERE id IN (SELECT (x->>'variant')::uuid FROM jsonb_array_elements(p_data->'lines') x) ORDER BY id FOR UPDATE;
  FOR line IN SELECT value FROM jsonb_array_elements(p_data->'lines') LOOP
   SELECT * INTO v FROM product_variants WHERE id=(line->>'variant')::uuid;
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM products WHERE id=v.product_id AND qr_inventory) THEN RAISE EXCEPTION 'Allocate existing stock before adding tracked units'; END IF;
   n=(line->>'quantity')::integer; loc=trim(line->>'location');
   IF n IS NULL OR n NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Quantity must be 1 to 1000'; END IF;
   IF NOT EXISTS(SELECT 1 FROM inventory_locations WHERE name=loc AND active) THEN RAISE EXCEPTION 'Choose an active location'; END IF;
   INSERT INTO inventory_units(product_id,variant_id,batch_id,state,location,barcode_enabled) SELECT v.product_id,v.id,p_operation,'available',loc,coalesce((p_data->>'barcode')::boolean,false) FROM generate_series(1,n);
  END LOOP;
 ELSE
  SELECT array_agg(DISTINCT value::uuid) INTO ids FROM jsonb_array_elements_text(p_data->'ids');
  IF coalesce(cardinality(ids),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Select 1 to 1000 units'; END IF;
  PERFORM 1 FROM products WHERE id IN (SELECT product_id FROM inventory_units WHERE id=ANY(ids)) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM product_variants WHERE id IN (SELECT variant_id FROM inventory_units WHERE id=ANY(ids)) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM inventory_units WHERE id=ANY(ids) ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM inventory_units WHERE id=ANY(ids))<>cardinality(ids) THEN RAISE EXCEPTION 'Unit missing'; END IF;
  IF p_action='barcode' THEN
   UPDATE inventory_units SET barcode_enabled=true WHERE id=ANY(ids) AND NOT barcode_enabled;
  ELSIF p_action='transfer' THEN
   loc=trim(p_data->>'location');
   IF NOT EXISTS(SELECT 1 FROM inventory_locations WHERE name=loc AND active) THEN RAISE EXCEPTION 'Choose an active location'; END IF;
   UPDATE inventory_units SET location=loc,updated_at=now() WHERE id=ANY(ids) AND location<>loc;
  ELSIF p_action='status' THEN
   IF why='' THEN RAISE EXCEPTION 'Add a reason for the stock change'; END IF;
   target=CASE p_data->>'status' WHEN 'in_stock' THEN 'available' WHEN 'reserved' THEN 'reserved' WHEN 'sold' THEN 'sold' WHEN 'returned' THEN 'quarantine' WHEN 'damaged' THEN 'damaged' WHEN 'lost' THEN 'damaged' END;
   IF target IS NULL THEN RAISE EXCEPTION 'Invalid status'; END IF;
   FOR u IN SELECT * FROM inventory_units WHERE id=ANY(ids) ORDER BY id LOOP
    IF u.order_id IS NOT NULL AND target<>'quarantine' AND u.state<>'quarantine' THEN RAISE EXCEPTION 'Order-linked stock must be updated through the order or confirmed return'; END IF;
    IF u.order_id IS NOT NULL AND target='quarantine' AND u.state NOT IN ('sold','dispatched') THEN RAISE EXCEPTION 'Cannot return an unshipped order'; END IF;
    IF (u.state IN ('sold','dispatched') AND target<>'quarantine') OR (target='quarantine' AND u.state NOT IN ('sold','dispatched','quarantine')) OR (target='sold' AND u.state NOT IN ('available','reserved')) OR (target='reserved' AND u.state<>'available') THEN RAISE EXCEPTION 'Invalid status transition'; END IF;
    IF target='available' AND u.state='damaged' THEN UPDATE inventory_units SET state='quarantine',is_lost=false,updated_at=now() WHERE id=u.id; END IF;
    UPDATE inventory_units SET state=target,is_lost=(p_data->>'status'='lost'),order_id=CASE WHEN target='available' THEN NULL ELSE order_id END,updated_at=now() WHERE id=u.id AND (state,is_lost) IS DISTINCT FROM (target,p_data->>'status'='lost');
   END LOOP;
  ELSE RAISE EXCEPTION 'Unknown action'; END IF;
 END IF;
 result=jsonb_build_object('saved',true,'operation',p_operation);
 INSERT INTO warehouse_operations(id,actor_id,payload,result) VALUES(p_operation,auth.uid(),body,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.inventory_simple_read(),public.inventory_simple_write(uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.inventory_simple_read(),public.inventory_simple_write(uuid,text,jsonb) TO authenticated;
-- Existing payment reservation/release routines stay unchanged. Cancellation only
-- releases unshipped units; a refund is not proof that goods have been returned.
CREATE FUNCTION public.inventory_cancelled_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status='cancelled' AND OLD.status IS DISTINCT FROM NEW.status THEN
  PERFORM 1 FROM products WHERE id IN (SELECT product_id FROM inventory_units WHERE order_id=NEW.id) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM product_variants WHERE id IN (SELECT variant_id FROM inventory_units WHERE order_id=NEW.id) ORDER BY id FOR UPDATE;
  PERFORM set_config('warehouse.reason','Order cancelled: unshipped stock released',true);
  UPDATE inventory_units SET state='available',order_id=NULL,updated_at=now() WHERE order_id=NEW.id AND state IN ('reserved','packed');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER inventory_cancelled_order AFTER UPDATE OF status ON orders FOR EACH ROW EXECUTE FUNCTION inventory_cancelled_order();
CREATE FUNCTION public.inventory_metadata_history() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF (NEW.state,NEW.order_id,NEW.location) IS NOT DISTINCT FROM (OLD.state,OLD.order_id,OLD.location) AND (NEW.is_lost,NEW.barcode_enabled) IS DISTINCT FROM (OLD.is_lost,OLD.barcode_enabled) THEN
 INSERT INTO inventory_events(unit_id,actor_id,old_state,new_state,order_id,reason,old_location,new_location) VALUES(NEW.id,auth.uid(),OLD.state,NEW.state,NEW.order_id,coalesce(nullif(current_setting('warehouse.reason',true),''),'Inventory metadata updated'),OLD.location,NEW.location);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER inventory_metadata_history AFTER UPDATE ON inventory_units FOR EACH ROW EXECUTE FUNCTION inventory_metadata_history();
REVOKE ALL ON FUNCTION inventory_cancelled_order(),inventory_metadata_history() FROM PUBLIC,anon,authenticated;
COMMIT;
