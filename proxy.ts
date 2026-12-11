import { NextResponse, type NextRequest } from "next/server"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { hasActiveSession } from "@/lib/growiz/passwords.mjs"

const SESSION_COOKIE = /(?:^|;\s*)__Host-growiz_unlock=[a-f0-9]{64}(?:;|$)/

async function signedIn(request: NextRequest) {
  const cookieHeader = request.headers.get("cookie") || ""
  if (!SESSION_COOKIE.test(cookieHeader)) return false
  try {
    return await hasActiveSession(await getRuntimeDatabase(), cookieHeader)
  } catch (error) {
    // Database briefly unreachable: let the app load and show its own message instead of looping to /login.
    console.error("[Growiz CRM] Session check failed.", error)
    return null
  }
}

/**
 * Runs before the page renders: signed-out visitors get a real redirect to /login (no app-shell flash),
 * and signed-in people who open /login go straight to their workspace.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const session = await signedIn(request)
  if (pathname === "/" && session === false) return NextResponse.redirect(new URL("/login", request.url))
  if (pathname === "/login" && session === true) return NextResponse.redirect(new URL("/", request.url))
  return NextResponse.next()
}

export const config = { matcher: ["/", "/login"] }
