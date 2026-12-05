import { createClient } from "@libsql/client"
import { mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { seedPreviewWorkspace, PREVIEW_OWNER_EMAIL } from "./preview-seed"
import { passwordWrites } from "./passwords.mjs"
import { isValidOwnerEmail } from "./owner-email.mjs"
import { ensureInvoiceNumberIndex } from "./invoice-number.mjs"
import { initializeSchema } from "./schema-init.mjs"

export const isPreviewDemo = process.env.NODE_ENV !== "production" && !process.env.TURSO_DATABASE_URL && process.env.GROWIZ_DEMO_DATA !== "false"

type BoundStatement = {
  statement: { sql: string; args: unknown[] }
  first: () => Promise<Record<string, unknown> | null>
  all: () => Promise<{ results: Record<string, unknown>[] }>
  run: () => Promise<{ meta: { changes: number } }>
}

export type GrowizDatabase = {
  client: ReturnType<typeof createClient>
  prepare: (sql: string) => { bind: (...args: unknown[]) => BoundStatement }
  batch: (commands: BoundStatement[]) => Promise<unknown>
}

function adapter(client: ReturnType<typeof createClient>): GrowizDatabase {
  return {
    client,
    prepare: (sql) => ({
      bind: (...args) => {
        const statement = { sql, args } as never
        return {
          statement: { sql, args },
          first: async () => (await client.execute(statement)).rows[0] ?? null,
          all: async () => ({ results: (await client.execute(statement)).rows as Record<string, unknown>[] }),
          run: async () => ({ meta: { changes: (await client.execute(statement)).rowsAffected } }),
        }
      },
    }),
    batch: (commands) => client.batch(commands.map((command) => command.statement as never), "write"),
  }
}

async function ensureInitialOwner(db: GrowizDatabase) {
  const existingOwner = await db.prepare("SELECT 1 FROM members WHERE role='owner' LIMIT 1").bind().first()
  if (existingOwner) return

  const email = process.env.OWNER_EMAIL?.trim().toLowerCase() || ""
  const password = process.env.INITIAL_OWNER_PASSWORD || ""
  if (!isValidOwnerEmail(email)) {
    throw new Error("OWNER_EMAIL must be configured before the CRM can initialize its first workspace owner.")
  }
  if (password.length < 8 || password.length > 256 || !/[0-9]/.test(password)) {
    throw new Error("INITIAL_OWNER_PASSWORD must be 8–256 characters and include a number for the first workspace owner.")
  }

  const query = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args)
  const passwordSetup = await passwordWrites(query, email, password)
  await db.batch([
    query("INSERT INTO members(email,uid,role) VALUES(?,?,'owner')", email, `vercel:${email}`),
    ...passwordSetup,
  ])
}

async function createRuntimeDatabase() {
  const remoteUrl = process.env.TURSO_DATABASE_URL?.trim()
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim()

  if (remoteUrl && !authToken) {
    throw new Error("TURSO_AUTH_TOKEN is required when TURSO_DATABASE_URL is set.")
  }
  if (!remoteUrl && process.env.NODE_ENV === "production") {
    throw new Error("Configure TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to connect the CRM database.")
  }

  const localFile = resolve(process.cwd(), ".data/growiz/crm.sqlite")
  if (!remoteUrl) mkdirSync(dirname(localFile), { recursive: true })

  const client = createClient(remoteUrl
    ? { url: remoteUrl, authToken }
    : { url: `file:${localFile}` })
  await initializeSchema(client)

  const db = adapter(client)
  await ensureInvoiceNumberIndex(db)
  if (isPreviewDemo) await seedPreviewWorkspace(db)
  else await ensureInitialOwner(db)
  return db
}

const runtimeGlobal = globalThis as typeof globalThis & {
  __growizDatabasePromise?: Promise<GrowizDatabase>
}

export function getRuntimeDatabase() {
  runtimeGlobal.__growizDatabasePromise ??= createRuntimeDatabase().catch((error) => {
    runtimeGlobal.__growizDatabasePromise = undefined
    throw error
  })
  return runtimeGlobal.__growizDatabasePromise
}

export const previewOwnerEmail = isPreviewDemo ? PREVIEW_OWNER_EMAIL : ""
