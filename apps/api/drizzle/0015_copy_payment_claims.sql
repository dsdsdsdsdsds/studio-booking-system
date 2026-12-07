-- Custom SQL migration file, put your code below! --
-- Moves what the payment part owns out of `requests` (decision of 2026-12-07): one claim for
-- every request that is paid, or that is an appointment (or a late cancellation) still owed.
INSERT INTO "payments" ("tenant_id", "request_id", "status", "billing_street", "billing_postal_code", "billing_city", "billing_country")
SELECT "tenant_id", "id",
  CASE WHEN "payment_status" = 'paid' THEN 'paid'::"payment_state" ELSE 'open'::"payment_state" END,
  "billing_street", "billing_postal_code", "billing_city", "billing_country"
FROM "requests"
WHERE "payment_status" = 'paid'
   OR ("payment_status" = 'open' AND ("status" = 'confirmed' OR ("status" = 'cancelled' AND "cancellation_fee")))
ON CONFLICT ("request_id") DO NOTHING;
