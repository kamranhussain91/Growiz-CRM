import type { CrmRole } from "./types"

/** Roles that deliver client work. They only see their assigned clients and never see finance. */
export const TEAM_ROLES = ["team", "designer", "video_editor"] as const
export const ADMIN_ROLES = ["owner", "admin"] as const

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  team: "Team member",
  designer: "Designer",
  video_editor: "Video editor",
  client: "Client",
  finance: "Finance",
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
