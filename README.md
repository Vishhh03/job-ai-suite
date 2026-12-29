# Job AI Suite

A monorepo containing two personal **Cloudflare Workers + D1 + Workers AI** applications for tracking and discovering software engineering jobs:

| Project | Description |
| --- | --- |
| [`EmailAi/`](./EmailAi) | Gmail Job Application AI Assistant — reads Inbox & Sent mail, extracts applications and stage updates into Cloudflare D1, syncs live to Google Sheets, and exports `.xlsx`. |
| [`JobsAi/`](./JobsAi) | Early-Career Software & DevOps Job Scraper — crawls curated career/ATS boards with Cloudflare Workflows, filters with a tiered Workers AI pipeline, and integrates with `EmailAi`'s D1 database. |

## Getting Started

Each project is self-contained with its own `package.json`, `cloudflare.config.ts`, `migrations/`, and `README.md`.

```bash
# EmailAi
cd EmailAi
npm install
npm run dev

# JobsAi
cd JobsAi
npm install
npm run dev
```

See [`EmailAi/README.md`](./EmailAi/README.md) and [`JobsAi/README.md`](./JobsAi/README.md) for OAuth setup, configuration, and deployment instructions.
