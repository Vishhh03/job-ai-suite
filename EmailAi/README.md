# EmailAi — Gmail Job Application AI Assistant

A personal Cloudflare Workers + Workers AI ("Neurons") assistant that reads your Gmail (`Inbox` and `Sent`), filters out newsletters and job-alert digests before spending Neurons, extracts applied job details and status updates into **Cloudflare D1**, syncs live to a **Google Sheet** (preserving a manual `User Notes` column), and provides a one-click **`.xlsx`** workbook export.

## Features

- **Single-user Google OAuth 2.0 (PKCE) & Session Auth:** Only `ALLOWED_EMAIL` can sign in, trigger syncs, review ambiguous items, or export `.xlsx`. OAuth tokens are encrypted at rest in D1 with AES-256-GCM derived from `SESSION_SECRET`.
- **Inbox + Sent Gmail Sync:**
  - Configurable initial historical backfill (default `60` days).
  - Incremental `history.list` sync every **15 minutes** (`*/15 * * * *`) via Cron Trigger (0 Neurons used when no new mail arrives).
- **Workers Free Plan Neuron Protection:**
  - Deterministic 0-Neuron pre-filter drops promotions, OTPs, personal Sent chats, and LinkedIn/Indeed job-alert digests.
  - Defaults to `@cf/meta/llama-4-scout-17b-16e-instruct` with JSON Schema structured output and automatic fallback to `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (configurable via `AI_PRIMARY_MODEL` and `AI_FALLBACK_MODEL`).
  - Tracks estimated UTC daily Neuron usage in D1 (`DAILY_NEURON_SOFT_LIMIT=8500` under the 10,000 free Neurons/day cap) and pauses/queues excess backfill cleanly for the next day.
  - Optional GraphQL Analytics integration to display actual account Neuron usage in the dashboard (configurable in the Settings UI or via `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`).
- **Deduplication & Stage Guards:**
  - Matches updates across Gmail threads by `threadId` or normalized `Company + Role`, advancing stages (`Applied` → `Assessment` → `Interviewing` → `Offer` / `Rejected` / `Withdrawn`) without downgrading from out-of-order emails.
  - Routes ambiguous or low-confidence detections to a **`Needs Review`** sheet tab and inline review queue.
- **Hybrid Google Sheets Sync, Manual Entry & `.xlsx` Download:**
  - Auto-creates a formatted `"Job Applications Tracker (EmailAi)"` Google Sheet (or connects an existing Sheet URL/ID).
  - Log portal/referral applications manually or edit stage, location, and **`User Notes`** inline from the web dashboard — synced two-way with Google Sheets and included in `.xlsx` exports.
  - Generates a two-tab OOXML `.xlsx` file (`Applications` and `Needs Review`) via `/export.xlsx` (supporting active status & search filters).
- **Inbox & AI Customization:**
  - Configure the AI auto-log confidence threshold (`0.50`–`0.95`), Gmail browser account slot (`u/0`–`u/9`), and custom `0`-Neuron ignored sender/domain rules directly from Settings.
  - Switch between **Cloudflare Workers AI** (`workers-ai`) and BYOK external providers (`gemini`, `openai`, `anthropic`, or `openai-compatible` endpoints like OpenRouter/Ollama) with encrypted D1 key storage and hybrid `<provider>:<model>` overrides via `src/ai/providers.ts`.

---

## Prerequisites

- **Node.js** `^22.23.0 || ^24.22.0 || ^26.12.0`
- A **Cloudflare account** (Free plan is sufficient)
- A **Google Cloud project** (for Gmail + Google Sheets OAuth credentials)

Install dependencies:

```bash
npm install
```

---

## 1. Google Cloud OAuth Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable both APIs under **APIs & Services → Library**:
   - **Gmail API**
   - **Google Sheets API**
3. Configure **Google Auth Platform → Audience / OAuth consent screen**:
   - User Type: **External**.
   - Scopes: `openid`, `email`, `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/spreadsheets`.
   - **Important:** Under **Audience / Publishing status**, click **Publish App** (leave it unverified for personal use). If left in _Testing_ mode, Google expires refresh tokens every **7 days** (though you can add yourself under _Test users_ while testing). On first sign-in for an unverified app, click _Advanced → Go to app_.
4. Under **Clients → Create OAuth client ID** (Web application), add your **Authorized redirect URIs**:
   - Local dev: `http://localhost:5173/auth/callback` (match the exact port printed by `npm run dev`)
   - Production: `https://<your-worker>.<your-subdomain>.workers.dev/auth/callback` (or `https://<your-custom-domain>/auth/callback` if using a custom domain)

---

## 2. Local Development

1. Copy `.dev.vars.example` to `.dev.vars` and fill in your values:
   ```bash
   cp .dev.vars.example .dev.vars
   ```
   Generate a random `SESSION_SECRET` (at least 32 characters), for example:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
2. Sign in to Cloudflare with `cf` (needed for remote Workers AI calls during `cf dev`):
   ```bash
   npx cf auth login
   ```
3. Start the local dev server:
   ```bash
   npm run dev
   ```
4. Open the printed local URL (typically `http://localhost:5173`), click **Sign in with Google**, and click **Sync Now** to run your initial backfill and create your Google Sheet.

---

## 3. Deploy to Your Cloudflare Account

By default, [`cloudflare.config.ts`](cloudflare.config.ts) deploys to `*.workers.dev` and auto-provisions a D1 database named `emailai-db`.

1. Create a production secrets file (gitignored via `.secrets*`) with your production credentials:
   ```bash
   cp .dev.vars.example .secrets.prod
   ```
   Fill in `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, a strong `SESSION_SECRET`, and `ALLOWED_EMAIL`.
2. Deploy the Worker and upload secrets in one step (auto-provisions D1 on first deploy):
   ```bash
   npx cf deploy --secrets-file .secrets.prod
   ```
3. Look up your provisioned D1 database ID (`npx cf d1 list`) and apply the SQL migrations:
   ```bash
   npx cf d1 migrations apply <your-d1-uuid>
   ```
   _(The Worker also runs idempotent schema initialization automatically on first request.)_
4. Make sure your deployed URL (`https://<your-worker>.<your-subdomain>.workers.dev/auth/callback`, or your custom domain) is added to your Google OAuth **Authorized redirect URIs**.
5. Open your deployed Worker URL, sign in with Google, and click **Sync Now**. Subsequent updates run automatically every 15 minutes.

### Optional Custom Domain & Config Overrides

[`cloudflare.config.ts`](cloudflare.config.ts) reads optional build/deploy-time environment variables if you want to customize names or attach your own domain:

| Variable                   | Default                                    | Purpose                                                                                  |
| -------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `CLOUDFLARE_CUSTOM_DOMAIN` | _(unset — uses `*.workers.dev`)_           | Attach a custom domain on your Cloudflare zone and disable `workers.dev`                 |
| `CLOUDFLARE_WORKER_NAME`   | `emailai`                                  | Override the Worker name                                                                 |
| `CLOUDFLARE_D1_NAME`       | `emailai-db`                               | Override the D1 database name                                                            |
| `CLOUDFLARE_D1_ID`         | _(unset — auto-provisions)_                | Bind to an existing D1 database UUID                                                     |
| `CLOUDFLARE_ACCOUNT_ID`    | _(unset)_                                  | Optional default Account ID for Cloudflare GraphQL Neurons tracking                      |
| `AI_PROVIDER`              | `workers-ai`                               | Default AI provider (`workers-ai`, `gemini`, `openai`, `anthropic`, `openai-compatible`) |
| `AI_BASE_URL`              | _(unset)_                                  | Optional custom API base URL (required for `openai-compatible`)                          |
| `AI_PRIMARY_MODEL`         | `@cf/meta/llama-4-scout-17b-16e-instruct`  | Primary extraction model (supports `<provider>:<model>`)                                 |
| `AI_FALLBACK_MODEL`        | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Fallback extraction model (supports `<provider>:<model>`)                                |

> **Tip (multiple Google accounts in one browser):** Generated `Open in Gmail` links point to `https://mail.google.com/mail/u/0/#all/...`, which opens your browser's primary (`u/0`) Google account.
> **Optional actual Neuron tracking:** After signing in, scroll to **Cloudflare Actual Neurons** in Settings to enter your 32-character Cloudflare Account ID and a read-only token with **Account → Account Analytics → Read**.

---

## Checks & Tests

```bash
npm run check   # Regenerate types, check formatting, lint, and typecheck
npm test        # Run all Vitest tests inside workerd
npm run build   # Build the production Worker bundle
```
