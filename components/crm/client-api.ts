import { mutate, preload } from "swr"
import type { CrmState } from "./types"
import { responseError } from "@/lib/growiz/response-error.mjs"

export const financeLedgerKey = "/api?route=crm&scope=finance"

export async function fetchFinanceLedger(key: string): Promise<{ ledger: NonNullable<CrmState["ledger"]> }> {
  const response = await fetch(key, { cache: "no-store" })
  if (!response.ok) throw new Error(await responseError(response, "Bank activity could not be loaded."))
  return response.json()
}

export function prefetchFinanceLedger() {
  void preload(financeLedgerKey, fetchFinanceLedger).catch(() => {})
}

export function revalidateFinanceLedger() {
  return mutate(financeLedgerKey)
}

export type CrmActionResult = { id?: string; ok?: boolean; taskId?: string; inviteToken?: string; expiresAt?: number }


declare global {
  interface Window {
    GROWIZ_NAVIGATE?: (route: string) => void
    GROWIZ_CREATE_RECORD?: (kind: string, clientId?: string) => void
    GROWIZ_EDIT_RECORD?: (id: string) => void
    GROWIZ_REFRESH?: () => Promise<void>
    GROWIZ_CONFIRM?: (options: { title: string; message?: string; confirmLabel?: string; cancelLabel?: string; tone?: "danger" | "default" }) => Promise<boolean>
    GROWIZ_CLIENT_FILTER?: string
    GROWIZ_TASK_TO_OPEN?: string
  }
}

export class CrmActionError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export async function crmAction<T extends CrmActionResult = CrmActionResult>(payload: Record<string, unknown>): Promise<T> {
  let response: Response
  try {
    response = await fetch("/api?route=crm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new CrmActionError(typeof navigator !== "undefined" && navigator.onLine === false ? "You are offline. Reconnect to the internet, then save again." : "The connection dropped before the change reached the server. Check your internet and try again.", 0)
  }
  const result = await response.json().catch(() => ({ error: response.status >= 500 ? "The server is busy. Wait a moment and try again." : "The server sent an unexpected reply. Try again." })) as T & { error?: string }
  if (!response.ok) throw new CrmActionError(result.error || "The change could not be saved.", response.status)
  return result
}

export async function refreshCrm() {
  await Promise.all([window.GROWIZ_REFRESH?.(), revalidateFinanceLedger()])
}

export function openTask(taskId: string) {
  window.GROWIZ_TASK_TO_OPEN = taskId
  window.GROWIZ_NAVIGATE?.("task")
}
