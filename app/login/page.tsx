import type { Metadata } from "next"
import LoginPage from "./login-page"

export const metadata: Metadata = {
  title: "Growiz Media CRM | Client & Team Workspace",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default function LoginRoute() {
  // Public OAuth client ID (not a secret). No ID set = no Google button.
  return <LoginPage googleClientId={String(process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim()} />
}
