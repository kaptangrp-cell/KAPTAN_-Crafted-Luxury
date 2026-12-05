import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID as uuid } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { parseInventoryCsv } from "../src/lib/simple-inventory.ts";
test("CSV validates quantities, quoted names and stable variants", () => {
  const id = uuid();
  assert.deepEqual(parseInventoryCsv(`variant_id,quantity,location\n${id},2,"Shop, upstairs"`), [
    { variant: id, quantity: 2, location: "Shop, upstairs" },
  ]);
  for (const x of [
    `variant_id,quantity,location\n${id},-2,Shop`,
    `variant_id,quantity,location\n${id},1.5,Shop`,
    "product,quantity\nWallet,1",
  ])
    assert.throws(() => parseInventoryCsv(x));
});
test("inventory preserves balances and identities, authorizes workers, supports unlabelled units and atomic changes", async () => {
  const db = new PGlite();
  try {
    const source = await readFile(
      new URL("./payment-first-database.test.mjs", import.meta.url),
      "utf8",
    );
    await db.exec(source.match(/const fixture = `([\s\S]*?)`;/)[1]);
    await db.exec(
      `CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz);CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.user',true),'')::uuid$$;CREATE TABLE profiles(id uuid PRIMARY KEY,role text DEFAULT 'customer',full_name text);CREATE FUNCTION is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT EXISTS(SELECT 1 FROM profiles WHERE id=auth.uid() AND role='admin')$$;ALTER TABLE product_variants ALTER COLUMN id SET DEFAULT gen_random_uuid();ALTER TABLE products ADD COLUMN sku text;CREATE TABLE finance_documents(id uuid PRIMARY KEY,state text,filename text);`,
    );
    for (const f of [
      "docs/APPLY-PAYMENT-FIRST.sql",
      "supabase/migrations/20261014090000_qr_warehouse.sql",
      "supabase/migrations/20261021100000_unit_operations.sql",
      "supabase/migrations/20261118100000_inventory_barcodes.sql",
      "supabase/migrations/20261204100000_simple_inventory.sql",
      "supabase/migrations/20261205110000_inventory_locked_permissions.sql",
    ])
      await db.exec(await readFile(new URL("../" + f, import.meta.url), "utf8"));
    const admin = uuid(),
      worker = uuid(),
      other = uuid(),
      product = uuid(),
      variant = uuid();
    for (const [id, role] of [
      [admin, "admin"],
      [worker, "customer"],
      [other, "customer"],
    ]) {
      await db.query("INSERT INTO auth.users VALUES($1,$2,now())", [id, id + "@example.test"]);
      await db.query("INSERT INTO profiles VALUES($1,$2,$2)", [id, role]);
    }
    const login = (id) => db.query("SELECT set_config('test.user',$1,false)", [id]);
    await login(admin);
    await db.query(
      "INSERT INTO products(id,name,price,stock_quantity) VALUES($1,'Ball Salt Lamp',15,3)",
      [product],
    );
    await db.query(
      "INSERT INTO product_variants(id,product_id,variant_type,variant_value,stock_quantity,price_modifier,is_available) VALUES($1,$2,'Color','Pink',NULL,0,true)",
      [variant, product],
    );
    const write = (a, d, key = uuid()) =>
      db.query("SELECT inventory_simple_write($1,$2,$3) result", [key, a, d]);
    const read = async () =>
      (await db.query("SELECT inventory_simple_read() result")).rows[0].result;
    await write("activate", { product, lines: [{ variant, quantity: 3 }] });
    assert.equal((await read()).products[0].stock, 3);
    let units = (await read()).units;
    assert.equal(units.length, 3);
    assert.ok(units.every((u) => !u.barcode_enabled));
    const id = units[0].id,
      number = units[0].unit_number;
    await write("barcode", { ids: [id] });
    assert.equal((await read()).units.find((u) => u.id === id).unit_number, number);
    const key = uuid(),
      addition = {
        lines: [{ variant, quantity: 2, location: "Shop" }],
        barcode: false,
        reason: "Counted delivery",
      };
    await write("add", addition, key);
    await write("add", addition, key);
    assert.equal((await read()).products[0].stock, 5);
    await assert.rejects(
      write("add", { ...addition, lines: [{ variant, quantity: 1, location: "Missing" }] }),
      /location/,
    );
    assert.equal((await read()).units.length, 5);
    await write("status", { ids: [id], status: "lost", reason: "Missing after count" });
    assert.equal((await read()).products[0].stock, 4);
    assert.equal((await read()).units.find((u) => u.id === id).status, "lost");
    await write("status", { ids: [id], status: "in_stock", reason: "Found and inspected" });
    await write("transfer", { ids: [id], location: "Market Stall", reason: "Market setup" });
    assert.equal((await read()).products[0].stock, 5);
    await write("status", { ids: [id], status: "sold", reason: "Cash received" });
    await assert.rejects(
      write("status", { ids: [id], status: "in_stock", reason: "Wrong shortcut" }),
      /transition/,
    );
    await write("status", { ids: [id], status: "returned", reason: "Return received" });
    await write("status", { ids: [id], status: "in_stock", reason: "Return inspected" });
    assert.equal((await read()).products[0].stock, 5);
    await db.query("INSERT INTO warehouse_staff(user_id,permissions) VALUES($1,$2)", [
      worker,
      ["receive"],
    ]);
    await login(worker);
    await write("add", addition);
    await write("barcode", { ids: [id] });
    await assert.rejects(
      write("status", { ids: [id], status: "sold", reason: "Cash" }),
      /Forbidden/,
    );
    await assert.rejects(write("location", { name: "Other", active: true }), /Forbidden/);
    await login(other);
    await assert.rejects(read(), /Forbidden/);
    await assert.rejects(write("add", addition), /Forbidden/);
    await login(admin);
    const payload = {
      customer_name: "Test",
      customer_email: "test@example.test",
      payment_method: "card",
      expectedTotal: 20.99,
      items: [{ productId: product, variantId: variant, quantity: 1 }],
    };
    const draft = (
      await db.query("SELECT create_checkout_draft($1,$2,$3,NULL,$4) result", [
        uuid(),
        "owner",
        "hash",
        payload,
      ])
    ).rows[0].result;
    const reserved = (await read()).units.find((u) => u.order_id === draft.orderId);
    assert.ok(reserved);
    await assert.rejects(
      write("status", {
        ids: [reserved.id],
        status: "in_stock",
        reason: "Cannot steal checkout hold",
      }),
      /Order-linked/,
    );
    await db.query("SELECT settle_checkout_order($1,'released',NULL,NULL)", [draft.orderId]);
    assert.equal((await read()).units.find((u) => u.id === reserved.id).status, "in_stock");

    const paidDraft = (
      await db.query("SELECT create_checkout_draft($1,$2,$3,NULL,$4) result", [
        uuid(),
        "owner2",
        "hash2",
        payload,
      ])
    ).rows[0].result;
    await db.query(
      "UPDATE order_checkouts SET provider_kind='stripe_checkout',provider_id='cs_inventory_test' WHERE order_id=$1",
      [paidDraft.orderId],
    );
    await db.query("SELECT settle_checkout_order($1,'paid')", [paidDraft.orderId]);
    const stockBefore = (await read()).products[0].stock;
    await db.query("UPDATE orders SET status='cancelled' WHERE id=$1", [paidDraft.orderId]);
    assert.equal((await read()).products[0].stock, stockBefore + 1);
    await db.query("UPDATE orders SET status='cancelled' WHERE id=$1", [paidDraft.orderId]);
    assert.equal((await read()).products[0].stock, stockBefore + 1);
    // Rejected mixed batches roll back every unit and leave balances unchanged.
    const active = (await read()).units.filter((u) => u.status === "in_stock").slice(0, 2);
    await write("status", { ids: [active[1].id], status: "sold", reason: "Paid sale" });
    const countBefore = (await read()).products[0].stock;
    await assert.rejects(
      write("status", {
        ids: active.map((u) => u.id),
        status: "lost",
        reason: "Mixed invalid request",
      }),
      /transition/,
    );
    assert.equal((await read()).products[0].stock, countBefore);
    assert.equal((await read()).units.find((u) => u.id === active[0].id).status, "in_stock");
    assert.ok((await read()).events.length > 10);
  } finally {
    await db.close();
  }
});
