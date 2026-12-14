export type CrmRole = "owner" | "admin" | "team" | "marketer" | "designer" | "video_editor" | "client" | string

export type ThemeChoice = "light" | "dark" | "system"

export type CrmUser = {
  email: string
  role: CrmRole
  client?: string
  display_name?: string | null
  theme?: ThemeChoice | null
  /** A client's sales staff: only works their assigned leads. */
  clientStaff?: boolean
  /** For client logins: the business owner, or the role the owner gave this person. */
  clientRole?: "owner" | "manager" | "sales" | "accountant" | "viewer"
  /** Time-limited access (freelancers): epoch ms when access ends. */
  accessUntil?: number
  /** Client has accepted the current portal terms and privacy policy. */
  termsAccepted?: boolean
}

export type CrmRecord = {
  id: string
  kind: string
  name: string
  client?: string
  clientName?: string
  assignee?: string
  workerName?: string
  version?: number
  data: Record<string, unknown>
}

export type CrmMember = {
  email: string
  role: CrmRole
  client?: string
  active?: boolean | number
  display_name?: string | null
  last_active?: number
  pendingInvite?: boolean | number
  hasPassword?: boolean | number
  access_until?: number
  hourly_cost?: number
  weekly_hours?: number
}

export type CrmMeetingAction = { id: string; title: string; dueDate?: string; assignee?: string; taskId?: string }
export type CrmMeeting = {
  id: string
  client_id: string
  title: string
  starts_at: string
  link: string
  attendees: string[]
  agenda: string
  notes: string
  action_items: CrmMeetingAction[]
  created_by: string
  created_at: number
  updated_at: number
}
export type CrmNotificationMessage = { id: string; task: string; taskName: string; clientName: string; body: string; created: number }
export type NotificationPreferences = Record<string, boolean>

export type CrmClientTeamAssignment = { client_id: string; member_email: string }

export type BillingParty = {
  name: string
  address: string
  email: string
  phone: string
  contact?: string
  website?: string
  taxId?: string
}

export type CrmState = {
  user: CrmUser
  businessProfile?: BillingParty
  records: CrmRecord[]
  members: CrmMember[]
  assignments?: CrmClientTeamAssignment[]
  meetings?: CrmMeeting[]
  notificationMessages?: CrmNotificationMessage[]
  notificationReadIds?: string[]
  notificationPreferences?: NotificationPreferences
  ledger?: Array<{
    id: string
    bank: string
    direction: string
    amount_cents: number
    reason: string
    date: string
    bankName?: string
  }>
  passwordMode?: string
  accessRequests?: Array<{ id: string; created_at: number; actor: string; actor_name: string; role: string; record_name: string }>
  leadInbox?: { unseen: number; latestAt: number }
  portalNotices?: Array<{ id: string; label: string; detail: string; createdAt: number; route: string }>
  scheduler?: { lastCallAt: number }
  meta?: { connected: boolean; sync?: CrmMetaSync }
}

export function recordText(record: CrmRecord, key: string) {
  const value = record.data[key]
  return value === null || value === undefined ? "" : String(value)
}

export type CrmMetaSync = {
  intervalMinutes: number
  lastRunAt: number
  nextRunAt: number
  lastSource: string
  lastResult: { synced?: number; failed?: number; pending?: number; error?: string; skipped?: string; at?: number } | null
}
