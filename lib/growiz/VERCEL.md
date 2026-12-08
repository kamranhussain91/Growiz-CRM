# Deploy the Growiz CRM

## GitHub and Vercel

1. Extract the release ZIP. Upload its contents to the root of a private GitHub repository. Keep `api/`, `drizzle/`, `package.json` and `vercel.json` together.
2. Create a persistent libSQL database on Turso and generate a read/write token. The Vercel edition uses this database for clients, invoices, task messages, passwords and sessions. A new database starts empty. Existing Sites records require a separate data migration.
3. Import the repository into Vercel and use the **Next.js** framework preset with Node.js **24.x**. Vercel builds the App Router routes; `vercel.json` configures the daily notification cron.
4. Add these variables in the Vercel project's **Production** environment. Use a separate database for preview deployments.

| Variable | Purpose |
| --- | --- |
| TURSO_DATABASE_URL | The database URL starting with libsql:// |
| TURSO_AUTH_TOKEN | The database read/write token |
| OWNER_EMAIL | The email address for the first owner |
| INITIAL_OWNER_PASSWORD | A unique first-login password, 8–256 characters including a number |
| BLOB_READ_WRITE_TOKEN | Private Vercel Blob read/write token for authorized direct uploads (configured by the Blob integration) |
| RESEND_API_KEY | Resend API key for workspace notification emails |
| RESEND_EMAIL_DOMAIN | Verified sender domain used for `notifications@<domain>` |
| GROWIZ_APP_URL | Public HTTPS CRM URL used for links in notification emails |
| CRON_SECRET | Random bearer secret used to authenticate the daily reminder cron endpoint |

5. Deploy. On the first production API connection, runtime initialization applies pending database migrations. This change adds email-delivery tracking (`0007_email_notification_deliveries.sql`) and a PBKDF2 iteration column (`0008_workspace_password_iterations.sql`). It creates the first owner when the database has none. Existing 100,000-iteration password hashes are upgraded to 600,000 iterations at the next successful sign-in. Remove INITIAL_OWNER_PASSWORD after confirming first access; later deployments preserve the existing password.
6. Ensure the Resend sender domain is verified and that the Vercel project has the variables above in Production. The included vercel.json schedules a daily Vercel Cron at 09:00 UTC; set CRON_SECRET to authenticate due-date reminders, which send once per task/date.
7. Open **People & access** to create the team's and clients' logins. Set a display name for each team member. For a client, select the business they belong to.

Clients can submit task requests for their own business and attach reference files. Requests start unassigned; an owner or administrator assigns them to a team member. The client, assigned team member, and owners/administrators can access task attachments. Assigned team members can add deliverables for client review. These files use private Vercel Blob storage.

[Vercel GitHub integration](https://vercel.com/docs/git/vercel-for-github) · [Turso database reference](https://docs.turso.tech/sdk/ts/reference)

## Hostinger DNS

Add your chosen CRM hostname in **Vercel Project Settings → Domains**. At the domain's authoritative DNS provider (Hostinger hPanel if Hostinger manages your DNS), add a CNAME for just the CRM subdomain using the exact target Vercel supplies. Complete a TXT verification if requested. Vercel shows when DNS and HTTPS are ready.

Open the subdomain in a private browser window. The branded login accepts the member's email address and CRM password. Check the owner dashboard, then sign in as a client and verify their own tasks, pending invoice, bank instructions and PDF. Keep the current workspace available until any required data migration and checks are complete. [Vercel custom domain setup](https://vercel.com/docs/domains/set-up-custom-domain)

