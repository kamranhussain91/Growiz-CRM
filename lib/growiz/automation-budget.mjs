// One monthly operating limit for the whole agency: USD 10 = 5 hosting + 4 text AI (hard stop) + 1 protected reserve.
// Money is counted in millionths of a dollar so nothing is lost to rounding.
import { pktMonth } from './automation-catalog.mjs'
export const USD = 1_000_000
export const BUDGET = { total: 10 * USD, hosting: 5 * USD, ai: 4 * USD, reserve: 1 * USD }

// Rehearsal prices only (USD per million tokens). Real spending never uses these: the owner must confirm the
// current price on the server in OPENAI_PRICES, and an unknown model or price is refused.
const REHEARSAL_PRICES = { 'gpt-6-luna': { input: 0.1, output: 0.5 } }
export function priceFor(model, mode, env = {}) {
  let table = REHEARSAL_PRICES
  if (mode === 'live') { try { table = JSON.parse(env.OPENAI_PRICES || '{}') } catch { table = {} } }
  const price = table && Object.hasOwn(table, model) ? table[model] : null
  return price && Number(price.input) > 0 && Number(price.output) > 0 ? { input: Number(price.input), output: Number(price.output) } : null
}
// USD per million tokens equals millionths of a dollar per token.
export const costOf = (price, inputTokens, outputTokens) => Math.ceil(price.input * inputTokens + price.output * outputTokens)

/** What may be spent for real this month. Zero until the owner sets it on the server, and only ever in production. */
export function liveLimit(env = {}) {
  if (env.VERCEL_ENV !== 'production' && env.AUTOMATION_ENVIRONMENT !== 'production') return 0
  const amount = Number(env.AUTOMATION_AI_LIMIT_USD || 0)
  return Number.isFinite(amount) && amount > 0 ? Math.min(BUDGET.ai, Math.floor(amount * USD)) : 0
}

/**
 * Sets the worst-case cost aside before a request. One INSERT … SELECT checks the month's total and records the
 * reservation together, so two requests at the same moment can never both pass the limit.
 * The same request key is only ever charged once.
 */
export async function reserve(db, { requestKey, mode, model, purpose, scope = '', worstCase, limit, now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  if (!Number.isSafeInteger(worstCase) || worstCase <= 0) return { ok: false, reason: 'unknown-price' }
  const month = pktMonth(now), id = crypto.randomUUID()
  const made = await q(`INSERT INTO automation_charges(id,request_key,month,mode,model,purpose,scope,reserved,amount,state,created_at)
    SELECT ?,?,?,?,?,?,?,?,?,'reserved',? WHERE (SELECT COALESCE(SUM(amount),0) FROM automation_charges WHERE mode=? AND month=? AND state<>'released')+?<=?
    ON CONFLICT(request_key) DO NOTHING`, id, requestKey, month, mode, model, purpose, scope, worstCase, worstCase, now, mode, month, worstCase, limit).run()
  if (made.meta?.changes) return { ok: true, id, month }
  const existing = await q('SELECT id,state,month FROM automation_charges WHERE request_key=?', requestKey).first()
  return existing ? { ok: false, reason: 'duplicate', id: existing.id, state: existing.state } : { ok: false, reason: 'limit' }
}
/** Replaces the reservation with the real cost from the provider's receipt. A receipt can settle one request only. */
export async function settle(db, { id, receipt, inputTokens, outputTokens, price, now }) {
  const amount = costOf(price, inputTokens, outputTokens)
  try {
    const result = await db.prepare("UPDATE automation_charges SET amount=?,input_tokens=?,output_tokens=?,receipt=?,state='settled',settled_at=? WHERE id=? AND state IN ('reserved','unknown')").bind(amount, inputTokens, outputTokens, String(receipt || ''), now, id).run()
    return { settled: Boolean(result.meta?.changes), amount }
  } catch { return { settled: false, amount } } // receipt already used by another request
}
/** Nothing was sent, or the provider refused before doing any work. */
export async function release(db, id) { await db.prepare("UPDATE automation_charges SET amount=0,state='released' WHERE id=? AND state='reserved'").bind(id).run() }
/** The request may have run. The worst case stays counted until a receipt says otherwise, and it is never retried automatically. */
export async function markUnknown(db, id) { await db.prepare("UPDATE automation_charges SET state='unknown' WHERE id=? AND state='reserved'").bind(id).run() }

export async function costSummary(db, env, now) {
  const month = pktMonth(now)
  const rows = (await db.prepare('SELECT mode,state,COUNT(*) AS n,COALESCE(SUM(amount),0) AS amount,COALESCE(SUM(input_tokens),0) AS tin,COALESCE(SUM(output_tokens),0) AS tout FROM automation_charges WHERE month=? GROUP BY mode,state').bind(month).all()).results
  const sum = (mode) => {
    const list = rows.filter((row) => row.mode === mode), pick = (states) => list.filter((row) => states.includes(row.state)).reduce((total, row) => total + Number(row.amount), 0)
    return { settled: pick(['settled']), held: pick(['reserved', 'unknown']), requests: list.filter((row) => row.state !== 'released').reduce((total, row) => total + Number(row.n), 0), tokensIn: list.reduce((t, r) => t + Number(r.tin), 0), tokensOut: list.reduce((t, r) => t + Number(r.tout), 0) }
  }
  const byPurpose = (await db.prepare("SELECT purpose,mode,COUNT(*) AS n,SUM(amount) AS amount FROM automation_charges WHERE month=? AND state<>'released' GROUP BY purpose,mode ORDER BY amount DESC LIMIT 20").bind(month).all()).results.map((row) => ({ purpose: row.purpose, mode: row.mode, requests: Number(row.n), amount: Number(row.amount) }))
  return { month, budget: BUDGET, liveLimit: liveLimit(env), live: sum('live'), simulated: sum('simulated'), byPurpose }
}
