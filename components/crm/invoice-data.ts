import { AGENCY_PROFILE, downloadInvoice, invoicePresentation } from "@/public/invoice-pdf.mjs"
import { currencyLabel, invoiceNumber } from "./finance-utils"
import type { BillingParty, CrmRecord } from "./types"

export const agencyDefaults = { ...AGENCY_PROFILE }

export function billingContact(data: Record<string, unknown>, name: string): BillingParty {
  return {
    name: String(data.name || name),
    contact: String(data.contact || ""),
    address: String(data.address || ""),
    email: String(data.email || ""),
    phone: String(data.phone || ""),
  }
}

export function bankRemittance(bank?: CrmRecord) {
  if (!bank) return undefined
  const { accountType, accountTitle, accountNumber, iban, swift, branch, branchCode, bankAddress, holderAddress, routingNumber, paymentEmail } = bank.data
  return { name: bank.name, accountType, accountTitle, accountNumber, iban, swift, branch, branchCode, bankAddress, holderAddress, routingNumber, paymentEmail }
}

export function invoiceForDisplay(invoice: CrmRecord, invoices: CrmRecord[], client?: CrmRecord): CrmRecord {
  return {
    ...invoice,
    data: {
      ...invoice.data,
      number: invoiceNumber(invoice, invoices),
      currency: currencyLabel(invoice.data.currency),
      billTo: invoice.data.billTo || (client ? billingContact(client.data, client.name) : undefined),
    },
  }
}

export function styledInvoiceStatus(invoice: CrmRecord, paid: number) {
  return invoicePresentation(invoice, undefined, paid).statusText
}

export function downloadInvoicePdf(invoice: CrmRecord, paid: number, agency?: BillingParty) {
  return downloadInvoice(invoice, undefined, paid, agency)
}
