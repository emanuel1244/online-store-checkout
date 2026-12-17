-- Business invariants enforced by the database, independent of application code.

ALTER TABLE "products"
  ADD CONSTRAINT "products_price_positive" CHECK ("price_in_cents" > 0);

ALTER TABLE "inventory"
  ADD CONSTRAINT "inventory_available_non_negative" CHECK ("available_stock" >= 0),
  ADD CONSTRAINT "inventory_reserved_non_negative" CHECK ("reserved_stock" >= 0);

ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "transactions_amounts_non_negative" CHECK (
    "amount_in_cents" >= 0 AND "base_fee_in_cents" >= 0 AND "shipping_cost_in_cents" >= 0
  ),
  ADD CONSTRAINT "transactions_total_matches" CHECK (
    "total_amount_in_cents" = "amount_in_cents" + "base_fee_in_cents" + "shipping_cost_in_cents"
  );

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_quantity_positive" CHECK ("quantity" > 0);
