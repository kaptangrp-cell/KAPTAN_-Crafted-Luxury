import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID as uuid } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
test("pickup draft charges no shipping for either provider and retains retry and stock protection", async () => {
  const db = new PGlite();
  try {
    const source = await readFile(
      new URL("./payment-first-database.test.mjs", import.meta.url),
      "utf8",
    );
    await db.exec(source.match(/const fixture = `([\s\S]*?)`;/)[1]);
    await db.exec(
      await readFile(new URL("../docs/APPLY-PAYMENT-FIRST.sql", import.meta.url), "utf8"),
    );
    await db.exec(`ALTER TABLE products ADD COLUMN qr_inventory boolean DEFAULT false;
   CREATE TABLE inventory_units(id uuid, variant_id uuid,state text,order_id uuid,created_at timestamptz,updated_at timestamptz);`);
    await db.exec(await readFile(new URL("../supabase/migrations/20261206110000_restore_checkout_catalogue_pricing.sql", import.meta.url), "utf8"));
    await db.exec(
      await readFile(
        new URL("../supabase/migrations/20261208100000_checkout_pickup.sql", import.meta.url),
        "utf8",
      ),
    );
    const product = uuid();
    await db.query("INSERT INTO products(id,name,price,stock_quantity) VALUES($1,'Lamp',15,10)", [
      product,
    ]);
    for (const method of ["card", "paypal"]) {
      const key = uuid();
      const payload = {
        items: [{ productId: product, quantity: 1 }],
        fulfillment: "pickup",
        expectedTotal: 15,
        payment_method: method,
        customer_name: "Test",
        customer_email: "test@example.test",
        shipping_address: { country: "DE", fulfillment: "pickup" },
      };
      const args = [key, "owner-" + key, "hash", JSON.stringify(payload)];
      const run = () =>
        db.query(
          "SELECT create_checkout_draft_before_billing($1,$2,$3,NULL,$4::jsonb) AS result",
          args,
        );
      const first = (await run()).rows[0].result;
      assert.deepEqual((await run()).rows[0].result, first);
      const draft = (
        await db.query("SELECT order_data FROM checkout_drafts WHERE id=$1", [first.orderId])
      ).rows[0].order_data;
      assert.equal(draft.shipping_cost, 0);
      assert.equal(draft.total, 15);
      assert.equal(draft.shipping_address.fulfillment, "pickup");
    }
    assert.equal((await db.query("SELECT stock_quantity FROM products")).rows[0].stock_quantity, 8);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM orders")).rows[0].n, 0);
    const args = [
      uuid(),
      "owner",
      "hash",
      JSON.stringify({
        items: [{ productId: product, quantity: 1 }],
        fulfillment: "delivery",
        expectedTotal: 15,
        payment_method: "card",
      }),
    ];
    await assert.rejects(
      db.query("SELECT create_checkout_draft_before_billing($1,$2,$3,NULL,$4::jsonb)", args),
      /Prices changed/,
    );
    assert.equal((await db.query("SELECT stock_quantity FROM products")).rows[0].stock_quantity, 8);
  } finally {
    await db.close();
  }
});
