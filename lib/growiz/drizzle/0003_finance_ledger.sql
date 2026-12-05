CREATE TABLE finance_transactions (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL REFERENCES records(id),
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason TEXT NOT NULL,
  transaction_date TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('payment', 'expense', 'adjustment')),
  source_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (source_kind, source_id)
);
--> statement-breakpoint
CREATE INDEX finance_transactions_bank_date ON finance_transactions(bank, transaction_date DESC, created_at DESC);
--> statement-breakpoint
INSERT OR IGNORE INTO finance_transactions (id, bank, direction, amount_cents, reason, transaction_date, source_kind, source_id, created_at)
SELECT
  'migration:payment:' || payment.id,
  json_extract(payment.data, '$.bank'),
  'credit',
  CAST(ROUND(json_extract(payment.data, '$.amount') * 100) AS INTEGER),
  payment.name,
  CASE WHEN json_extract(payment.data, '$.date') GLOB '????-??-??' THEN json_extract(payment.data, '$.date') ELSE date('now') END,
  'payment',
  payment.id,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM records AS payment
JOIN records AS bank ON bank.id = json_extract(payment.data, '$.bank') AND bank.kind = 'bank'
WHERE payment.kind = 'payment'
  AND json_extract(payment.data, '$.status') = 'Received'
  AND CAST(ROUND(COALESCE(json_extract(payment.data, '$.amount'), 0) * 100) AS INTEGER) > 0;
--> statement-breakpoint
INSERT OR IGNORE INTO finance_transactions (id, bank, direction, amount_cents, reason, transaction_date, source_kind, source_id, created_at)
SELECT
  'migration:expense:' || expense.id,
  json_extract(expense.data, '$.bank'),
  'debit',
  CAST(ROUND(json_extract(expense.data, '$.amount') * 100) AS INTEGER),
  expense.name,
  CASE WHEN json_extract(expense.data, '$.date') GLOB '????-??-??' THEN json_extract(expense.data, '$.date') ELSE date('now') END,
  'expense',
  expense.id,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM records AS expense
JOIN records AS bank ON bank.id = json_extract(expense.data, '$.bank') AND bank.kind = 'bank'
WHERE expense.kind = 'expense'
  AND json_extract(expense.data, '$.status') = 'Recorded'
  AND CAST(ROUND(COALESCE(json_extract(expense.data, '$.amount'), 0) * 100) AS INTEGER) > 0;
