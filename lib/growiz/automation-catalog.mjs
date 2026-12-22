// The seven agents and 26 workflows, and when each one is due (Pakistan time).
// An agent name describes work. It never grants access: every read and write is checked on its own.
export const AGENTS = {
  manager: { name: 'Central manager', does: 'Morning priorities, daily close and the weekly research recap.' },
  operations: { name: 'Operations', does: 'Setup, packages, deadlines, finance exceptions and handovers.' },
  reporting: { name: 'Reporting', does: 'Source checks, weekly summaries and monthly report drafts.' },
  media: { name: 'Media buyer', does: 'Budget pacing, lead quality and cost per qualified lead.' },
  strategy: { name: 'Creative strategist', does: 'Competitor ads, repeat evidence and original test briefs.' },
  content: { name: 'Content manager', does: 'Calendar slots, scripts, captions and revision checks.' },
  sales: { name: 'Sales', does: "Growiz's own pipeline, and separate reminders inside each client's portal." },
}
const daily = (at) => ({ kind: 'daily', at }), weekly = (weekday, at) => ({ kind: 'weekly', weekday, at }), event = (name) => ({ kind: 'event', name })
// scope: agency = one run for the workspace; brand = one run per active client; client = stays inside that client's portal; finance = owner and admins.
// area decides which roles may read the result (see AREA_ROLES).
export const WORKFLOWS = [
  { id: 'access-health', phase: 1, agent: 'operations', scope: 'agency', area: 'health', trigger: daily('07:15'), title: 'Access and backup check', output: 'Failed backups, expiring access and broken connections, each with an owner.' },
  { id: 'sync-health', phase: 1, agent: 'reporting', scope: 'brand', area: 'ops', trigger: event('sync.completed'), title: 'Sync check', output: 'Last good sync and matched lead counts per account.' },
  { id: 'performance', phase: 1, agent: 'media', scope: 'brand', area: 'media', trigger: daily('08:10'), title: 'Performance and pacing', output: 'Cost per qualified lead and spend against the approved plan.' },
  { id: 'delivery-check', phase: 1, agent: 'operations', scope: 'brand', area: 'ops', trigger: daily('08:30'), title: 'Delivery check', output: 'Missing assets, blocked approvals, late work and the next owner.' },
  { id: 'daily-brief', phase: 1, agent: 'manager', scope: 'agency', area: 'brief', trigger: daily('09:00'), title: 'Daily brief', output: 'Urgent items, decisions and the next three actions for each person.' },
  { id: 'close-day', phase: 1, agent: 'manager', scope: 'agency', area: 'health', trigger: daily('17:30'), title: 'Day close', output: 'Completed, blocked and carried work.' },
  { id: 'activate-brand', phase: 2, agent: 'operations', scope: 'brand', area: 'ops', trigger: event('client.activated'), title: 'New brand setup', output: 'Setup gaps, then automatic enrolment in competitor research.' },
  { id: 'roster', phase: 2, agent: 'operations', scope: 'agency', area: 'health', trigger: { kind: 'interval', everyMinutes: 10 }, title: 'Brand roster', output: 'Every active brand enrolled, with pauses and edits kept.' },
  { id: 'discover', phase: 2, agent: 'strategy', scope: 'brand', area: 'research', trigger: event('research.discovery_due'), title: 'Find competitors', output: 'Up to three verified competitor Pages.' },
  { id: 'first-scan', phase: 2, agent: 'strategy', scope: 'brand', area: 'research', trigger: event('research.watchlist_ready'), title: 'First ad scan', output: 'The first check of a new watchlist.' },
  { id: 'weekly-scan', phase: 2, agent: 'strategy', scope: 'agency', area: 'research', trigger: { kind: 'window', weekday: 'mon', start: '09:00', end: '11:50', everyMinutes: 10 }, title: 'Weekly ad scan', output: 'One brand per slot, checking active and older ads.' },
  { id: 'rank-research', phase: 2, agent: 'strategy', scope: 'brand', area: 'research', trigger: event('research.scan_saved'), title: 'Rank competitor ads', output: 'The five longest-running ads, repeats, disclosed spend and new angles.' },
  { id: 'research-recap', phase: 2, agent: 'manager', scope: 'agency', area: 'research', trigger: weekly('mon', '12:10'), title: 'Research recap', output: 'What was checked, missed or blocked, for every brand.' },
  { id: 'monthly-plan', phase: 3, agent: 'operations', scope: 'brand', area: 'content', trigger: event('package.period_opened'), title: 'Monthly plan', output: 'Tasks for the missing deliverables only.' },
  { id: 'intake', phase: 3, agent: 'operations', scope: 'brand', area: 'ops', trigger: event('work.requested'), title: 'Work intake', output: 'A suggested person, due date and missing inputs for each request.' },
  { id: 'creative-tests', phase: 3, agent: 'strategy', scope: 'brand', area: 'content', trigger: weekly('mon', '13:00'), title: 'Creative test briefs', output: 'Two original briefs that change one thing.' },
  { id: 'calendar', phase: 3, agent: 'content', scope: 'brand', area: 'content', trigger: weekly('tue', '10:00'), title: 'Content calendar', output: 'Seven days of post drafts for open slots.' },
  { id: 'review-loop', phase: 3, agent: 'content', scope: 'brand', area: 'content', trigger: event('creative.revised'), title: 'Creative review', output: 'Copy and claim checks on the exact version. Edits cancel old approvals.' },
  { id: 'weekly-report', phase: 3, agent: 'reporting', scope: 'brand', area: 'reports', trigger: weekly('fri', '16:00'), title: 'Weekly summary', output: 'Wins, gaps and actions for complete days.' },
  { id: 'monthly-report', phase: 3, agent: 'reporting', scope: 'brand', area: 'reports', trigger: { kind: 'monthly', day: 1, at: '10:00' }, title: 'Monthly report', output: 'A two-page PDF draft, held if totals do not match.' },
  { id: 'prospect-review', phase: 4, agent: 'sales', scope: 'agency', area: 'sales', trigger: daily('10:00'), title: 'Prospect review', output: 'Deduplicated prospects and audit invitations to review.' },
  { id: 'inbound', phase: 4, agent: 'sales', scope: 'client', area: 'client', trigger: event('client.lead_received'), title: 'New client leads', output: "The next question to ask, inside the client's portal only." },
  { id: 'follow-ups', phase: 4, agent: 'sales', scope: 'client', area: 'client', trigger: daily('11:00'), title: 'Client follow-ups', output: "Due reminders inside the client's portal. Nothing is sent." },
  { id: 'pipeline', phase: 4, agent: 'sales', scope: 'agency', area: 'sales', trigger: daily('11:15'), title: 'Growiz pipeline', output: 'The next action for each deal, trial and proposal.' },
  { id: 'finance-review', phase: 4, agent: 'operations', scope: 'finance', area: 'finance', trigger: daily('15:00'), title: 'Finance review', output: 'Overdue balances by currency and reminder drafts.' },
  { id: 'handover', phase: 4, agent: 'operations', scope: 'brand', area: 'ops', trigger: event('client.deactivated'), title: 'Client handover', output: 'Future jobs cancelled and an exit checklist.' },
]
export const workflowById = new Map(WORKFLOWS.map((item) => [item.id, item]))

const ADMINS = ['owner', 'admin']
// Who may read each kind of result. Everyone except owner and admins also needs to be assigned to the brand.
export const AREA_ROLES = {
  brief: [...ADMINS, 'account_manager', 'marketer', 'team', 'content_manager', 'designer', 'video_editor', 'freelancer'],
  ops: [...ADMINS, 'account_manager', 'marketer', 'team', 'content_manager'],
  media: [...ADMINS, 'account_manager', 'marketer', 'team'],
  research: [...ADMINS, 'account_manager', 'marketer', 'team'],
  content: [...ADMINS, 'account_manager', 'marketer', 'team', 'content_manager', 'designer', 'video_editor', 'freelancer'],
  reports: [...ADMINS, 'account_manager'],
  health: ADMINS, sales: ADMINS, finance: ADMINS,
  client: [], // client-side results never leave the client's portal
}
// Who may approve. Account managers decide work items for the brands they are assigned to.
export const APPROVE_ROLES = { ops: [...ADMINS, 'account_manager'], content: [...ADMINS, 'account_manager'], media: ADMINS, research: ADMINS, reports: ADMINS, sales: ADMINS, finance: ADMINS, health: ADMINS, brief: [] }

export const PKT = 5 * 3600000
export const MINUTE = 60000
export const DAY = 86400000
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export const pktDate = (ms) => new Date(ms + PKT).toISOString().slice(0, 10)
export const pktClock = (ms) => new Date(ms + PKT).toISOString().slice(11, 16)
export const pktMonth = (ms) => pktDate(ms).slice(0, 7)
export const pktInstant = (date, clock) => Date.parse(`${date}T${clock}:00Z`) - PKT
export const plusDays = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10)
export const weekdayOf = (date) => WEEKDAYS[new Date(date + 'T00:00:00Z').getUTCDay()]

/** The occurrence that is due now, or null. A late run still counts for its own day (monthly: until the 3rd). */
export function occurrence(trigger, now) {
  const date = pktDate(now), clock = pktClock(now)
  switch (trigger.kind) {
    case 'daily': return clock >= trigger.at ? { key: date, at: pktInstant(date, trigger.at) } : null
    case 'weekly': return weekdayOf(date) === trigger.weekday && clock >= trigger.at ? { key: date, at: pktInstant(date, trigger.at) } : null
    case 'monthly': {
      const first = `${date.slice(0, 7)}-${String(trigger.day).padStart(2, '0')}`, at = pktInstant(first, trigger.at)
      return now >= at && date <= plusDays(first, 2) ? { key: date.slice(0, 7), at } : null
    }
    case 'interval': { const slot = Math.floor(now / (trigger.everyMinutes * MINUTE)) * trigger.everyMinutes * MINUTE; return { key: String(slot), at: slot } }
    case 'window': {
      // Inclusive at both ends: 09:00 and 11:50 run, 08:59 and 12:00 do not.
      const slot = Math.floor(now / (trigger.everyMinutes * MINUTE)) * trigger.everyMinutes * MINUTE, slotClock = pktClock(slot)
      return weekdayOf(date) === trigger.weekday && slotClock >= trigger.start && slotClock <= trigger.end ? { key: `${date}T${slotClock}`, at: slot } : null
    }
  }
  return null
}
/** The most recent occurrence that should already have finished its own day. Used only to mark a missed period, never to run it late. */
export function previousOccurrence(trigger, now) {
  const today = pktDate(now)
  for (let back = 1; back <= 35; back++) {
    const date = plusDays(today, -back)
    if (trigger.kind === 'daily') return { key: date, at: pktInstant(date, trigger.at) }
    if (trigger.kind === 'weekly' && weekdayOf(date) === trigger.weekday) return { key: date, at: pktInstant(date, trigger.at) }
    if (trigger.kind === 'monthly' && date.slice(8) === String(trigger.day).padStart(2, '0') && today > plusDays(date, 2)) return { key: date.slice(0, 7), at: pktInstant(date, trigger.at) }
    if (!['daily', 'weekly', 'monthly'].includes(trigger.kind)) return null
  }
  return null
}
/** The next time a scheduled workflow would run (for the Agents screen). */
export function nextRun(trigger, now) {
  if (trigger.kind === 'event') return 0
  if (trigger.kind === 'interval') return (Math.floor(now / (trigger.everyMinutes * MINUTE)) + 1) * trigger.everyMinutes * MINUTE
  for (let ahead = 0; ahead <= 40; ahead++) {
    const date = plusDays(pktDate(now), ahead), at = pktInstant(date, trigger.at || trigger.start)
    if (at <= now) continue
    if (trigger.kind === 'daily' || (['weekly', 'window'].includes(trigger.kind) && weekdayOf(date) === trigger.weekday) || (trigger.kind === 'monthly' && Number(date.slice(8)) === trigger.day)) return at
  }
  return 0
}
export function triggerLabel(trigger) {
  const day = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday' }[trigger.weekday]
  const EVENTS = { 'sync.completed': 'After each sync', 'client.activated': 'When a client becomes active', 'client.deactivated': 'When a client is paused or closed', 'research.discovery_due': 'When a brand needs competitors', 'research.watchlist_ready': 'When a watchlist is ready', 'research.scan_saved': 'After each scan', 'package.period_opened': 'When a package month opens', 'work.requested': 'When work is requested', 'creative.revised': 'When a creative or post is revised', 'client.lead_received': 'When a client lead arrives' }
  return { daily: () => `Daily ${trigger.at}`, weekly: () => `${day} ${trigger.at}`, monthly: () => `Day ${trigger.day}, ${trigger.at}`, interval: () => `Every ${trigger.everyMinutes} minutes`, window: () => `${day} ${trigger.start}–${trigger.end}`, event: () => EVENTS[trigger.name] }[trigger.kind]()
}
