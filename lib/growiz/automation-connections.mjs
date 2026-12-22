// What each connection really is right now. "Verified" always means recent proof, never just that a key exists.
import { aiMode } from './automation-ai.mjs'
import { liveLimit } from './automation-budget.mjs'
import { parse } from './automation-engine.mjs'
import { DAY } from './automation-catalog.mjs'

// Meta's Ad Library API returns ordinary (non-political) ads only when they were delivered in the EU or the UK.
export const AD_LIBRARY_COUNTRIES = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB'.split(' '))
export const rehearsal = (env = {}) => env.AUTOMATION_REHEARSAL === 'true' && env.VERCEL_ENV !== 'production'

export async function connections(db, env = {}, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args), sim = rehearsal(env)
  const setting = async (key) => (await q('SELECT value FROM workspace_settings WHERE key=?', key).first())?.value
  const [metaRow, sheets, capi, backup, call] = await Promise.all([
    setting('meta_sync'), q("SELECT COUNT(*) AS n,MAX(last_synced_at) AS at,SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS bad FROM lead_sources").first(),
    q("SELECT MAX(CASE WHEN status='sent' THEN created_at END) AS at,SUM(CASE WHEN status='failed' AND created_at>? THEN 1 ELSE 0 END) AS bad,COUNT(*) AS n FROM capi_events", now - 7 * DAY).first(),
    q("SELECT MAX(created_at) AS at FROM backup_runs WHERE status='completed'").first(), setting('scheduler_last_call'),
  ])
  const meta = parse(metaRow, {}), out = []
  const add = (id, name, state, detail, usedBy, lastOk = 0) => out.push({ id, name, state, detail, usedBy, lastOk: Number(lastOk) || 0 })
  const fresh = (at, hours) => Number(at) > now - hours * 3600000
  const receipt = (id, name, usedBy, { exists, at, hours, bad, badText, none }) => add(id, name, !exists ? 'pending' : bad ? 'unavailable' : fresh(at, hours) ? (sim ? 'simulated' : 'verified') : 'unavailable', !exists ? none : bad ? badText : fresh(at, hours) ? (sim ? 'Sample data for the rehearsal.' : 'Working. Read-only use of the existing connection.') : 'No successful result recently.', usedBy, at)
  receipt('meta-ads', 'Meta Ads reports', 'Performance, reports', { exists: Boolean(env.META_ACCESS_TOKEN || sim), at: meta.lastRunAt, hours: 26, bad: Boolean(meta.lastResult?.error), badText: String(meta.lastResult?.error || '').slice(0, 160), none: 'The Meta connection is not set up on this server.' })
  receipt('lead-sources', 'Lead sheets and Meta forms', 'Lead totals only', { exists: Number(sheets?.n) > 0, at: sheets?.at, hours: 26, bad: Number(sheets?.bad) > 0, badText: `${sheets?.bad} lead source${Number(sheets?.bad) === 1 ? '' : 's'} failing.`, none: 'No lead source is connected yet.' })
  receipt('capi', 'Meta Conversions API', 'Monitoring only; events are never resent', { exists: Number(capi?.n) > 0, at: capi?.at, hours: 24 * 7, bad: Number(capi?.bad) > 0, badText: `${capi?.bad} event${Number(capi?.bad) === 1 ? '' : 's'} failed in the last 7 days. The existing sync retries them.`, none: 'No conversion event has been sent yet.' })
  const ai = aiMode(env)
  add('openai', 'OpenAI (text)', ai === 'simulated' ? 'simulated' : ai === 'live' ? 'verified' : 'pending', ai === 'simulated' ? 'Simulated replies. No request leaves the CRM.' : ai === 'live' ? `Live, up to USD ${(liveLimit(env) / 1e6).toFixed(2)} this month.` : 'Off. Live spending is USD 0 until the owner adds a key, a confirmed price and a limit. Rule-based drafts are used.', 'Optional wording of summaries')
  add('ad-library-eu', 'Competitor ads: EU and UK', sim ? 'simulated' : env.META_AD_LIBRARY === 'on' && env.META_AD_LIBRARY_TOKEN ? 'verified' : 'pending', sim ? 'Sample ads for the rehearsal.' : 'Official Meta Ad Library API. Needs identity confirmation on Meta.', 'Competitor research')
  add('ad-library-other', 'Competitor ads: Pakistan and other countries', sim ? 'simulated' : 'blocked', `${sim ? 'Sample ads for the rehearsal. ' : ''}No free authorised automatic source is available, so live scans will show as blocked.`, 'Competitor research')
  add('database', 'Database', 'verified', 'This page was read from it.', 'Everything', now)
  add('backups', 'Backups', fresh(backup?.at, 36) ? (sim ? 'simulated' : 'verified') : 'unavailable', fresh(backup?.at, 36) ? 'A recent backup finished.' : 'No backup finished in the last 36 hours.', 'Access and backup check', backup?.at)
  const on = env.AUTOMATION_SCHEDULER === 'on'
  add('scheduler', 'Automation scheduler', on ? (sim ? 'simulated' : 'verified') : 'pending', on ? 'Runs every 10 minutes.' : `Off. Workflows run only when someone presses Run now.${fresh(call, 1) ? ' The existing sync scheduler is working separately.' : ''}`, 'All scheduled workflows')
  add('email', 'Email from new workflows', 'blocked', 'Switched off. Also needs a verified sending domain.', 'None')
  add('whatsapp', 'WhatsApp', 'blocked', 'Needs Meta Business Verification and App Review.', 'None')
  add('google-ads', 'Google Ads', 'pending', 'Not connected. Needs a developer token.', 'None')
  add('publishing', 'Post publishing', 'blocked', 'Switched off by your earlier decision.', 'None')
  return out
}
