import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } })
	.process;

function readEnv(key: string): string | undefined {
	const value = nodeProcess?.env?.[key]?.trim();
	return value || undefined;
}

const workerName = readEnv("CLOUDFLARE_WORKER_NAME") || "jobsai";
const d1Name = readEnv("CLOUDFLARE_D1_NAME") || "jobsai-db";
const d1Id = readEnv("CLOUDFLARE_D1_ID");
const emailAiDbName = readEnv("EMAILAI_D1_NAME") || "emailai-db";
const emailAiDbId = readEnv("EMAILAI_D1_ID");
const customDomain = readEnv("CLOUDFLARE_CUSTOM_DOMAIN");
const accountId = readEnv("CLOUDFLARE_ACCOUNT_ID");
const decisionModel = readEnv("AI_DECISION_MODEL") || "@cf/ibm-granite/granite-4.0-h-micro";
const extractModel = readEnv("AI_EXTRACT_MODEL") || "@cf/meta/llama-4-scout-17b-16e-instruct";
const fallbackModel = readEnv("AI_FALLBACK_MODEL") || "@cf/meta/llama-3.2-3b-instruct";
const aiProvider = readEnv("AI_PROVIDER");
const aiBaseUrl = readEnv("AI_BASE_URL");

export default defineConfig({
	worker: {
		name: workerName,
		compatibilityDate: "2026-12-17",
		compatibilityFlags: ["nodejs_compat"],
		domains: customDomain ? [customDomain] : undefined,
		workersDev: !customDomain,
		entrypoint,
		observability: {
			enabled: true,
			logs: {
				enabled: true,
				headSamplingRate: 1,
			},
			traces: {
				enabled: true,
				headSamplingRate: 0.1,
			},
		},
		exports: {
			default: exports.worker(),
			ScrapeWorkflow: exports.workflow({
				name: "jobsai-scrape-workflow",
				limits: { steps: 500 },
				concurrency: { limit: 1 },
			}),
		},
		triggers: [triggers.scheduled({ schedule: "0 3 * * *" })],
		env: {
			DB: bindings.d1(d1Id ? { name: d1Name, id: d1Id } : { name: d1Name }),
			EMAILAI_DB: bindings.d1(
				emailAiDbId ? { name: emailAiDbName, id: emailAiDbId } : { name: emailAiDbName },
			),
			AI: bindings.ai(),
			BROWSER: bindings.browser(),
			SCRAPE_WORKFLOW: bindings.workflow({
				name: "jobsai-scrape-workflow",
				worker: workerName,
				exportName: "ScrapeWorkflow",
			}),
			AI_PROVIDER: aiProvider ? bindings.text(aiProvider) : undefined,
			AI_BASE_URL: aiBaseUrl ? bindings.text(aiBaseUrl) : undefined,
			AI_DECISION_MODEL: bindings.text(decisionModel),
			AI_EXTRACT_MODEL: bindings.text(extractModel),
			AI_FALLBACK_MODEL: bindings.text(fallbackModel),
			DAILY_NEURON_SOFT_LIMIT: bindings.text("5500"),
			DAILY_BROWSER_MS_SOFT_LIMIT: bindings.text("480000"),
			MAX_CANDIDATES_PER_BATCH: bindings.text("10"),
			CLOUDFLARE_ACCOUNT_ID: accountId ? bindings.text(accountId) : undefined,
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
			SESSION_SECRET: bindings.secret(),
			ALLOWED_EMAIL: bindings.secret(),
		},
	},
});
