import { passwordWrites } from "./passwords.mjs"

type BoundQuery = {
  statement: { sql: string; args: unknown[] }
  first: () => Promise<Record<string, unknown> | null>
  all: () => Promise<{ results: Record<string, unknown>[] }>
  run: () => Promise<{ meta: { changes: number } }>
}

type PreviewDatabase = {
  prepare: (sql: string) => { bind: (...values: unknown[]) => BoundQuery }
  batch: (commands: BoundQuery[]) => Promise<unknown>
}

export const PREVIEW_OWNER_EMAIL = "preview@growizmedia.com"
export const PREVIEW_DEMO_ACCOUNTS = [
  { role: "Owner", email: PREVIEW_OWNER_EMAIL, password: "GrowizAdmin2026!" },
  { role: "Team", email: "maya@growizmedia.com", password: "GrowizTeam2026!" },
  { role: "Client", email: "client@northstarwellness.test", password: "GrowizClient2026!" },
]

function dateAtOffset(days: number) {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + days)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function timestampAtOffset(days: number, hour = 10) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(hour, 0, 0, 0)
  return date.getTime()
}

export async function seedPreviewWorkspace(db: PreviewDatabase) {
  const owner = PREVIEW_OWNER_EMAIL
  const maya = "maya@growizmedia.com"
  const finance = "omar@growizmedia.com"
  const clientUser = "client@northstarwellness.test"
  const clients = [
    {
      id: "client-northstar",
      name: "Northstar Wellness",
      client: "",
      assignee: "",
      data: {
        status: "Active",
        contact: "Elena Park",
        email: "elena@northstarwellness.test",
        phone: "+1 415 555 0142",
        address: "San Francisco, CA",
        website: "https://northstarwellness.test",
        notes: "Paid social and monthly growth reporting.",
      },
    },
    {
      id: "client-forma",
      name: "Forma Living",
      client: "",
      assignee: "",
      data: {
        status: "Active",
        contact: "Noah Bennett",
        email: "noah@formaliving.test",
        phone: "+1 212 555 0138",
        address: "Brooklyn, NY",
        website: "https://formaliving.test",
        notes: "Creative testing and ecommerce acquisition.",
      },
    },
    {
      id: "client-cove",
      name: "Cove Coffee",
      client: "",
      assignee: "",
      data: {
        status: "Onboarding",
        contact: "Mina Chen",
        email: "mina@covecoffee.test",
        phone: "+1 206 555 0164",
        address: "Seattle, WA",
        website: "https://covecoffee.test",
        notes: "Brand launch and first paid search campaign.",
      },
    },
  ]

  const records: Array<{ id: string; kind?: string; name: string; client?: string; assignee?: string; data: Record<string, unknown> }> = [
    ...clients,
    {
      id: "lead-kinfield",
      kind: "lead",
      name: "Kinfield Studio",
      assignee: maya,
      data: { status: "Proposal", email: "hello@kinfield.test", source: "Referral", value: 14000, followUp: dateAtOffset(3), notes: "Retainer proposal sent; follow up this week." },
    },
    {
      id: "lead-evergreen",
      kind: "lead",
      name: "Evergreen Market",
      assignee: maya,
      data: { status: "Contacted", email: "team@evergreen.test", source: "Website", value: 8200, followUp: dateAtOffset(-1), notes: "Referred by Northstar Wellness." },
    },
    {
      id: "lead-atlas",
      kind: "lead",
      name: "Atlas Kitchens",
      assignee: maya,
      data: { status: "New", email: "hello@atlaskitchens.test", source: "Paid search", value: 5600, followUp: dateAtOffset(0), notes: "Requested a growth audit through the website form." },
    },
    {
      id: "lead-harbor",
      kind: "lead",
      name: "Harbor House Goods",
      assignee: maya,
      data: { status: "Won", email: "team@harborhouse.test", source: "Partner referral", value: 19600, followUp: dateAtOffset(-12), notes: "Converted after a successful strategy workshop." },
    },
    {
      id: "lead-bluebird",
      kind: "lead",
      name: "Bluebird Dental",
      assignee: maya,
      data: { status: "Lost", email: "office@bluebirddental.test", source: "Instagram", value: 4200, notes: "Timing was not a fit this quarter." },
    },
    {
      id: "task-northstar-report",
      kind: "task",
      name: "November performance review",
      client: "client-northstar",
      assignee: maya,
      data: { status: "In progress", date: dateAtOffset(4), startDate: dateAtOffset(-2), dueDate: dateAtOffset(4), priority: "High", type: "Reporting", notes: "Compile channel learnings and next-month tests." },
    },
    {
      id: "task-forma-creative",
      kind: "task",
      name: "Approve holiday creative set",
      client: "client-forma",
      assignee: maya,
      data: { status: "In review", date: dateAtOffset(3), startDate: dateAtOffset(-1), dueDate: dateAtOffset(3), priority: "Urgent", type: "Creative", notes: "Three concepts are ready for client review." },
    },
    {
      id: "task-cove-onboarding",
      kind: "task",
      name: "Confirm launch tracking",
      client: "client-cove",
      assignee: maya,
      data: { status: "Pending", date: dateAtOffset(5), startDate: dateAtOffset(-2), dueDate: dateAtOffset(5), priority: "Medium", type: "Strategy", notes: "Confirm conversion events before launch." },
    },
    {
      id: "task-demo-overdue-report",
      kind: "task",
      name: "Demo · Prepare weekly performance recap",
      client: "client-northstar",
      assignee: maya,
      data: { status: "In progress", date: dateAtOffset(-3), startDate: dateAtOffset(-8), dueDate: dateAtOffset(-3), priority: "Urgent", type: "Reporting", notes: "Demo deadline fixture: overdue by three days." },
    },
    {
      id: "task-demo-overdue-creative",
      kind: "task",
      name: "Demo · Finalize paid social revisions",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Pending", date: dateAtOffset(-1), dueDate: dateAtOffset(-1), priority: "High", type: "Creative", notes: "Demo deadline fixture: overdue by one day." },
    },
    {
      id: "task-demo-today",
      kind: "task",
      name: "Demo · Share channel performance update",
      client: "client-northstar",
      assignee: maya,
      data: { status: "In progress", date: dateAtOffset(0), dueDate: dateAtOffset(0), priority: "High", type: "Reporting", notes: "Demo deadline fixture: due today." },
    },
    {
      id: "task-demo-upcoming",
      kind: "task",
      name: "Demo · Confirm next campaign budget",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Pending", date: dateAtOffset(2), dueDate: dateAtOffset(2), priority: "Medium", type: "Campaign", notes: "Demo deadline fixture: due in two days." },
    },
    {
      id: "task-demo-completed",
      kind: "task",
      name: "Demo · Publish November results recap",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Complete", date: dateAtOffset(-2), dueDate: dateAtOffset(-2), completedOn: dateAtOffset(-2), priority: "Low", type: "Reporting", notes: "Demo deadline fixture: completed; no overdue indicator should show." },
    },
    {
      id: "task-demo-forma-copy",
      kind: "task",
      name: "Demo · Refresh product page copy",
      client: "client-forma",
      assignee: maya,
      data: { status: "In progress", date: dateAtOffset(4), dueDate: dateAtOffset(4), priority: "High", type: "Creative", notes: "Coordinate the new product descriptions with the holiday campaign." },
    },
    {
      id: "task-demo-forma-launch-checklist",
      kind: "task",
      name: "Demo · Verify storefront launch checklist",
      client: "client-forma",
      assignee: maya,
      data: { status: "Pending", date: dateAtOffset(8), dueDate: dateAtOffset(8), completedOn: "", priority: "Medium", type: "Campaign", notes: "Demo task for the launch checklist." },
    },
    {
      id: "task-demo-cove-budget",
      kind: "task",
      name: "Demo · Confirm neighborhood launch budget",
      client: "client-cove",
      assignee: maya,
      data: { status: "Pending", date: dateAtOffset(1), dueDate: dateAtOffset(1), priority: "Medium", type: "Campaign", notes: "Due tomorrow: confirm the first-month media split." },
    },
    {
      id: "task-demo-cove-brand",
      kind: "task",
      name: "Demo · Approve coffee subscription landing page",
      client: "client-cove",
      assignee: maya,
      data: { status: "Pending", date: dateAtOffset(7), dueDate: dateAtOffset(7), priority: "Low", type: "Strategy", notes: "Review the first subscription landing page draft." },
    },
    {
      id: "campaign-northstar",
      kind: "campaign",
      name: "Winter reset · prospecting",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Active", platform: "Meta Ads", objective: "Lead generation", date: "2026-11-10", startDate: "2026-11-10", endDate: "2026-12-10", budget: 6500, budgetType: "Lifetime", spend: 4280, impressions: 184200, clicks: 5230, results: 408, snapshots: [{ week: "2026-11-02", impressions: 38200, clicks: 940, results: 73, spend: 860 }, { week: "2026-11-09", impressions: 42100, clicks: 1120, results: 88, spend: 990 }, { week: "2026-11-16", impressions: 47900, clicks: 1390, results: 116, spend: 1120 }, { week: "2026-11-23", impressions: 56000, clicks: 1780, results: 131, spend: 1310 }], notes: "Wellness product acquisition campaign." },
    },
    {
      id: "campaign-forma",
      kind: "campaign",
      name: "Holiday home edit",
      client: "client-forma",
      assignee: maya,
      data: { status: "Active", platform: "Google Ads", objective: "Sales", date: "2026-11-18", startDate: "2026-11-18", endDate: "2026-12-31", budget: 9000, budgetType: "Lifetime", spend: 6150, impressions: 213800, clicks: 6870, results: 562, snapshots: [{ week: "2026-11-16", impressions: 50600, clicks: 1540, results: 128, spend: 1480 }, { week: "2026-11-23", impressions: 73200, clicks: 2380, results: 190, spend: 2080 }, { week: "2026-11-30", impressions: 90000, clicks: 2950, results: 244, spend: 2590 }], notes: "Search and shopping campaign for seasonal collections." },
    },
    {
      id: "campaign-cove",
      kind: "campaign",
      name: "Neighborhood launch",
      client: "client-cove",
      assignee: maya,
      data: { status: "Draft", platform: "Other", objective: "Awareness", date: "2026-12-01", startDate: "2026-12-08", endDate: "2027-01-08", budget: 3200, budgetType: "Lifetime", spend: 0, impressions: 0, clicks: 0, results: 0, notes: "Launch plan awaiting client assets." },
    },
    {
      id: "campaign-northstar-retargeting",
      kind: "campaign",
      name: "Winter reset · returning customers",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Scheduled", platform: "Meta Ads", objective: "Repeat purchase", date: dateAtOffset(-3), startDate: dateAtOffset(1), endDate: dateAtOffset(28), budget: 2800, budgetType: "Monthly", spend: 0, impressions: 0, clicks: 0, results: 0, notes: "Retarget engaged visitors with the winter wellness bundle." },
    },
    {
      id: "creative-northstar",
      kind: "creative",
      name: "Winter reset · social concept",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Approved", campaign: "campaign-northstar", folder: "Paid social", url: "", previewImage: "/growiz/northstar-wellness-dropper.png", notes: "Approved concept. Demo artwork is shown in the campaign preview." },
    },
    {
      id: "creative-forma",
      kind: "creative",
      name: "Holiday home edit · carousel",
      client: "client-forma",
      assignee: maya,
      data: { status: "In review", campaign: "campaign-forma", folder: "Paid social", url: "", notes: "Waiting on the final product crop." },
    },
    {
      id: "creative-northstar-reel",
      kind: "creative",
      name: "Winter reset · creator reel",
      client: "client-northstar",
      assignee: maya,
      data: { status: "In review", campaign: "campaign-northstar", folder: "Short-form video", url: "", notes: "Vertical creator concept submitted for client review." },
    },
    {
      id: "creative-northstar-static",
      kind: "creative",
      name: "Winter reset · product still",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Approved", campaign: "campaign-northstar", folder: "Paid social", url: "", notes: "Approved product still for retargeting placements." },
    },
    {
      id: "creative-northstar-email",
      kind: "creative",
      name: "Winter reset · email feature",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Draft", campaign: "campaign-northstar-retargeting", folder: "Email", url: "", notes: "Email hero for the returning-customer offer." },
    },
    {
      id: "creative-forma-lifestyle",
      kind: "creative",
      name: "Forma · living room collection",
      client: "client-forma",
      assignee: maya,
      data: { status: "Changes requested", campaign: "campaign-forma", folder: "Lifestyle", url: "", notes: "Client requested a warmer crop and more space for the headline." },
    },
    {
      id: "creative-forma-product",
      kind: "creative",
      name: "Forma · product feature tiles",
      client: "client-forma",
      assignee: maya,
      data: { status: "Approved", campaign: "campaign-forma", folder: "Product", url: "", notes: "Approved product details for the carousel set." },
    },
    {
      id: "creative-forma-story",
      kind: "creative",
      name: "Forma · weekend story set",
      client: "client-forma",
      assignee: maya,
      data: { status: "Draft", campaign: "campaign-forma", folder: "Stories", url: "", notes: "Three-frame story set for the weekend promotion." },
    },
    {
      id: "creative-cove-launch",
      kind: "creative",
      name: "Cove · neighborhood launch graphic",
      client: "client-cove",
      assignee: maya,
      data: { status: "In review", campaign: "campaign-cove", folder: "Launch", url: "", notes: "Launch graphic for the cafe opening week." },
    },
    {
      id: "creative-cove-menu",
      kind: "creative",
      name: "Cove · seasonal menu card",
      client: "client-cove",
      assignee: maya,
      data: { status: "Draft", campaign: "campaign-cove", folder: "Print", url: "", notes: "Seasonal menu card for in-store and social use." },
    },
    {
      id: "creative-cove-story",
      kind: "creative",
      name: "Cove · opening week stories",
      client: "client-cove",
      assignee: maya,
      data: { status: "Approved", campaign: "campaign-cove", folder: "Stories", url: "", notes: "Approved story sequence announcing the opening week." },
    },
    {
      id: "asset-northstar-brand",
      kind: "asset",
      name: "Northstar brand guide",
      client: "client-northstar",
      assignee: maya,
      data: { status: "Active", url: "", notes: "Approved color and photography direction." },
    },
    {
      id: "asset-forma-product",
      kind: "asset",
      name: "Forma product photography",
      client: "client-forma",
      assignee: maya,
      data: { status: "Active", url: "", notes: "Current season product images." },
    },
    {
      id: "bank-operating",
      kind: "bank",
      name: "Operating account · demo",
      client: "",
      assignee: "",
      data: { status: "Active", accountTitle: "Growiz Media (demo)", accountNumber: "•••• 1842", iban: "", swift: "", branch: "", amount: 125000, notes: "Sample balance for preview only." },
    },
    {
      id: "bank-reserve",
      kind: "bank",
      name: "Tax reserve · demo",
      client: "",
      assignee: "",
      data: { status: "Active", accountTitle: "Growiz Media tax reserve (demo)", accountNumber: "•••• 6621", iban: "", swift: "", branch: "", amount: 48750, notes: "Second sample bank balance for preview only." },
    },
    {
      id: "invoice-northstar-dec",
      kind: "invoice",
      name: "Northstar · December retainer",
      client: "client-northstar",
      assignee: "",
      data: { status: "Pending", date: dateAtOffset(-1), due: dateAtOffset(13), bank: "bank-operating", items: [{ description: "Paid media management", qty: 1, rate: 8400 }], amount: 8400, clientNotifiedAt: timestampAtOffset(-1, 14), timeline: [{ id: "invoice-northstar-issued", event: "sent", label: "Invoice sent to client", actor: "Sana Malik", role: "owner", created: timestampAtOffset(-1, 14) }], billTo: { name: "Northstar Wellness", email: "elena@northstarwellness.test", address: "San Francisco, CA" }, notes: "December growth retainer." }
    },
    {
      id: "invoice-forma-nov",
      kind: "invoice",
      name: "Forma · November services",
      client: "client-forma",
      assignee: "",
      data: { status: "Payment reported", date: dateAtOffset(-7), due: dateAtOffset(8), bank: "bank-operating", items: [{ description: "Campaign strategy and creative", qty: 1, rate: 6200 }], amount: 6200, paymentReports: [{ id: "report-forma-demo", amount: 3100, date: dateAtOffset(-1), reference: "ACH-4931", method: "Bank transfer", status: "pending", reportedAt: timestampAtOffset(-1, 11) }], billTo: { name: "Forma Living", email: "noah@formaliving.test", address: "Brooklyn, NY" }, notes: "Monthly strategy and creative services." }
    },
    {
      id: "invoice-demo-overdue",
      kind: "invoice",
      name: "Demo · Northstar overdue retainer",
      client: "client-northstar",
      assignee: "",
      data: { status: "Pending", date: dateAtOffset(-12), due: dateAtOffset(-2), bank: "bank-operating", items: [{ description: "Demo account management", qty: 1, rate: 3200 }], amount: 3200, billTo: { name: "Northstar Wellness", email: "elena@northstarwellness.test", address: "San Francisco, CA" }, notes: "Demo invoice fixture: overdue by two days." },
    },
    {
      id: "invoice-demo-upcoming",
      kind: "invoice",
      name: "Demo · Northstar upcoming media invoice",
      client: "client-northstar",
      assignee: "",
      data: { status: "Pending", date: dateAtOffset(-2), due: dateAtOffset(3), bank: "bank-operating", items: [{ description: "Demo campaign media", qty: 1, rate: 4800 }], amount: 4800, billTo: { name: "Northstar Wellness", email: "elena@northstarwellness.test", address: "San Francisco, CA" }, notes: "Demo invoice fixture: due in three days." },
    },
    {
      id: "invoice-demo-today",
      kind: "invoice",
      name: "Demo · Northstar invoice due today",
      client: "client-northstar",
      assignee: "",
      data: { status: "Pending", date: dateAtOffset(-1), due: dateAtOffset(0), bank: "bank-operating", items: [{ description: "Demo optimization sprint", qty: 1, rate: 2100 }], amount: 2100, billTo: { name: "Northstar Wellness", email: "elena@northstarwellness.test", address: "San Francisco, CA" }, notes: "Demo invoice fixture: due today." },
    },
    {
      id: "invoice-demo-completed",
      kind: "invoice",
      name: "Demo · Northstar paid invoice",
      client: "client-northstar",
      assignee: "",
      data: { status: "Paid", date: dateAtOffset(-12), due: dateAtOffset(-4), bank: "bank-operating", items: [{ description: "Demo completed media package", qty: 1, rate: 1900 }], amount: 1900, timeline: [{ id: "payment-confirmed-demo", event: "payment-confirmed", label: "Payment confirmed", actor: "Sana Malik", role: "owner", created: timestampAtOffset(-3, 12) }], billTo: { name: "Northstar Wellness", email: "elena@northstarwellness.test", address: "San Francisco, CA" }, notes: "Demo invoice fixture: fully paid; it must not show as overdue." }
    },
    {
      id: "payment-demo-invoice-completed",
      kind: "payment",
      name: "Demo · Northstar invoice payment",
      client: "client-northstar",
      assignee: "",
      data: { status: "Received", date: dateAtOffset(-4), amount: 1900, invoice: "invoice-demo-completed", bank: "bank-operating", notes: "Demo settlement for the completed invoice fixture." },
    },
    {
      id: "payment-forma-deposit",
      kind: "payment",
      name: "Forma · November deposit",
      client: "client-forma",
      assignee: "",
      data: { status: "Received", date: dateAtOffset(-5), amount: 3100, invoice: "invoice-forma-nov", bank: "bank-operating", notes: "Sample partial payment." },
    },
    {
      id: "payment-northstar-partial",
      kind: "payment",
      name: "Northstar · campaign media deposit",
      client: "client-northstar",
      assignee: "",
      data: { status: "Received", date: dateAtOffset(-2), amount: 1200, invoice: "invoice-northstar-dec", bank: "bank-operating", notes: "Sample deposit toward the December retainer." },
    },
    {
      id: "expense-software",
      kind: "expense",
      name: "Creative software subscription",
      client: "",
      assignee: "",
      data: { status: "Recorded", date: dateAtOffset(-4), amount: 129, bank: "bank-operating", notes: "Monthly team software." },
    },
    {
      id: "expense-photo-studio",
      kind: "expense",
      name: "Product photography studio",
      client: "client-forma",
      assignee: "",
      data: { status: "Recorded", date: dateAtOffset(-3), amount: 680, bank: "bank-operating", category: "Production", notes: "Studio time and product styling for the holiday campaign." },
    },
  ]

  const memberRows = [
    [owner, "owner", "", "Sana Malik", 1],
    [maya, "team", "", "Maya Chen", 1],
    [finance, "finance", "", "Omar Rahman", 1],
    [clientUser, "client", "client-northstar", "Elena Park", 1],
  ]

  for (const [email, role, client, displayName, active] of memberRows) {
    await db.prepare("INSERT OR IGNORE INTO members(email,uid,role,client,active,display_name) VALUES(?,NULL,?,?,?,?)")
      .bind(email, role, client, active, displayName).run()
  }
  for (const [email, offset] of [[owner, 0], [maya, -1], [finance, -2], [clientUser, -3]] as Array<[string, number]>) {
    await db.prepare("UPDATE members SET last_active=? WHERE email=? AND last_active=0")
      .bind(timestampAtOffset(offset, 10), email).run()
  }
  await db.prepare("DELETE FROM workspace_sessions WHERE email=? AND uid=?")
    .bind(owner, `local:${owner}`).run()
  await db.prepare("UPDATE members SET uid=? WHERE email=? AND (uid IS NULL OR uid=?)")
    .bind(`vercel:${owner}`, owner, `local:${owner}`).run()

  const query = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values)
  for (const account of PREVIEW_DEMO_ACCOUNTS) {
    await db.batch(await passwordWrites(query, account.email, account.password))
  }

  for (const record of records) {
    await db.prepare("INSERT OR IGNORE INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)")
      .bind(record.id, record.kind || "client", record.name, record.client || "", record.assignee || "", JSON.stringify(record.data)).run()
  }

  await db.prepare("CREATE TABLE IF NOT EXISTS preview_seed_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)").bind().run()
  const deadlineSeedDate = dateAtOffset(0)
  const deadlineSeedVersion = await db.prepare("SELECT value FROM preview_seed_meta WHERE key=?").bind("deadline-fixtures-v2").first()
  if (deadlineSeedVersion?.value !== deadlineSeedDate) {
    const rollingDeadlineIds = new Set([
      "task-northstar-report", "task-forma-creative", "task-cove-onboarding", "task-demo-overdue-report",
      "task-demo-overdue-creative", "task-demo-today", "task-demo-upcoming", "task-demo-completed",
      "task-demo-forma-copy", "task-demo-forma-launch-checklist", "task-demo-cove-budget", "task-demo-cove-brand",
      "invoice-northstar-dec", "invoice-forma-nov", "invoice-demo-overdue", "invoice-demo-upcoming",
      "invoice-demo-today", "invoice-demo-completed",
    ])
    for (const record of records.filter((item) => rollingDeadlineIds.has(item.id))) {
      const existing = await db.prepare("SELECT data FROM records WHERE id=?").bind(record.id).first()
      if (!existing) continue
      const savedData = JSON.parse(String(existing.data || "{}")) as Record<string, unknown>
      let changed = false
      for (const [key, value] of Object.entries(record.data)) {
        if ((["date", "startDate", "dueDate", "due"].includes(key) || (record.id === "task-demo-forma-launch-checklist" && ["status", "completedOn"].includes(key))) && savedData[key] !== value) {
          savedData[key] = value
          changed = true
        }
      }
      if (changed) await db.prepare("UPDATE records SET data=?,version=version+1 WHERE id=?").bind(JSON.stringify(savedData), record.id).run()
    }
    await db.prepare("INSERT INTO preview_seed_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind("deadline-fixtures-v2", deadlineSeedDate).run()
  }

  for (const record of records.filter((item) => item.kind === "campaign" || item.kind === "creative" || ["invoice-northstar-dec", "invoice-forma-nov", "invoice-demo-completed"].includes(item.id))) {
    const existing = await db.prepare("SELECT data FROM records WHERE id=? AND kind=?").bind(record.id, record.kind || "client").first()
    if (!existing) continue
    const savedData = JSON.parse(String(existing.data || "{}")) as Record<string, unknown>
    let changed = false
    for (const [key, value] of Object.entries(record.data)) {
      if (savedData[key] === undefined) { savedData[key] = value; changed = true }
    }
    if (changed) await db.prepare("UPDATE records SET data=?,version=version+1 WHERE id=? AND kind=?").bind(JSON.stringify(savedData), record.id, record.kind || "client").run()
  }

  for (const clientId of ["client-northstar", "client-forma", "client-cove"]) {
    await db.prepare("INSERT OR IGNORE INTO client_team_assignments(client_id,member_email) VALUES(?,?)")
      .bind(clientId, maya).run()
  }

  const meetings = [
    { id: "meeting-northstar-december-review", client_id: "client-northstar", title: "December growth review", starts_at: `${dateAtOffset(1)}T10:00`, link: "https://meet.google.com/demo-northstar", attendees: [owner, maya, "elena@northstarwellness.test"], agenda: "Review November performance, agree the December test plan, and confirm the media mix.", notes: "Bring the channel comparison and the new customer cohort breakdown.", action_items: [{ id: "action-northstar-media-plan", title: "Share revised media plan", dueDate: dateAtOffset(3), assignee: maya, taskId: "" }], created_by: owner, created_at: timestampAtOffset(-4, 10), updated_at: timestampAtOffset(-1, 13) },
    { id: "meeting-forma-holiday-checkin", client_id: "client-forma", title: "Holiday campaign check-in", starts_at: `${dateAtOffset(5)}T13:30`, link: "https://meet.google.com/demo-forma", attendees: [owner, maya, "noah@formaliving.test"], agenda: "Review creative revisions and confirm the final product photography crop.", notes: "Waiting on the client to choose between the warm and neutral crop.", action_items: [], created_by: owner, created_at: timestampAtOffset(-2, 9), updated_at: timestampAtOffset(-1, 16) },
    { id: "meeting-cove-onboarding", client_id: "client-cove", title: "Cove onboarding session", starts_at: `${dateAtOffset(-8)}T09:00`, link: "", attendees: [maya, "mina@covecoffee.test"], agenda: "Confirm launch goals, access, and the first-week measurement plan.", notes: "Tracking checklist completed; budget confirmation is still open.", action_items: [{ id: "action-cove-tracking", title: "Validate conversion tracking", dueDate: dateAtOffset(-6), assignee: maya, taskId: "" }], created_by: owner, created_at: timestampAtOffset(-15, 10), updated_at: timestampAtOffset(-8, 10) },
  ]
  for (const meeting of meetings) {
    await db.prepare("INSERT OR IGNORE INTO meetings(id,client_id,title,starts_at,link,attendees,agenda,notes,action_items,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(meeting.id, meeting.client_id, meeting.title, meeting.starts_at, meeting.link, JSON.stringify(meeting.attendees), meeting.agenda, meeting.notes, JSON.stringify(meeting.action_items), meeting.created_by, meeting.created_at, meeting.updated_at).run()
  }

  await db.prepare(`INSERT OR IGNORE INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at)
    SELECT 'preview-payment:' || payment.id,json_extract(payment.data,'$.bank'),'credit',CAST(ROUND(json_extract(payment.data,'$.amount')*100) AS INTEGER),payment.name,COALESCE(json_extract(payment.data,'$.date'),date('now')),'payment',payment.id,CAST(strftime('%s','now') AS INTEGER)*1000
    FROM records payment JOIN records bank ON bank.id=json_extract(payment.data,'$.bank') AND bank.kind='bank'
    WHERE payment.kind='payment' AND json_extract(payment.data,'$.status')='Received' AND CAST(ROUND(COALESCE(json_extract(payment.data,'$.amount'),0)*100) AS INTEGER)>0`).bind().run()
  await db.prepare(`INSERT OR IGNORE INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at)
    SELECT 'preview-expense:' || expense.id,json_extract(expense.data,'$.bank'),'debit',CAST(ROUND(json_extract(expense.data,'$.amount')*100) AS INTEGER),expense.name,COALESCE(json_extract(expense.data,'$.date'),date('now')),'expense',expense.id,CAST(strftime('%s','now') AS INTEGER)*1000
    FROM records expense JOIN records bank ON bank.id=json_extract(expense.data,'$.bank') AND bank.kind='bank'
    WHERE expense.kind='expense' AND json_extract(expense.data,'$.status')='Recorded' AND CAST(ROUND(COALESCE(json_extract(expense.data,'$.amount'),0)*100) AS INTEGER)>0`).bind().run()

  const taskMessages = [
    ["message-northstar-1", "task-northstar-report", owner, "owner", "The client review is booked for tomorrow. Please include the channel comparison.", timestampAtOffset(-1, 9)],
    ["message-northstar-2", "task-northstar-report", maya, "team", "On it — I have the November benchmarks ready.", timestampAtOffset(-1, 10)],
    ["message-forma-1", "task-forma-creative", clientUser, "client", "The new product crop looks good. I left one note on the final slide.", timestampAtOffset(0, 8)],
  ]
  for (const message of taskMessages) {
    await db.prepare("INSERT OR IGNORE INTO task_messages(id,task,author,role,body,created) VALUES(?,?,?,?,?,?)")
      .bind(...message).run()
  }
}
