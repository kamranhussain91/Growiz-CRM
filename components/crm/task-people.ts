import type { CrmRecord, CrmState } from "./types"
import { isAdminRole, isTeamRole } from "./roles"

/** A task has one lead assignee (task.assignee) plus optional co-assignees (data.coAssignees). */
export function coAssignees(task: CrmRecord): string[] {
  return Array.isArray(task.data.coAssignees) ? (task.data.coAssignees as unknown[]).map((email) => String(email || "").toLowerCase()).filter(Boolean) : []
}

/** Every email on the task that this viewer is allowed to know (admins: everyone; team: themselves). */
export function taskPeopleEmails(task: CrmRecord): string[] {
  return [...new Set([String(task.assignee || "").toLowerCase(), ...coAssignees(task)].filter(Boolean))]
}

export function isOnTask(task: CrmRecord, email: string | undefined) {
  const me = String(email || "").toLowerCase()
  return Boolean(me) && taskPeopleEmails(task).includes(me)
}

/** Display names: lead first, then co-assignees. */
export function taskPeopleNames(task: CrmRecord, state?: CrmState): string[] {
  const lead = task.workerName || task.assignee || ""
  const fromServer = Array.isArray(task.data.coAssigneeNames) ? (task.data.coAssigneeNames as unknown[]).map(String) : []
  const co = fromServer.length ? fromServer : coAssignees(task).map((email) => state?.members.find((member) => member.email === email)?.display_name || email.split("@")[0])
  return [lead, ...co].filter(Boolean)
}

export function taskPeopleLabel(task: CrmRecord, state?: CrmState) {
  const names = taskPeopleNames(task, state)
  return names.length ? names.join(", ") : "Unassigned"
}

/** Admins can delete any task; the person who created a task can delete it until it is submitted or done. */
export function canDeleteTask(task: CrmRecord, state: CrmState) {
  if (isAdminRole(state.user.role)) return true
  const creator = String(task.data.createdBy || task.data.requestedBy || "").toLowerCase()
  const status = String(task.data.status || "")
  return Boolean(creator) && creator === String(state.user.email || "").toLowerCase() && !["Complete", "In review"].includes(status)
}

/** People who can work on a client's task: admins always, team roles only when assigned to that client. */
export function assignableMembers(state: CrmState, clientId: string) {
  const onClient = new Set((state.assignments || []).filter((item) => item.client_id === clientId).map((item) => item.member_email))
  return state.members
    .filter((member) => (member.active === true || member.active === 1) && (isAdminRole(member.role) || (isTeamRole(member.role) && onClient.has(member.email))))
    .sort((a, b) => Number(isAdminRole(a.role)) - Number(isAdminRole(b.role)) || (a.display_name || a.email).localeCompare(b.display_name || b.email))
}
