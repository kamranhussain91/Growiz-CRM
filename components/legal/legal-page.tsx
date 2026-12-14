import Image from "next/image"
import Link from "next/link"
import type { ReactNode } from "react"

export const LEGAL_CONTACT = "growizmedia@gmail.com"
export const LEGAL_UPDATED = "14 December 2026"

/** Shared layout for the public Privacy Policy and Terms of Use pages. */
export function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return <main className="legal-page">
    <div className="legal-shell">
      <header className="legal-header">
        <Link href="/login" aria-label="Growiz Media CRM sign in"><Image src="/growiz-logo-dark.png" alt="Growiz Media" width={168} height={40} sizes="168px" priority /></Link>
        <nav aria-label="Legal"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/login">Sign in</Link></nav>
      </header>
      <article className="legal-card">
        <p className="legal-eyebrow">Growiz Media CRM</p>
        <h1>{title}</h1>
        <p className="legal-updated">Last updated {LEGAL_UPDATED}</p>
        <p className="legal-intro">{intro}</p>
        {children}
        <section><h2>Contact</h2><p>Questions or requests about this page: <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>.</p></section>
      </article>
      <p className="legal-footer">© 2026 Growiz Media · Pakistan</p>
    </div>
  </main>
}
