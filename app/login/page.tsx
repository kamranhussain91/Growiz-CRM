import type { Metadata } from "next"
import LoginPage from "./login-page"

export const metadata: Metadata = {
  title: "Growiz Media CRM | Client & Team Workspace",
  robots: { index: false, follow: false },
}

export default function LoginRoute() {
  return <LoginPage />
}
