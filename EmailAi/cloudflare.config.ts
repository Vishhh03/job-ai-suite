import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } })
	.process;

function readEnv(key: string): string | undefined {
	const value = nodeProcess?.env?.[key]?.trim();
	return value || undefined;
}

const workerName = readEnv("CLOUDFLARE_WORKER_NAME") || "emailai";
const d1Name = readEnv("CLOUDFLARE_D1_NAME") || "emailai-db";
const d1Id = readEnv("CLOUDFLARE_D1_ID");
const customDomain = readEnv("CLOUDFLARE_CUSTOM_DOMAIN");
const accountId = readEnv("CLOUDFLARE_ACCOUNT_ID");
const primaryModel = readEnv("AI_PRIMARY_MODEL") || "@cf/meta/llama-4-scout-17b-16e-instruct";
const fallbackModel = readEnv("AI_FALLBACK_MODEL") || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const aiProvider = readEnv("AI_PROVIDER");
const aiBaseUrl = readEnv("AI_BASE_URL");

export default defineConfig({
	worker: {
		name: workerName,
		compatibilityDate: "2026-12-08",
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
		triggers: [triggers.scheduled({ schedule: "*/15 * * * *" })],
		env: {
			DB: bindings.d1(d1Id ? { name: d1Name, id: d1Id } : { name: d1Name }),
			AI: bindings.ai(),
			AI_PROVIDER: aiProvider ? bindings.text(aiProvider) : undefined,
			AI_BASE_URL: aiBaseUrl ? bindings.text(aiBaseUrl) : undefined,
			AI_PRIMARY_MODEL: bindings.text(primaryModel),
			AI_FALLBACK_MODEL: bindings.text(fallbackModel),
			DEFAULT_BACKFILL_DAYS: bindings.text("60"),
			DAILY_NEURON_SOFT_LIMIT: bindings.text("8500"),
			MAX_AI_EMAILS_PER_RUN: bindings.text("15"),
			CLOUDFLARE_ACCOUNT_ID: accountId ? bindings.text(accountId) : undefined,
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
			SESSION_SECRET: bindings.secret(),
			ALLOWED_EMAIL: bindings.secret(),
		},
	},
});
