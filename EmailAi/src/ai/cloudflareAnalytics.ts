import { decryptSecretValue } from "../auth/crypto.ts";
import { getDailyNeuronUsage, upsertActualNeuronUsage } from "../db/repository.ts";
import type { AppSettingsRow, DailyNeuronUsageRow } from "../types.ts";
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

export interface CloudflareModelUsage {
	modelId: string;
	neurons: number;
	requests: number;
}

export interface CloudflareNeuronSnapshot {
	utcDate: string;
	totalNeurons: number;
	totalInputTokens: number;
	totalOutputTokens: number;
	requestCount: number;
	models: CloudflareModelUsage[];
	syncedAt: string;
}

interface GraphQlGroup {
	count?: number | null;
	dimensions?: {
		modelId?: string | null;
	} | null;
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
				variables: {
					accountTag: accountId,
					utcDate,
				},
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
			const msg = json.errors
				.map((item) => item.message || "GraphQL error")
				.filter((m) => m.length > 0)
				.join("; ");
			throw new Error(msg || "Cloudflare GraphQL analytics error");
		}

		const accounts = json.data?.viewer?.accounts;
		if (!Array.isArray(accounts) || accounts.length === 0) {
			throw new Error(
				"Cloudflare analytics returned no accessible account. Ensure token has Account Analytics: Read.",
			);
		}

		const groups = accounts[0]?.aiInferenceAdaptiveGroups ?? [];
		let totalNeurons = 0;
		let totalInputTokens = 0;
		let totalOutputTokens = 0;
		let requestCount = 0;
		const models: CloudflareModelUsage[] = [];

		for (const group of groups) {
			const neurons = Number(group.sum?.totalNeurons ?? 0);
			const inputTokens = Number(group.sum?.totalInputTokens ?? 0);
			const outputTokens = Number(group.sum?.totalOutputTokens ?? 0);
			const requests = Number(group.count ?? 0);
			totalNeurons += neurons;
			totalInputTokens += inputTokens;
			totalOutputTokens += outputTokens;
			requestCount += requests;

			const modelId = group.dimensions?.modelId;
			if (modelId) {
				models.push({
					modelId,
					neurons: Number(neurons.toFixed(2)),
					requests,
				});
			}
		}

		return {
			utcDate,
			totalNeurons: Number(totalNeurons.toFixed(2)),
			totalInputTokens,
			totalOutputTokens,
			requestCount,
			models,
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
	if (!accountId) {
		return null;
	}

	const envToken = env.CLOUDFLARE_API_TOKEN?.trim();
	if (envToken) {
		return { accountId, apiToken: envToken, source: "env" };
	}

	if (!settings.encrypted_cf_api_token) {
		return null;
	}

	try {
		const decrypted = await decryptSecretValue(settings.encrypted_cf_api_token, env.SESSION_SECRET);
		const trimmed = decrypted.trim();
		if (!trimmed) {
			return null;
		}
		return { accountId, apiToken: trimmed, source: "settings" };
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
): Promise<{
	usage: DailyNeuronUsageRow;
	refreshed: boolean;
	error?: string;
}> {
	const current = await getDailyNeuronUsage(env.DB, utcDate);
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
		const updated = await getDailyNeuronUsage(env.DB, utcDate);
		return { usage: updated, refreshed: true };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		logWarn("Could not refresh actual Cloudflare Neurons via GraphQL", {
			utcDate,
			error: message,
		});
		return { usage: current, refreshed: false, error: message };
	}
}
