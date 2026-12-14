import type { Metadata } from "next"
import { LegalPage, LEGAL_CONTACT } from "@/components/legal/legal-page"

export const metadata: Metadata = { title: "Privacy Policy | Growiz Media CRM", robots: { index: true, follow: true } }

export default function PrivacyPolicy() {
  return <LegalPage title="Privacy Policy" intro="This policy explains what information the Growiz Media CRM holds, why, who it is shared with, and the choices you have. It applies to our clients, the people they invite, and the Growiz Media team using the portal.">
    <section><h2>Who we are</h2><p>Growiz Media is a performance marketing agency based in Pakistan. We provide this CRM to our clients to manage their marketing, leads, approvals, meetings and invoices with us.</p></section>
    <section><h2>Information we hold</h2><ul>
      <li><strong>Account details:</strong> name, work email, role and the business you belong to. Passwords are stored only as secure hashes.</li>
      <li><strong>Business details:</strong> contacts, billing details, country, time zone, invoices and payment records.</li>
      <li><strong>Marketing data:</strong> campaign results from ad accounts you connect, and creatives, files and messages shared in the portal.</li>
      <li><strong>Leads:</strong> enquiries from your ad forms or sheets you connect, such as name, phone, email, city and form answers, plus the stage and notes your team adds.</li>
      <li><strong>Security records:</strong> sign-in times, a limited activity log, and IP addresses used to block repeated failed sign-ins.</li>
      <li><strong>Google sign-in:</strong> if you choose it, Google confirms your email address. It only works for emails already added by your administrator.</li>
    </ul></section>
    <section><h2>How we use it</h2><ul>
      <li>To deliver and report on the services in your agreement with us.</li>
      <li>To show each client their own results, leads, approvals and invoices.</li>
      <li>To send notifications you can switch off in your preferences, such as new leads, approvals and invoice reminders.</li>
      <li>When enabled for your account, to send lead stage updates (for example Qualified or Converted) to your own Meta dataset, using the lead ID and hashed contact details, so your ads can optimise for better leads.</li>
      <li>To keep the portal secure and meet legal and accounting obligations.</li>
    </ul><p>We do not sell personal information and we do not use your data to advertise to you.</p></section>
    <section><h2>Your leads</h2><p>For lead data, your business decides why and how it is collected; Growiz Media processes it on your instructions to provide our services. Make sure your forms tell people how their details will be used. Leads you delete stay deleted and are not imported again.</p></section>
    <section><h2>Who we share it with</h2><p>Only with services needed to run the portal, each under its own privacy terms: Vercel (hosting), Turso (database), Resend (email delivery), Meta (ad results, lead forms and conversion updates you enable) and Google (sign-in and sheets you connect). Each client&apos;s data is kept separate and is never shown to another client.</p></section>
    <section><h2>International transfers</h2><p>These providers may process data outside your country, including in the United States and the European Union, using their standard safeguards.</p></section>
    <section><h2>How long we keep it</h2><p>We keep your information while your account is active and as long as needed for our agreement, accounting and legal obligations. Backups are kept for a limited period. When an engagement ends you can ask for an export or for deletion.</p></section>
    <section><h2>Security</h2><p>Encrypted connections, hashed passwords, role-based permissions, per-client data separation, sign-in protection and an activity log for sensitive changes.</p></section>
    <section><h2>Your rights</h2><p>You can ask to access, correct, export or delete your personal information, or object to how it is used, by emailing <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>. If you submitted a form to one of our clients, contact that business first; we will help them respond.</p></section>
    <section><h2>Cookies</h2><p>The portal uses only essential cookies: one keeps you signed in, one remembers your light or dark theme. There are no advertising or tracking cookies.</p></section>
    <section><h2>Changes</h2><p>We will update this page when our practices change and show the new date at the top. Clients are asked to accept important changes in the portal.</p></section>
  </LegalPage>
}
