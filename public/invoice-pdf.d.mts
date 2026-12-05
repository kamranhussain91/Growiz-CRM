type Party = { name: string; address: string; phone: string; email: string; contact?: string; website?: string; taxId?: string }
type Invoice = { name: string; data?: Record<string, unknown>; clientName?: string; billingStatus?: string }

export const AGENCY_PROFILE: Required<Omit<Party, 'contact'>>
export function paymentDetails(remittance?: Record<string, unknown>): [string, unknown][]
export function invoicePresentation(invoice: Invoice, client?: Partial<Party>, paid?: number, agency?: Party): {
  currency: string
  money: (amount: number) => string
  num: (amount: number) => string
  items: { description: string; qty: number; rate: number }[]
  balance: number
  statusText: 'DUE' | 'OVERDUE' | 'PARTIALLY PAID' | 'PAYMENT REPORTED' | 'PAID' | 'VOID' | 'DRAFT'
  statusColor: string
  statusBg: string
  number: string
  from: Party
  bill: Partial<Party>
  payRows: [string, unknown][]
  totalsRows: [string, string][]
  meta: [string, string][]
}
export function invoiceDocument<T>(pdf: new (...args: never[]) => T, logo: Uint8Array | null, invoice: Invoice, client?: Partial<Party>, paid?: number, agency?: Party): T
export function downloadInvoice(invoice: Invoice, client?: Partial<Party>, paid?: number, agency?: Party): Promise<void>
