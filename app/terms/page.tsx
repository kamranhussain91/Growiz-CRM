import type { Metadata } from "next"
import { LegalPage } from "@/components/legal/legal-page"

export const metadata: Metadata = { title: "Terms of Use | Growiz Media CRM", robots: { index: true, follow: true } }

export default function TermsOfUse() {
  return <LegalPage title="Terms of Use" intro="These terms apply to everyone who uses the Growiz Media CRM. Your service agreement or proposal with Growiz Media sets out the services, fees and commercial terms; if anything here conflicts with it, the agreement applies.">
    <section><h2>Access and accounts</h2><ul>
      <li>Access is by invitation only. Keep your password private and sign out on shared devices.</li>
      <li>Clients are responsible for the staff they add and for removing access when someone leaves.</li>
      <li>Tell us straight away if you think your account has been used without permission.</li>
    </ul></section>
    <section><h2>Your responsibilities</h2><ul>
      <li>Only upload information you are allowed to share, and keep your business details accurate.</li>
      <li>Collect leads lawfully, with the notices and consent your country requires.</li>
      <li>Give us the permissions needed for the accounts you ask us to manage, such as ad accounts, Pages and datasets.</li>
    </ul></section>
    <section><h2>Acceptable use</h2><p>Do not try to access another client&apos;s data, test or bypass security, overload the service, or use the portal for anything unlawful. We may suspend access that puts the service or other clients at risk.</p></section>
    <section><h2>Your data</h2><p>Your business data remains yours. We use it to provide our services and to run the portal, as described in the <a href="/privacy">Privacy Policy</a>. You can request an export at any time.</p></section>
    <section><h2>Results and reports</h2><p>Campaign results, lead counts and reports come from the platforms you connect and from what your team records. Figures can change as platforms update their data.</p></section>
    <section><h2>Invoices and payments</h2><p>Amounts, currency, due dates and payment details are shown on each invoice. International clients can pay by bank transfer using the details on the invoice; a payment is complete once it reaches our account.</p></section>
    <section><h2>Confidentiality</h2><p>We keep your business information confidential and share it only as needed to deliver our services. Please treat our strategies, reports and materials shared in the portal the same way.</p></section>
    <section><h2>Availability</h2><p>We work to keep the portal available and secure, but it may occasionally be unavailable for maintenance or reasons outside our control.</p></section>
    <section><h2>Ending access</h2><p>Access ends when your engagement ends or when you ask us to close it. You can request an export of your data before or within 30 days after access ends.</p></section>
    <section><h2>Changes</h2><p>We may update these terms and will show the new date at the top. Clients are asked to accept important changes in the portal.</p></section>
    <section><h2>Governing law</h2><p>These terms are governed by the laws of Pakistan, unless your service agreement says otherwise.</p></section>
  </LegalPage>
}
