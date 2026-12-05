import type { Metadata } from "next"
import { InviteAcceptance } from "./invite-acceptance"

export const metadata: Metadata = {
  title: "Accept invitation | Growiz Media CRM",
  description: "Set up your secure Growiz Media CRM workspace account.",
  robots: { index: false, follow: false },
}

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams
  return <InviteAcceptance token={token} />
}
