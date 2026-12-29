import { decryptSecretValue } from "../auth/crypto.ts";
import { getDailyUsage, upsertActualNeuronUsage } from "../db/repository.ts";
import type { AppSettingsRow, DailyUsageRow } from "../types.ts";
import { logWarn } from "../utils/logger.ts";

const CLOUDFLARE_GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const ANALYTICS_TIMEOUT_MS = 4_500;
const STALE_ACTUAL_MS = 60_000;

const ACTUAL_NEURONS_QUERY = `query ($accountTag: String!, $utcDate: Date!) {
	viewer {
		accounts(filter: { accountTag: $accountTag }) {
			aiInferenceAdaptiveGroups(limit: 100, filter: { date: $utcDate }) {
				count
				dimensions {
					modelId
				}
				sum {
					totalNeurons
					totalInputTokens
					totalOutputTokens
				}
			}
		}
	}
}`;

export interface CloudflareNeuronSnapshot {
	utcDate: string;
	totalNeurons: number;
	totalInputTokens: number;
	totalOutputTokens: number;
	requestCount: number;
	syncedAt: string;
}

interface GraphQlGroup {
	count?: number | null;
	sum?: {
		totalNeurons?: number | null;
		totalInputTokens?: number | null;
		totalOutputTokens?: number | null;
	} | null;
}

interface GraphQlResponsePayload {
	data?: {
		viewer?: {
			accounts?: Array<{
				aiInferenceAdaptiveGroups?: GraphQlGroup[] | null;
			}> | null;
		} | null;
	} | null;
	errors?: Array<{ message?: string }> | null;
}

export async function fetchActualCloudflareNeurons(
	accountId: string,
	apiToken: string,
	utcDate: string,
): Promise<CloudflareNeuronSnapshot> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), ANALYTICS_TIMEOUT_MS);

	try {
		const res = await fetch(CLOUDFLARE_GRAPHQL_URL, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				query: ACTUAL_NEURONS_QUERY,
				variables: { accountTag: accountId, utcDate },
			}),
			signal: controller.signal,
		});

		if (!res.ok) {
			const errText = await res.text().catch(() => "");
			throw new Error(
				`Cloudflare GraphQL API returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ""}`,
			);
		}

		const json = (await res.json()) as GraphQlResponsePayload;
		if (Array.isArray(json.errors) && json.errors.length > 0) {
			throw new Error(json.errors.map((e) => e.message || "GraphQL error").join("; "));
		}

		const accounts = json.data?.viewer?.accounts;
		if (!Array.isArray(accounts) || accounts.length === 0) {
			throw new Error("Cloudflare analytics returned no account. Check Account Analytics: Read.");
		}

		const groups = accounts[0]?.aiInferenceAdaptiveGroups ?? [];
		let totalNeurons = 0;
		let totalInputTokens = 0;
		let totalOutputTokens = 0;
		let requestCount = 0;

		for (const g of groups) {
			totalNeurons += Number(g.sum?.totalNeurons ?? 0);
			totalInputTokens += Number(g.sum?.totalInputTokens ?? 0);
			totalOutputTokens += Number(g.sum?.totalOutputTokens ?? 0);
			requestCount += Number(g.count ?? 0);
		}

		return {
			utcDate,
			totalNeurons: Number(totalNeurons.toFixed(2)),
			totalInputTokens,
			totalOutputTokens,
			requestCount,
			syncedAt: new Date().toISOString(),
		};
	} finally {
		clearTimeout(timer);
	}
}

export interface CloudflareAnalyticsConfig {
	accountId: string;
	apiToken: string;
	source: "env" | "settings";
}

export async function resolveCloudflareAnalyticsConfig(
	env: Env,
	settings: AppSettingsRow,
): Promise<CloudflareAnalyticsConfig | null> {
	const accountId = settings.cf_account_id?.trim() || env.CLOUDFLARE_ACCOUNT_ID?.trim() || "";
	if (!accountId) return null;

	const envToken = env.CLOUDFLARE_API_TOKEN?.trim();
	if (envToken) {
		return { accountId, apiToken: envToken, source: "env" };
	}

	if (!settings.encrypted_cf_api_token) return null;
	try {
		const decrypted = await decryptSecretValue(settings.encrypted_cf_api_token, env.SESSION_SECRET);
		const trimmed = decrypted.trim();
		return trimmed ? { accountId, apiToken: trimmed, source: "settings" } : null;
	} catch (err) {
		logWarn("Failed to decrypt stored Cloudflare Analytics token", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

export async function reconcileActualNeurons(
	env: Env,
	settings: AppSettingsRow,
	utcDate: string,
	options: { force?: boolean } = {},
): Promise<{ usage: DailyUsageRow; refreshed: boolean; error?: string }> {
	const current = await getDailyUsage(env.DB, utcDate);
	const config = await resolveCloudflareAnalyticsConfig(env, settings);
	if (!config) {
		return { usage: current, refreshed: false };
	}

	if (!options.force && current.actual_synced_at) {
		const syncedMs = Date.parse(current.actual_synced_at);
		if (Number.isFinite(syncedMs) && Date.now() - syncedMs < STALE_ACTUAL_MS) {
			return { usage: current, refreshed: false };
		}
	}

	try {
		const snapshot = await fetchActualCloudflareNeurons(config.accountId, config.apiToken, utcDate);
		await upsertActualNeuronUsage(env.DB, utcDate, snapshot.totalNeurons, snapshot.syncedAt);
		return { usage: await getDailyUsage(env.DB, utcDate), refreshed: true };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		logWarn("Could not refresh actual Cloudflare Neurons via GraphQL", { utcDate, error: message });
		return { usage: current, refreshed: false, error: message };
	}
}
