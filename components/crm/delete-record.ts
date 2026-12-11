import type { CrmRecord } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { showToast } from "./feedback"
import { confirmAction } from "./confirm-dialog"

const WARNINGS: Record<string, string> = {
  task: "Its conversation, files list and time log are removed too.",
  lead: "The lead and its history are removed from the pipeline.",
  campaign: "Creatives, leads and expenses linked to it stay, but lose the link.",
  expense: "The amount is added back to the bank balance.",
  payment: "The amount is removed from the bank balance and the invoice shows it as unpaid again.",
  client: "All of the client's tasks, campaigns, creatives, assets and meetings are removed and the client's logins are disabled. Clients with invoices or payments cannot be deleted.",
}

/** Admin-only permanent delete with a confirmation. Returns true when the record was deleted. */
export async function deleteCrmRecord(record: CrmRecord): Promise<boolean> {
  const kind = record.kind === "client" ? "client" : record.kind
  const label = kind === "task" ? "task" : kind
  if (!await confirmAction({ title: `Delete this ${label}?`, message: `“${record.name}” will be permanently deleted. ${WARNINGS[kind] || ""} This cannot be undone.`, confirmLabel: `Delete ${label}` })) return false
  await crmAction({ action: "deleteRecord", id: record.id, version: record.version })
  await refreshCrm()
  showToast(`${kind[0].toUpperCase()}${kind.slice(1)} deleted.`)
  return true
}
