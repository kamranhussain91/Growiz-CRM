import type { Metadata } from "next"
import { ResetPassword } from "./reset-password"

export const metadata: Metadata = {
  title: "Reset password | Growiz Media CRM",
  description: "Reset your Growiz Media CRM password.",
  robots: { index: false, follow: false },
}

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams
  return <ResetPassword token={token} />
}
