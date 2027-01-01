# JobsAi — Cost-Effective Early-Career Software & DevOps Scraper

A Cloudflare Workers + Workflows + D1 + Workers AI + Browser Rendering job aggregator that crawls **NETGEAR** and curated developer/ATS job boards to find **Software Engineering, DevOps, SRE, Cloud, Systems, and QA Automation** openings requiring **~2 years and strictly `< 3` years of experience** by default (customizable in Admin Settings for higher experience ceilings or global region modes).

## Cost-Effective 4-Stage AI Pipeline

1. **Stage 0 — Hash & Cross-Source Deduplication (`0` Neurons):** Computes a SHA-256 `content_hash` per job and cross-source `(company, title, region)` fingerprint in D1. Unchanged jobs across daily cron runs cost `0` AI calls.
2. **Stage 1 — Deterministic Filter & Section Compressor (`0` Neurons):** Excludes non-engineering, Senior/Staff/Principal/Director titles, and US-only roles, strips boilerplate footers, extracts only Qualifications/Requirements windows (~1.2 KB / ~300 tokens), and fast-rejects unambiguous `>= 3` year requirements via regex.
3. **Stage 2 — Fast Decision Model (`@cf/ibm-granite/granite-4.0-h-micro`, ~2–3 Neurons/job):** Classifies remaining candidates (`accept` / `stretch` / `reject`) with JSON Schema output before ever invoking a larger model.
4. **Stage 3 — Smart Extractor (`@cf/meta/llama-4-scout-17b-16e-instruct` -> fallback `@cf/meta/llama-3.2-3b-instruct`):** Runs **only** on accepted/stretch/uncertain postings to extract clean role metadata, experience evidence quotes, tech stack chips, region tags (`India`, `Remote`, `Europe`, `APAC`, `Global`), work mode, and second-opinion `final_keep` veto.

## Cloudflare Services Used

- **Cloudflare Workers + Custom Domain:** Serves public board (`GET /`, `GET /api/jobs`, `GET /export.xlsx`) and admin endpoints (`jobs.vishalshaji.com`).
- **Cloudflare Workflows (`ScrapeWorkflow`):** Runs per-source crawls, bounded detail fetches, and 10-job AI batches in isolated `step.do(...)` boundaries safe for **Workers Free Plan** `10 ms` CPU and `50` subrequest limits.
- **Cloudflare Cron Triggers (`0 3 * * *`):** Automatically triggers `ScrapeWorkflow` once daily (03:00 UTC / 08:30 IST).
- **Cloudflare D1 (`jobsai-db`):** Persists sources, `seen_postings`, staged candidates, matched jobs, run metrics, and daily Neuron/Browser usage.
- **Cloudflare Workers AI (`env.AI`):** Tiered Granite Micro + Llama 4 Scout / Llama 3.2 3B with `DAILY_NEURON_SOFT_LIMIT=5500`.
- **Cloudflare Browser Rendering (`env.BROWSER`):** Optional Quick Action (`markdown`) fallback for custom JS-only SPA career sites within a `480,000 ms` (8 min/day) Free-tier soft cap.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.dev.vars.example` to `.dev.vars` and fill in `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and `ALLOWED_EMAIL`.
3. Add `http://localhost:5173/auth/callback` and `https://jobs.vishalshaji.com/auth/callback` to your Google Cloud OAuth Client **Authorized redirect URIs**.
4. Run checks, tests, and local dev:
   ```bash
   npm run check
   npm test
   npm run dev
   ```

## Deploy to Your Cloudflare Account

1. Create `.secrets.prod` (gitignored):
   ```bash
   cp .dev.vars.example .secrets.prod
   ```
2. Deploy Worker + auto-provisioned D1 (optionally attach a custom domain via `CLOUDFLARE_CUSTOM_DOMAIN`):
   ```bash
   npx cf deploy --secrets-file .secrets.prod
   ```
3. Apply SQL migrations to the provisioned D1 database:
   ```bash
   npx cf d1 list
   npx cf d1 migrations apply <your-jobsai-db-uuid>
   ```
   _(Schema initialization and new column migrations also run idempotently on Worker startup.)_

## Customization

Sign in via **Menu → Admin Sign In (Google)** to customize without editing code:

- **Candidate Profile & Board Defaults:** Adjust the maximum experience ceiling (`1`–`15` years, default `< 3`), switch between `India + Eligible Remote` and `Global / All Regions` eligibility, set the default board region pill, and toggle stretch roles.
- **Custom ATS & Career Sources:** Add Ashby, Greenhouse, Lever, RSS, JSON-LD, or Browser Rendering SPA career pages with custom crawl intervals and public career URLs.
- **Extensible AI Provider & Model Routing:** Keep the default Workers AI two-tier funnel (`granite-4.0-h-micro` -> `llama-4-scout`) or switch to `gemini`, `openai`, `anthropic`, or any `openai-compatible` endpoint (including per-stage `<provider>:<model>` overrides) directly in Admin Settings or via Worker secrets (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AI_BASE_URL`, `AI_API_KEY`). Custom adapters can also be plugged into `AiProviderRegistry` in `src/ai/providers.ts`.
- **Visitor Bookmarks & Filtered Exports:** Visitors can save/star roles locally (`Saved` filter pill), press `/` to search, share URL-synced filter links, and export filtered `.xlsx` workbooks.
