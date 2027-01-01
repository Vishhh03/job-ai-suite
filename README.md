# Job AI Suite

A Cloudflare-native monorepo containing two **Cloudflare Workers + D1 + Workers AI** applications for discovering software engineering roles and tracking every application end-to-end on the **Cloudflare Workers Free Plan**:

| Application | Purpose | Core Stack |
| --- | --- | --- |
| [`EmailAi/`](./EmailAi) | **Gmail Job Application AI Assistant** — scans `Inbox` & `Sent` mail, drops newsletters/alerts at `0` Neurons, extracts job applications & stage progressions into **D1**, syncs live to **Google Sheets** (preserving `User Notes`), and exports `.xlsx`. | Workers, D1, Workers AI, Cron (`*/15 * * * *`), Google OAuth 2.0 + Gmail & Sheets APIs |
| [`JobsAi/`](./JobsAi) | **Early-Career Software & DevOps Scraper** — crawls 17+ curated ATS & remote boards via **Cloudflare Workflows**, runs a 4-stage AI screening funnel, and auto-marks applied jobs from `EmailAi`'s D1 database. | Workers, Workflows, D1, Workers AI, Browser Rendering, Cron (`0 3 * * *`) |

---

## Architecture Overview

```mermaid
flowchart LR
  subgraph Discovery["JobsAi (Job Discovery)"]
    ATS["17+ ATS & Job Feeds\n(Ashby, Greenhouse, Lever, RSS, SPA)"] --> WF["Cloudflare Workflow\n(ScrapeWorkflow)"]
    WF --> PF1["0-Neuron Hash &\nRegex Pre-filter"]
    PF1 --> GATE["Stage 2: Granite Micro\nDecision Gate"]
    GATE --> EXT["Stage 3: Llama 4 Scout\nSmart Extractor"]
    EXT --> JDB[("JobsAi D1\n(jobsai-db)")]
  end

  subgraph Tracking["EmailAi (Application Tracker)"]
    GM["Gmail API\n(Inbox + Sent)"] --> PF2["0-Neuron Digest &\nClickbait Filter"]
    PF2 --> EAI["Llama 4 Scout\nStructured Extractor"]
    EAI --> EDB[("EmailAi D1\n(emailai-db)")]
    EDB <--> GS["Google Sheets\n(Preserves User Notes)"]
  end

  EDB -. "Read-only EMAILAI_DB binding\nAuto-marks Applied roles" .-> JDB
```

---

## Prerequisites

- **Node.js** `^22.23.0 || ^24.22.0 || ^26.12.0`
- **Cloudflare account** (Workers Free plan supported; daily Neuron & Browser Rendering soft caps built in)
- **Google Cloud project** with OAuth 2.0 Web Client credentials:
  - `EmailAi` uses `openid`, `email`, `gmail.readonly`, and `spreadsheets` scopes.
  - `JobsAi` uses `openid` and `email` scopes solely to gate the Admin panel (public board requires no sign-in).

---

## Quick Start

Install dependencies for both Workers from the repository root:

```bash
npm run install:all
```

Run checks, `workerd` integration tests, and production builds across the suite:

```bash
npm run check   # Generate Cloudflare Worker types + format/lint/typecheck both apps
npm test        # Run Vitest suites inside workerd for EmailAi and JobsAi
npm run build   # Build production Worker bundles for EmailAi and JobsAi
```

Start either application locally:

```bash
# Start EmailAi locally (copy EmailAi/.dev.vars.example -> EmailAi/.dev.vars first)
npm run dev:emailai

# Start JobsAi locally (copy JobsAi/.dev.vars.example -> JobsAi/.dev.vars first)
npm run dev:jobsai
```

---

## Cross-App D1 Integration (`EMAILAI_DB`)

`JobsAi` binds read-only to `EmailAi`'s D1 database (`emailai-db`) so roles you apply to in Gmail are automatically marked **`Applied`** on the `JobsAi` board:

1. Deploy `EmailAi` first so `emailai-db` exists in your Cloudflare account (see [`EmailAi/README.md`](./EmailAi/README.md)).
2. Deploy `JobsAi` to the same Cloudflare account — `cloudflare.config.ts` binds to `emailai-db` by name automatically, or you can pin an explicit UUID via `EMAILAI_D1_ID` (see [`JobsAi/README.md`](./JobsAi/README.md)).

---

## Extensible AI Providers

Both `EmailAi` and `JobsAi` default to **Cloudflare Workers AI** (`env.AI` + daily Neuron soft caps), and share a pluggable `AiProviderRegistry` (`src/ai/providers.ts`) supporting:

- `workers-ai` — Default built-in Cloudflare Workers AI binding (`@cf/...`)
- `gemini` — Google Gemini Interactions API (`/v1/interactions`, e.g. `gemini-3.5-flash-lite`, `gemini-4-hydrogen`)
- `openai` — OpenAI Chat Completions (`/v1/chat/completions`, e.g. `gpt-4.1-mini`, `gpt-4.1-nano`)
- `anthropic` — Anthropic Messages API (`/v1/messages`, e.g. `claude-haiku-4-5`, `claude-sonnet-4-5`)
- `openai-compatible` — Custom base URL endpoints (OpenRouter, Groq, Together, vLLM, Ollama, Cloudflare AI Gateway)

Providers, encrypted API keys (AES-256-GCM in D1), base URLs, and per-stage model specs (including hybrid `<provider>:<model>` routing such as `gemini:gemini-3.5-flash-lite` for Decision Gate + `anthropic:claude-sonnet-4-5` for Smart Extractor) can be configured directly in each app's Settings UI or via `.dev.vars` / Worker secrets (`AI_PROVIDER`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AI_BASE_URL`, `AI_API_KEY`). Custom providers can also be registered in code with `registry.register(adapter)`.

---

## Project Documentation

- **[`EmailAi/README.md`](./EmailAi/README.md)** — Google Cloud OAuth setup, Gmail backfill & 15-minute cron sync, Google Sheets hybrid sync, Neuron budget guardrails, and deployment overrides.
- **[`JobsAi/README.md`](./JobsAi/README.md)** — 4-stage AI screening pipeline, supported ATS/feed adapters, Cloudflare Workflows batching, profile customization, and deployment guide.
