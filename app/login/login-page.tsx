"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import Image from "next/image"
import { BarChart3, CircleAlert, Eye, EyeOff, Inbox, ShieldCheck } from "lucide-react"
import { GrowizLoading } from "@/components/crm/loading"
import { Button } from "@/components/ui/button"

const loginUrl = "/api?route=login"
const unavailable = "The workspace is temporarily unavailable."
const blockedCookie = "Your browser blocked the sign-in cookie. Open the CRM directly in its own tab (not inside a preview frame) and try again."

function signInError(status: number) {
  if (status === 401) return "Incorrect email or password."
  if (status === 403) return "Sign-in was blocked for this address. Please reload the page and try again."
  if (status === 429) return "Too many sign-in attempts. Please try again in 15 minutes."
  if (status >= 500) return unavailable
  return "We couldn't sign you in. Please try again."
}

type GoogleId = { accounts: { id: { initialize: (options: Record<string, unknown>) => void; renderButton: (element: HTMLElement, options: Record<string, unknown>) => void } } }

export default function LoginPage({ googleClientId = "" }: { googleClientId?: string }) {
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)

  const googleButton = useRef<HTMLDivElement>(null)
  const [googleReady, setGoogleReady] = useState(false)
  useEffect(() => {
    if (!googleClientId || !googleButton.current) return
    const render = () => {
      const google = (window as unknown as { google?: GoogleId }).google
      if (!google || !googleButton.current) return
      google.accounts.id.initialize({ client_id: googleClientId, callback: (reply: { credential?: string }) => void googleSignIn(reply.credential || ""), ux_mode: "popup", auto_select: false, cancel_on_tap_outside: true })
      googleButton.current.replaceChildren()
      setGoogleReady(true)
      google.accounts.id.renderButton(googleButton.current, { type: "standard", theme: "outline", size: "large", text: "continue_with", shape: "rectangular", logo_alignment: "center", width: Math.min((document.querySelector(".login-form") as HTMLElement | null)?.offsetWidth || googleButton.current.offsetWidth || 360, 400) })
    }
    if ((window as unknown as { google?: GoogleId }).google) { render(); return }
    const script = document.createElement("script")
    script.src = "https://accounts.google.com/gsi/client"
    script.async = true
    script.onload = render
    document.head.appendChild(script)
    return () => { script.onload = null }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleClientId])

  async function googleSignIn(credential: string) {
    if (!credential) return
    setPending(true)
    setError("")
    try {
      const response = await fetch("/api?route=google-login", { method: "POST", body: JSON.stringify({ credential }), credentials: "same-origin", headers: { "Content-Type": "application/json", Accept: "application/json" } })
      if (response.status !== 204) {
        const reply = await response.json().catch(() => null)
        setError(reply?.error || signInError(response.status))
        setPending(false)
        return
      }
      window.location.assign("/")
    } catch {
      setError("We couldn't reach the workspace. Try again shortly.")
      setPending(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return

    const data = new FormData(event.currentTarget)
    const body = new URLSearchParams({
      email: String(data.get("email") ?? "").trim(),
      password: String(data.get("password") ?? ""),
    })
    setPending(true)
    setError("")

    let navigating = false
    try {
      const response = await fetch(loginUrl, { method: "POST", body, credentials: "same-origin", headers: { Accept: "application/json" } })
      if (response.status !== 204) {
        console.error("[Growiz CRM] Sign-in failed:", response.status, response.url)
        if (response.status === 403) {
          const denial = await response.json().catch(() => null)
          if (denial?.diagnostics) console.warn("[Growiz CRM] Sign-in CSRF diagnostics:", denial.diagnostics)
        }
        setError(signInError(response.status))
        return
      }

      const session = await fetch("/api?route=session", { credentials: "same-origin", cache: "no-store" })
      if (!session.ok) {
        console.error("[Growiz CRM] Sign-in session check failed:", session.status, session.url)
        setError(session.status === 401 ? blockedCookie : signInError(session.status))
        return
      }

      navigating = true
      window.location.assign("/")
    } catch {
      navigating = false
      setError("We couldn't reach the workspace. Try again shortly.")
    } finally {
      if (!navigating) setPending(false)
    }
  }

  return (
    <main className="login-page">
      <div className="login-split">
      <aside className="login-hero" aria-hidden="true">
        <Image className="login-hero-logo" src="/growiz-logo.png" alt="" width={180} height={44} sizes="180px" priority />
        <div className="login-hero-copy">
          <p className="login-hero-eyebrow">Client &amp; Team Workspace</p>
          <h2>Your marketing, leads and growth in one place.</h2>
          <ul>
            <li><Inbox size={18} /> Every lead, followed up and tracked</li>
            <li><BarChart3 size={18} /> Live campaign results and reports</li>
            <li><ShieldCheck size={18} /> Approvals, meetings and invoices, secured</li>
          </ul>
        </div>
        <p className="login-hero-foot">© 2026 Growiz Media</p>
      </aside>
      <div className="login-shell">
        <Image className="login-brand" src="/growiz-logo-dark.png" alt="Growiz Media" width={208} height={50} sizes="208px" loading="eager" priority />
        <section className="login-card" aria-labelledby="login-title">
          <h1 id="login-title">Sign in</h1>
          <p className="login-subtitle">Welcome back. Sign in to your workspace.</p>
          <form className="login-form" method="post" action={loginUrl} onSubmit={handleSubmit}>
            <div className="login-field">
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={320} placeholder="name@company.com" />
            </div>
            <div className="login-field">
              <label htmlFor="password">Password</label>
              <div className="login-password">
                <input id="password" name="password" type={passwordVisible ? "text" : "password"} autoComplete="current-password" spellCheck={false} required maxLength={256} placeholder="Enter your password" />
                <button type="button" className="login-password-toggle" aria-label={passwordVisible ? "Hide password" : "Show password"} aria-controls="password" onClick={() => setPasswordVisible((visible) => !visible)}>
                  {passwordVisible ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
                </button>
              </div>
            </div>
            {error ? (
              <p className="login-error" role="alert">
                <CircleAlert aria-hidden="true" size={16} />
                <span>{error}</span>
              </p>
            ) : null}
            <Button className="login-submit" type="submit" disabled={pending} aria-busy={pending}>
              {pending ? <GrowizLoading kind="login" /> : null}
              Sign in
            </Button>
          </form>
          {googleClientId ? <div className="login-google-block" hidden={!googleReady}>
            <div className="login-divider" role="separator"><span>or</span></div>
            <div className="login-google" ref={googleButton} aria-label="Continue with Google" />
          </div> : null}
        </section>
        <p className="login-footer"><a href="/reset">Forgot password?</a> · Need access? <strong>Contact your administrator.</strong></p>
        <p className="login-legal"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>
      </div>
      </div>
    </main>
  )
}
