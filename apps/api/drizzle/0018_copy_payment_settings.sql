-- Custom SQL migration file, put your code below! --
-- Moves the settings of the payment part out of `settings` and `studios` (decision of
-- 2026-12-07): payee and VAT, and which studios charge their customers themselves.
INSERT INTO "payment_settings" ("tenant_id", "payee_name", "payee_iban", "payee_street", "payee_building_number", "payee_postal_code", "payee_city", "payee_country", "vat_number", "vat_rate_basis_points", "studios_collecting")
SELECT s."tenant_id", s."payee_name", s."payee_iban", s."payee_street", s."payee_building_number", s."payee_postal_code", s."payee_city", s."payee_country", s."vat_number", s."vat_rate_basis_points",
  COALESCE((
    SELECT jsonb_agg(st."id"::text)
    FROM "studios" st
    WHERE st."tenant_id" = s."tenant_id" AND st."payment_route" = 'via_studio'
  ), '[]'::jsonb)
FROM "settings" s
ON CONFLICT ("tenant_id") DO NOTHING;
