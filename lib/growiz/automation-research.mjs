// Competitor ad research, built on the supplied research kit's tables and rules.
// The kit's paid provider is not included. A source is used only when it is authorised, free and verified; otherwise the
// scan is saved as "blocked", earlier evidence is kept, and nothing old is ever shown as currently active.
import { Blocked, fingerprint, parse } from './automation-engine.mjs'
import { AD_LIBRARY_COUNTRIES, rehearsal } from './automation-connections.mjs'
import { DAY, pktDate, plusDays } from './automation-catalog.mjs'

export const RULES = { rosterBatch: 20, newPagesPerBrand: 3, minDistinctAds: 2, rankLimit: 5, repeatGapDays: 6, lookbackDays: 180, maxAds: 100 }
const list = (value) => (Array.isArray(value) ? value : String(value || '').split(/[,\n]/)).map((item) => String(item).trim()).filter(Boolean)
const words = (value) => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const has = (text, term) => Boolean(term) && ` ${text} `.includes(` ${term} `)
const numericId = (value) => /^[1-9]\d{4,29}$/.test(String(value || ''))
const validDate = (value) => /^20\d\d-\d\d-\d\d$/.test(String(value || '')) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
const HIRING = /\b(hiring|job opening|careers|vacanc(?:y|ies)|apply for this job|jobs available|recruitment)\b/i
const RESELLER = /\b(reseller|authori[sz]ed dealer of|dealer price list|second ?hand|used (?:inverter|panel)s?)\b/i
export const adUrl = (id) => `https://www.facebook.com/ads/library/?id=${id}`

// ---------- Brand profile ----------
/** Everything the agents need to know about a brand. The client record wins for country; the rest is the Brand setup form. */
export async function brandProfile(db, client) {
  const saved = parse((await db.prepare('SELECT data FROM automation_profiles WHERE brand=?').bind(client.id).first())?.data, {})
  const country = String(client.data.country || saved.country || '').toUpperCase()
  return { ...saved, brand: client.id, name: client.name, country: /^[A-Z]{2}$/.test(country) ? country : '', products: list(saved.products), locations: list(saved.locations), audience: String(saved.audience || '').trim(), marketScope: ['local', 'national'].includes(saved.marketScope) ? saved.marketScope : '', ownPageIds: list(saved.ownPageIds).filter(numericId), excludedPageIds: list(saved.excludedPageIds).filter(numericId), website: String(client.data.website || '') }
}
export function profileGaps(profile) {
  return [!profile.country && 'country', !profile.products.length && 'products or services', !profile.audience && 'audience', !profile.marketScope && 'local or national market', profile.marketScope === 'local' && !profile.locations.length && 'service area'].filter(Boolean)
}

// ---------- Sources ----------
/** Official Meta Ad Library API: ordinary ads only in the EU and UK. Off unless the owner enables it on the server. */
function officialSource(env, request = globalThis.fetch) {
  const call = async (country, params) => {
    const url = new URL('https://graph.facebook.com/v27.0/ads_archive')
    url.search = new URLSearchParams({ ad_reached_countries: JSON.stringify([country]), ad_type: 'ALL', ad_active_status: 'ACTIVE', limit: '100', fields: 'id,page_id,page_name,ad_delivery_start_time,ad_delivery_stop_time,ad_creative_bodies,ad_creative_link_titles', ...params })
    const response = await request(url, { headers: { Authorization: `Bearer ${env.META_AD_LIBRARY_TOKEN}` }, redirect: 'error', signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Blocked(`Meta's Ad Library refused the request (${response.status}).`)
    const body = await response.json()
    if (!Array.isArray(body.data)) throw new Blocked("Meta's Ad Library sent an unexpected reply.")
    return { complete: !body.paging?.next, ads: body.data.map((ad) => ({ libraryId: String(ad.id), pageId: String(ad.page_id || ''), name: ad.page_name || '', country, status: ad.ad_delivery_stop_time && ad.ad_delivery_stop_time.slice(0, 10) < pktDate(Date.now()) ? 'inactive' : 'active', start: String(ad.ad_delivery_start_time || '').slice(0, 10), hook: ad.ad_creative_link_titles?.[0] || '', copy: ad.ad_creative_bodies?.[0] || '', format: '', cta: '' })) }
  }
  return { id: 'meta-ad-library', searchPages: ({ country, terms }) => call(country, { search_terms: terms[0] }), listActiveAds: ({ country, pageIds }) => call(country, { search_page_ids: JSON.stringify(pageIds.slice(0, 10)) }) }
}
/** The one place that decides whether a source may be used for a country. Fails closed. */
export function sourceFor(country, env = {}) {
  if (env.researchSource) return env.researchSource
  if (rehearsal(env)) return sampleSource()
  if (AD_LIBRARY_COUNTRIES.has(country)) {
    if (env.META_AD_LIBRARY === 'on' && env.META_AD_LIBRARY_TOKEN) return officialSource(env)
    throw new Blocked("Meta's Ad Library API is not connected yet.")
  }
  throw new Blocked('No free authorised source covers ordinary ads in this country.')
}
/** Invented ads for rehearsals. Names say "Sample" so they can never be mistaken for real companies. */
export function sampleSource() {
  const page = (n, name) => ({ pageId: `90000000000${n}`, name })
  const pages = [page(1, 'Sample Solar Traders'), page(2, 'Sample Energy House'), page(3, 'Sample Power Mart')]
  const build = (country, terms) => pages.flatMap((item, p) => Array.from({ length: 4 - p }, (_, n) => ({ libraryId: `8000000000${p}${n}1`, pageId: item.pageId, name: item.name, country, status: 'active', start: plusDays('2026-12-01', -(p * 21 + n * 17)), hook: `${terms[0] || 'Product'} ${['installation walkthrough', 'warranty explained', 'dealer price enquiry', 'home backup demo'][n]}`, copy: `${terms.join(' ')} for homes and dealers`, format: n % 2 ? 'IMAGE' : 'VIDEO', cta: 'Send message' })))
  let lastTerms = ['solar inverter']
  return { id: 'sample', simulated: true, searchPages: async ({ country, terms }) => { lastTerms = terms; return { complete: true, ads: build(country, terms) } }, listActiveAds: async ({ country, pageIds, terms }) => ({ complete: true, ads: build(country, terms?.length ? terms : lastTerms).filter((ad) => pageIds.includes(ad.pageId)) }) }
}

/** Keeps only ads with a proven advertiser, country and id. Everything dropped is counted, never hidden. */
export function cleanAds(rows, { country, today, pageIds = null, exclude = [] }) {
  const out = new Map(); let dropped = 0
  for (const row of rows) {
    const text = `${row?.name || ''} ${row?.hook || ''} ${row?.copy || ''}`
    if (!numericId(row?.libraryId) || !numericId(row?.pageId) || row.country !== country || !['active', 'inactive'].includes(row.status) || (pageIds && !pageIds.includes(String(row.pageId))) || exclude.includes(String(row.pageId)) || (row.start && (!validDate(row.start) || row.start > today)) || HIRING.test(text) || RESELLER.test(text)) { dropped++; continue }
    out.set(String(row.libraryId), { libraryId: String(row.libraryId), pageId: String(row.pageId), name: String(row.name).slice(0, 120), start: row.start || '', status: row.status, hook: String(row.hook || row.copy || '').replace(/\s+/g, ' ').slice(0, 200), copy: String(row.copy || '').slice(0, 600), format: String(row.format || '').slice(0, 40), cta: String(row.cta || '').slice(0, 80), spend: cleanSpend(row.spend) })
  }
  return { ads: [...out.values()], dropped }
}
/** Spend is kept only when Meta itself published a lifetime figure for that ad. Nothing is estimated. */
export function cleanSpend(spend) {
  const money = (value) => Number.isFinite(value) && value >= 0
  if (!spend || spend.basis !== 'lifetime-disclosed' || !/^[A-Z]{3}$/.test(spend.currency || '') || !money(spend.low) || !(spend.high === null || (money(spend.high) && spend.high >= spend.low)) || !/^https:\/\//.test(spend.source || '')) return null
  return { currency: spend.currency, low: spend.low, high: spend.high, source: String(spend.source).slice(0, 500) }
}

// ---------- Finding competitors ----------
export function rankPages(ads, profile) {
  const products = profile.products.map(words), places = profile.locations.map(words), own = words(profile.name), buyers = list(profile.audience).map(words), pages = new Map()
  for (const ad of ads) {
    if (ad.status !== 'active' || profile.ownPageIds.includes(ad.pageId) || has(words(ad.name), own)) continue
    const text = words(`${ad.name} ${ad.hook} ${ad.copy}`)
    if (!products.some((term) => has(text, term) || has(text, term.endsWith('s') ? term.slice(0, -1) : term + 's'))) continue
    if (profile.marketScope === 'local' && !places.some((place) => has(text, place))) continue
    const page = pages.get(ad.pageId) || { pageId: ad.pageId, name: ad.name, ids: new Set(), audience: false }
    page.ids.add(ad.libraryId); page.audience ||= buyers.some((term) => has(text, term)); pages.set(ad.pageId, page)
  }
  return [...pages.values()].filter((page) => page.ids.size >= RULES.minDistinctAds).sort((a, b) => Number(b.audience) - Number(a.audience) || b.ids.size - a.ids.size || a.pageId.localeCompare(b.pageId)).slice(0, RULES.newPagesPerBrand).map(({ ids, ...page }) => ({ ...page, ads: ids.size, examples: [...ids].slice(0, 2) }))
}
export async function readWatchlist(db, brand) {
  const row = await db.prepare('SELECT * FROM research_targets WHERE brand_id=?').bind(brand).first()
  return row ? { enabled: Number(row.enabled) === 1, version: Number(row.version), actor: row.actor, ...parse(row.config_json, { targets: [] }) } : null
}

// ---------- Scans ----------
export async function scanBrand(db, env, client, now) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args), today = pktDate(now), brand = client.id
  const watch = await readWatchlist(db, brand)
  if (!watch) return { state: 'no-watchlist', writes: [] }
  if (!watch.enabled) return { state: 'paused', writes: [] }
  if (await q('SELECT 1 FROM research_scans WHERE brand_id=? AND checked=?', brand, today).first()) return { state: 'already-checked', writes: [] }
  const profile = await brandProfile(db, client), pageIds = watch.targets.map((target) => target.pageId).filter(numericId)
  const saveScan = (coverage, note, provider = '', returned = 0) => q('INSERT INTO research_scans(brand_id,checked,coverage,note,provider,requested,returned,imported_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(brand_id,checked) DO NOTHING', brand, today, coverage, String(note).slice(0, 400), provider, watch.targets.length, returned, new Date(now).toISOString())
  let source, reply
  try {
    if (!pageIds.length) throw new Blocked('No competitor on the watchlist has a verified Page ID.')
    source = sourceFor(profile.country, env)
    reply = await source.listActiveAds({ country: profile.country, pageIds, terms: profile.products })
  } catch (error) {
    if (!(error instanceof Blocked)) throw error
    // Blocked = zero sightings. Earlier checks stay exactly as they were.
    return { state: 'blocked', note: error.message, writes: [saveScan('blocked', error.message)] }
  }
  const { ads, dropped } = cleanAds(reply.ads, { country: profile.country, today, pageIds, exclude: [...profile.ownPageIds, ...profile.excludedPageIds] })
  const kept = ads.slice(0, RULES.maxAds), missing = watch.targets.filter((target) => !kept.some((ad) => ad.pageId === target.pageId)).length
  const notes = [reply.complete ? '' : 'The source had more ads than were returned.', ads.length > kept.length ? 'Limited to 100 ads.' : '', dropped ? `${dropped} result${dropped === 1 ? '' : 's'} excluded.` : '', missing ? `${missing} Page${missing === 1 ? '' : 's'} returned no ads.` : ''].filter(Boolean)
  const coverage = reply.complete && ads.length === kept.length && !missing && pageIds.length === watch.targets.length ? 'checked' : 'partial'
  const writes = [saveScan(coverage, notes.join(' '), source.id, kept.length)]
  for (const ad of kept) {
    const { copy, ...payload } = ad
    writes.push(q('INSERT INTO research_sightings(brand_id,library_id,checked,status,payload) VALUES(?,?,?,?,?) ON CONFLICT(brand_id,library_id,checked) DO NOTHING', brand, ad.libraryId, today, ad.status, JSON.stringify(payload)))
  }
  return { state: coverage, note: notes.join(' '), ads: kept.length, simulated: Boolean(source.simulated), writes }
}

// ---------- Ranking ----------
export async function researchView(db, brand, now) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args), today = pktDate(now)
  const [scanRows, sightings, watch, discovery] = await Promise.all([
    q('SELECT * FROM research_scans WHERE brand_id=? ORDER BY checked DESC LIMIT 12', brand).all(),
    q('SELECT library_id,checked,status,payload FROM research_sightings WHERE brand_id=? AND checked>=? ORDER BY checked', brand, plusDays(today, -RULES.lookbackDays)).all(),
    readWatchlist(db, brand), q('SELECT * FROM research_discovery WHERE brand_id=?', brand).first(),
  ])
  const scans = scanRows.results.map((row) => ({ checked: row.checked, coverage: row.coverage, note: row.note, provider: row.provider, ads: Number(row.returned) }))
  const latest = scans[0], verified = scans.find((scan) => scan.coverage !== 'blocked'), groups = new Map()
  for (const row of sightings.results) { const group = groups.get(row.library_id) || []; group.push({ checked: row.checked, status: row.status, ...parse(row.payload) , status_: row.status }); groups.set(row.library_id, group) }
  const ads = [...groups.values()].map((group) => {
    const last = group.at(-1), active = group.filter((item) => item.status_ === 'active')
    // Current = seen active in the newest scan, that scan was not blocked, and it is at most 7 days old.
    const current = Boolean(latest && latest.coverage !== 'blocked' && last.checked === latest.checked && last.status_ === 'active' && daysBetween(last.checked, today) <= 7)
    const span = active.length > 1 ? daysBetween(active[0].checked, active.at(-1).checked) : 0
    const samePage = new Set(active.map((item) => item.pageId)).size === 1
    const spend = group.findLast((item) => item.spend)
    return { libraryId: last.libraryId, pageId: last.pageId, name: last.name, hook: last.hook, format: last.format, cta: last.cta, start: last.start, url: adUrl(last.libraryId), current, lastActive: active.at(-1)?.checked || '', sightings: active.map((item) => item.checked), age: last.start && active.length ? daysBetween(last.start, active.at(-1).checked) : null, repeat: samePage && span >= RULES.repeatGapDays, interrupted: group.some((item) => item.status_ !== 'active'), spend: spend ? { ...spend.spend, date: spend.checked } : null }
  })
  const order = (a, b) => (b.age ?? -1) - (a.age ?? -1) || b.sightings.length - a.sightings.length || a.libraryId.localeCompare(b.libraryId)
  return {
    watch, discovery: discovery ? { stage: discovery.stage, gaps: parse(discovery.gaps, []), evidence: parse(discovery.evidence, []) } : null, scans, latest: latest || null, lastVerified: verified?.checked || '',
    top: ads.filter((ad) => ad.current && ad.age !== null).sort(order).slice(0, RULES.rankLimit), repeats: ads.filter((ad) => ad.repeat).sort(order).slice(0, 20),
    history: ads.filter((ad) => !ad.current).sort((a, b) => b.lastActive.localeCompare(a.lastActive) || order(a, b)).slice(0, 20),
    spend: ads.filter((ad) => ad.spend).sort((a, b) => a.spend.currency.localeCompare(b.spend.currency) || b.spend.low - a.spend.low),
  }
}
const THEMES = [
  [/warranty|replacement|guarantee/i, 'Show the approved support terms on screen, and compare that opening with a filmed handover.'],
  [/price|payment|installments?\b|instalments?\b|booking|offer|%/i, 'Put the approved total price and next step side by side, and compare that with a location or product opening.'],
  [/install|demo|walkthrough|setup/i, 'Film one real job from start to finish, and compare it with a question about what the buyer needs.'],
  [/dealer|wholesale|stock|trade/i, 'Open with a dealer asking one buying question, and compare it with a catalogue-style opening.'],
  [/lead|agency|marketing|clients/i, 'Walk through a sample lead review, and compare it with a direct invitation to a call.'],
]
/** An original test idea. It never copies the competitor's words and never says the ad is profitable. */
export const angleFor = (ad, profile) => `${(THEMES.find(([pattern]) => pattern.test(ad.hook)) || [null, 'Compare a short product demonstration with an opening that starts from the buyer’s problem.'])[1]}${profile.objective ? ` Measure ${String(profile.objective).slice(0, 100)}.` : ''}`
export const researchKey = (view) => fingerprint([view.latest?.checked, view.top.map((ad) => ad.libraryId)])
