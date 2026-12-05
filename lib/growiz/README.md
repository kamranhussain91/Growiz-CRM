# Growiz Media CRM

For GitHub, Vercel and Hostinger deployment, follow [VERCEL.md](VERCEL.md).

The owner and admins manage the agency. Team members can update assigned tasks, campaigns, creatives and business assets. Task conversations are shared with the assigned team member, the client, admins and the owner. Both the client and the team member can complete or reopen a task. Clients see their business, tasks, campaigns, creatives, issued invoices and payments. Clients can approve creatives or request changes. Finance manages invoices, payments, expenses and bank balances.

## Self-host on a Growiz subdomain

Use Node.js 24 or later. The standalone server uses Node built-ins. The Vercel adapter uses the libSQL client. From this folder run `node --test access.test.mjs collaboration.test.mjs billing.test.mjs`. Set the following environment variables for both the service and the activation command.

| Variable | Purpose |
| --- | --- |
| OWNER_EMAIL | Exact email of the authorized first owner |
| PUBLIC_ORIGIN | Full public HTTPS origin for the chosen CRM subdomain |
| DATA_DIR | Persistent, private folder for the SQLite database |
| PORT | Internal listening port, default 4080 |

1. Run `node server.mjs activate owner@example.com` with the intended owner email in place of the example. Open the one-hour, single-use activation link and set a password after the service is running.
2. Start `node server.mjs` with a process manager. It listens on loopback. Route the selected hostname through an HTTPS reverse proxy to this process and point DNS to that hosting service. Keep the data directory outside the web root. For local evaluation the default origin is http://127.0.0.1:4080.
3. Add a client or convert a pipeline lead. Open **People & access**, grant access by email, choose the role and select the business for client logins.
4. Generate or enter a password while granting access and share it privately. Use at least eight characters and one digit. Edit the member to replace their password. The activation command also supports password resets. Disable accounts in People & access to revoke access.
5. Back up the SQLite database with a SQLite-aware backup process and verify restoration on your hosting service.

## Daily operations

Create a campaign for a client, select Google Ads, Meta Ads or Other, and enter spend, impressions, clicks and conversions. Figures are manually maintained campaign totals. Creatives link to an HTTPS asset and optionally a campaign for the same client. Configure the external asset's sharing permissions with its host. Client-facing notes should contain only information intended for that client.

Amounts use PKR. Set each bank's opening balance and record receipts and expenses against that bank. Linked payments reduce an invoice's outstanding amount. Bank balances and invoices are internal records. This version has no bank feed, payment processing, automatic ad-platform reporting or creative file storage.

## Sites edition

Run `node build.mjs` to package the server Worker. The tracked hosting manifest binds D1 as DB. The hosted edition uses Sites-verified sign-in headers. Configure OWNER_EMAIL before the first login. Access for team members and clients additionally requires platform audience access. Members with a CRM password unlock the workspace after signing into Sites with the invited email. Existing accounts keep their current sign-in until a CRM password is set. The self-hosted server independently verifies its own sessions and ignores incoming identity headers.

## Invoice workflow

Enter the bank name, account title, number, IBAN, SWIFT and branch in Bank accounts. Create a pending invoice, choose the client and receiving bank, enter issue and due dates, and add each service with its quantity and PKR unit price. Bank instructions and the billing contact are copied onto the invoice. Opening balances and internal bank notes stay private. Save the invoice before downloading its PDF or recording payment.

Clients see issued invoices on their dashboard and can report payment. Finance or an administrator can record a partial receipt in Payments or use Record full payment on the invoice for the remaining balance. Paid and Partially paid are calculated from linked receipts. A client report alone does not post cash. Earlier issued invoices remain accessible.

## Custom hostname and sign-in

For the self-hosted version, use Node 24+, persistent storage, and an HTTPS reverse proxy. For example, if Caddy runs on the same server, configure a site block for your chosen hostname with `reverse_proxy 127.0.0.1:4080`. Point the subdomain's DNS record to the server and set PUBLIC_ORIGIN to the exact HTTPS origin before starting the process. A fresh visit to / opens the branded /login page. The username is the member's email address. Apply the owner activation steps above before onboarding other users.

Hosted Sites uses its own sign-in before CRM access. The workspace password form appears for members with a CRM password after Sites verifies their identity. Set a person's display name in People & access. Clients see the assigned worker's display name on tasks. Older accounts use a readable name derived from their email prefix until a display name is saved.
