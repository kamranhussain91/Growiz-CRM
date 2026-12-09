import type { CrmRole } from "./types"

/** Roles that deliver client work. They only see their assigned clients and never see finance. */
export const TEAM_ROLES = ["team", "marketer", "designer", "video_editor"] as const
/** Creative-only roles: no campaigns, ad budgets or client contact details. */
export const CREATIVE_ROLES = ["designer", "video_editor"] as const
export const ADMIN_ROLES = ["owner", "admin"] as const

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  team: "Team member",
  marketer: "Marketer",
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
  return isAdminRole(role) || role === "client"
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
  return isAdminRole(role) || role === "team" || role === "marketer"
}
