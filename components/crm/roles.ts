import type { CrmRole } from "./types"

/** Roles that deliver client work. They only see their assigned clients and never see finance. */
export const TEAM_ROLES = ["team", "marketer", "designer", "video_editor", "account_manager", "content_manager", "freelancer"] as const
/** Creative-only roles: no campaigns, ad budgets or client contact details. */
export const CREATIVE_ROLES = ["designer", "video_editor", "content_manager", "freelancer"] as const
export const ADMIN_ROLES = ["owner", "admin"] as const

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  team: "Team member",
  account_manager: "Account manager",
  marketer: "Media buyer",
  content_manager: "Content / social manager",
  freelancer: "Freelancer",
  designer: "Designer",
  video_editor: "Video editor",
  client: "Client",
}

export function isTeamRole(role: CrmRole | undefined | null) {
  return (TEAM_ROLES as readonly string[]).includes(String(role || ""))
}

export function isAdminRole(role: CrmRole | undefined | null) {
  return (ADMIN_ROLES as readonly string[]).includes(String(role || ""))
}

/** Only admins and the client who owns the invoice can see invoices and payments. */
export function canSeeBilling(role: CrmRole | undefined | null) {
  return isAdminRole(role) || role === "client" || role === "account_manager"
}

export function roleLabel(role: CrmRole | undefined | null) {
  return ROLE_LABELS[String(role || "")] || "Team member"
}

/** People who can be responsible for a task: admins, the owner, and every delivery role. */
export function isAssignableRole(role: CrmRole | undefined | null) {
  return isAdminRole(role) || isTeamRole(role)
}

/** Option label for assignee pickers, e.g. "Sana Malik (Admin)". */
export function assigneeLabel(member: { email: string; display_name?: string | null; role: CrmRole }) {
  const name = member.display_name || member.email
  return isAdminRole(member.role) ? `${name} (${roleLabel(member.role)})` : name
}

export function isCreativeRole(role: CrmRole | undefined | null) {
  return (CREATIVE_ROLES as readonly string[]).includes(String(role || ""))
}

/** Campaigns (and ad budgets) are hidden from designers and video editors. */
export function canSeeCampaigns(role: CrmRole | undefined | null) {
  return isAdminRole(role) || role === "client" || (isTeamRole(role) && !isCreativeRole(role))
}

export function canManageCampaigns(role: CrmRole | undefined | null) {
  return isAdminRole(role) || role === "team" || role === "marketer" || role === "account_manager"
}

/** What each agency role is for, shown when granting access. */
export const TEAM_ROLE_HINTS: Record<string, string> = {
  team: "Tasks, campaigns, creatives and files for the clients you assign.",
  account_manager: "Owns client communication for assigned clients: tasks, campaigns, Lead Quality, and their invoices (read only). Gets client-health alerts.",
  marketer: "Ads and Lead Quality for assigned clients. No finance.",
  content_manager: "Content calendar, creatives and tasks for assigned clients. No campaigns, ad budgets, contacts or finance.",
  designer: "Tasks, creatives and files for assigned clients only.",
  video_editor: "Tasks, creatives and files for assigned clients only.",
  freelancer: "Tasks, creatives and files for chosen clients only, until the access end date.",
}

export type ClientRole = "owner" | "manager" | "sales" | "accountant" | "viewer"
export const CLIENT_ROLE_LABELS: Record<ClientRole, string> = { owner: "Business owner", manager: "Manager", sales: "Sales staff", accountant: "Accountant", viewer: "Viewer" }
export const CLIENT_ROLE_HINTS: Record<Exclude<ClientRole, "owner">, string> = {
  manager: "Dashboard, leads, approvals, requests, content and reports. No invoices or agreements.",
  sales: "Only the leads assigned to them.",
  accountant: "Invoices and payments only.",
  viewer: "Dashboard, leads, content and reports, read only.",
}

/** The client-side role of a client login (the business owner when not set). */
export function clientRoleOf(user: { role: CrmRole; clientRole?: string; clientStaff?: boolean } | null | undefined): ClientRole | null {
  if (!user || user.role !== "client") return null
  if (user.clientStaff) return "sales"
  return (["owner", "manager", "sales", "accountant", "viewer"].includes(String(user.clientRole)) ? user.clientRole : "owner") as ClientRole
}

/** Which portal areas a client team member sees. Admins and the agency team are handled by their own rules. */
export function clientCan(user: Parameters<typeof clientRoleOf>[0], area: "leads" | "work" | "billing" | "documents" | "team" | "approve" | "request" | "content" | "reports") {
  const role = clientRoleOf(user)
  if (!role) return false
  if (role === "owner") return true
  if (role === "sales") return area === "leads"
  if (role === "accountant") return area === "billing"
  if (role === "manager") return !["billing", "documents", "team"].includes(area)
  return ["leads", "work", "content", "reports"].includes(area)
}
