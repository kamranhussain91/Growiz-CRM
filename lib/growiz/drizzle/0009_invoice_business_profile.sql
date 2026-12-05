CREATE TABLE IF NOT EXISTS workspace_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value))
);
--> statement-breakpoint
WITH max_number AS (
  SELECT coalesce(max(CAST(substr(json_extract(data, '$.number'), 5) AS INTEGER)), 0) AS value FROM records WHERE kind = 'invoice'
), unnumbered AS (
  SELECT id, printf('INV-%04d', (SELECT value FROM max_number) + row_number() OVER (ORDER BY rowid)) AS number
  FROM records WHERE kind = 'invoice' AND coalesce(json_extract(data, '$.number'), '') = ''
)
UPDATE records SET data = json_set(data, '$.number', unnumbered.number)
FROM unnumbered WHERE records.id = unnumbered.id;
--> statement-breakpoint
UPDATE records AS invoice
SET data = json_set(data, '$.billFrom', json_object('name', 'Growiz Media', 'address', '', 'email', '', 'phone', '', 'website', '', 'taxId', ''))
WHERE kind = 'invoice' AND json_extract(data, '$.status') <> 'Draft' AND json_extract(data, '$.billFrom') IS NULL;
--> statement-breakpoint
UPDATE records AS invoice
SET data = json_set(invoice.data, '$.billTo', json_object('name', customer.name, 'contact', coalesce(json_extract(customer.data, '$.contact'), ''), 'email', coalesce(json_extract(customer.data, '$.email'), ''), 'phone', coalesce(json_extract(customer.data, '$.phone'), ''), 'address', coalesce(json_extract(customer.data, '$.address'), '')))
FROM records AS customer
WHERE invoice.kind = 'invoice' AND customer.kind = 'client' AND customer.id = invoice.client AND json_extract(invoice.data, '$.status') <> 'Draft' AND json_extract(invoice.data, '$.billTo') IS NULL;
--> statement-breakpoint
UPDATE records AS invoice
SET data = json_set(invoice.data, '$.remittance', json_object('name', bank.name, 'accountTitle', coalesce(json_extract(bank.data, '$.accountTitle'), ''), 'accountNumber', coalesce(json_extract(bank.data, '$.accountNumber'), ''), 'iban', coalesce(json_extract(bank.data, '$.iban'), ''), 'swift', coalesce(json_extract(bank.data, '$.swift'), ''), 'branch', coalesce(json_extract(bank.data, '$.branch'), '')))
FROM records AS bank
WHERE invoice.kind = 'invoice' AND bank.kind = 'bank' AND bank.id = json_extract(invoice.data, '$.bank') AND json_extract(invoice.data, '$.status') <> 'Draft' AND json_extract(invoice.data, '$.remittance') IS NULL;
