export const invoiceNumberExpression = "'INV-' || printf('%04d', (SELECT COALESCE(MAX(CAST(SUBSTR(json_extract(data,'$.number'),5) AS INTEGER)),0)+1 FROM records WHERE kind='invoice'))"

export async function ensureInvoiceNumberIndex(db) {
  const duplicates = await db.prepare("SELECT 1 FROM records WHERE kind='invoice' AND COALESCE(json_extract(data,'$.number'),'')<>'' GROUP BY json_extract(data,'$.number') HAVING COUNT(*)>1 LIMIT 1").bind().first()
  if (duplicates) {
    console.warn('[Growiz CRM] Duplicate invoice numbers exist; unique index was not created.')
    return false
  }
  try {
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS records_invoice_number_unique ON records(json_extract(data,'$.number')) WHERE kind='invoice' AND COALESCE(json_extract(data,'$.number'),'')<>''").bind().run()
    return true
  } catch (error) {
    const duplicateNow = await db.prepare("SELECT 1 FROM records WHERE kind='invoice' AND COALESCE(json_extract(data,'$.number'),'')<>'' GROUP BY json_extract(data,'$.number') HAVING COUNT(*)>1 LIMIT 1").bind().first()
    if (!duplicateNow) throw error
    console.warn('[Growiz CRM] Duplicate invoice numbers exist; unique index was not created.')
    return false
  }
}
