import type { Metadata } from "next"
import LoginPage from "./login-page"

export const metadata: Metadata = {
  title: "Sign in | Growiz Media CRM",
  robots: { index: false, follow: false },
}

export default function LoginRoute() {
  return <LoginPage />
}
