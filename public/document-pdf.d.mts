type Agency = { name: string; email?: string; phone?: string; address?: string; website?: string }
export function fmtDate(value: string | number): string
export function fmtDateTime(ms: number): string
export function brandedDocument<T>(pdf: new (...args: never[]) => T, logo: Uint8Array | null, spec: Record<string, unknown>): T
export function agreementSpec(document: unknown, agency: Agency): Record<string, unknown>
export function reportSpec(report: unknown): Record<string, unknown>
export function downloadAgreement(document: unknown, agency: Agency): Promise<void>
export function downloadReport(report: unknown): Promise<void>
export function internalReportSpec(report: unknown, extra: unknown): Record<string, unknown>
export function downloadInternalReport(report: unknown, extra: unknown): Promise<void>
