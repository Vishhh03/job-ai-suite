import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { countPendingCandidates, listSources } from "./db/repository.ts";
import { ensureSchema } from "./db/schema.ts";
import {
	crawlAndStageSource,
	finalizeScrapeRun,
	isSourceDue,
	processAiDecisionBatch,
	processDetailFetchBatch,
	triggerScrapeRun,
} from "./sync/orchestrator.ts";
import type { RunStatus } from "./types.ts";

export interface ScrapeWorkflowParams {
	runId?: string;
	trigger?: "manual" | "cron";
	forceAll?: boolean;
	sourceId?: string | null;
	continuationDepth?: number;
}

const MAX_SOURCES_PER_INSTANCE = 4;
const MAX_DETAIL_FETCHES_PER_INSTANCE = 12;
const MAX_AI_CANDIDATES_PER_INSTANCE = 6;
const MAX_CONTINUATION_DEPTH = 16;

export function normalizeWorkflowParams(
	raw: unknown,
	instanceId: string,
): {
	runId: string;
	trigger: "manual" | "cron";
	forceAll: boolean;
	sourceId: string | null;
	continuationDepth: number;
} {
	let parsed: Partial<ScrapeWorkflowParams> = {};
	if (typeof raw === "string" && raw.trim()) {
		try {
			parsed = JSON.parse(raw) as Partial<ScrapeWorkflowParams>;
		} catch {
			parsed = {};
		}
	} else if (raw && typeof raw === "object") {
		parsed = raw as Partial<ScrapeWorkflowParams>;
	}
	return {
		runId:
			typeof parsed.runId === "string" && parsed.runId
				? parsed.runId
				: `run_${instanceId.slice(0, 12)}`,
		trigger: parsed.trigger === "cron" ? "cron" : "manual",
		forceAll: Boolean(parsed.forceAll),
		sourceId: typeof parsed.sourceId === "string" && parsed.sourceId ? parsed.sourceId : null,
		continuationDepth:
			typeof parsed.continuationDepth === "number" && Number.isFinite(parsed.continuationDepth)
				? Math.max(0, Math.floor(parsed.continuationDepth))
				: 0,
	};
}

export class ScrapeWorkflow extends WorkflowEntrypoint<Env, ScrapeWorkflowParams> {
	override async run(
		event: Readonly<WorkflowEvent<ScrapeWorkflowParams>>,
		step: WorkflowStep,
	): Promise<{ status: RunStatus; jobsUpserted: number; neuronsEstimated: number }> {
		const { runId, trigger, forceAll, sourceId, continuationDepth } = normalizeWorkflowParams(
			event.payload,
			event.instanceId,
		);

		const plan = await step.do("load-due-sources", async () => {
			await ensureSchema(this.env.DB);
			await this.env.DB.prepare(
				`INSERT OR IGNORE INTO scrape_runs (id, trigger_type, workflow_id, status, started_at)
				 VALUES (?, ?, ?, 'running', ?)`,
			)
				.bind(runId, trigger, event.instanceId, new Date().toISOString())
				.run();

			const pendingBefore = await countPendingCandidates(this.env.DB);
			const enabled = await listSources(this.env.DB, true);
			// Prioritize least-recently-crawled sources first so every source gets fair coverage across continuations.
			const sorted = [...enabled].sort((a, b) => {
				if (!a.last_crawled_at && b.last_crawled_at) return -1;
				if (a.last_crawled_at && !b.last_crawled_at) return 1;
				const timeCmp = (a.last_crawled_at ?? "").localeCompare(b.last_crawled_at ?? "");
				return timeCmp !== 0 ? timeCmp : a.priority - b.priority;
			});

			const due = sourceId
				? sorted.filter((s) => s.id === sourceId)
				: sorted.filter((s) => isSourceDue(s, forceAll && continuationDepth === 0));

			const maxSources = pendingBefore >= 20 ? 1 : MAX_SOURCES_PER_INSTANCE;
			return {
				sourceIdsToCrawl: due.slice(0, maxSources).map((s) => s.id),
				hasMoreDueSources: due.length > maxSources,
			};
		});

		let sourcesCrawled = 0;
		let rawFetched = 0;
		let unchangedSkipped = 0;
		let prefilterDropped = 0;
		let jobsUpserted = 0;
		let aiDecided = 0;
		let aiAccepted = 0;
		let neuronsEstimated = 0;
		let browserMsUsed = 0;
		let budgetPaused = false;
		let hasMoreDetail = false;
		let hasMoreAi = false;
		const errors: string[] = [];

		// Keep total external fetches + AI calls strictly under Free Plan's 50-subrequest limit per Workflow instance.
		for (const id of plan.sourceIdsToCrawl) {
			const crawlStats = await step.do(
				`crawl-source-${id}`,
				{ retries: { limit: 1, delay: "5 seconds", backoff: "exponential" }, timeout: "1 minute" },
				async () => {
					const all = await listSources(this.env.DB, false);
					const src = all.find((s) => s.id === id);
					if (!src) {
						return {
							sourceId: id,
							rawFetched: 0,
							unchangedSkipped: 0,
							prefilterDropped: 0,
							queuedForDetail: 0,
							queuedForAi: 0,
							browserMsUsed: 0,
							ok: true,
							error: null,
						};
					}
					return crawlAndStageSource(this.env, src);
				},
			);

			sourcesCrawled++;
			rawFetched += crawlStats.rawFetched;
			unchangedSkipped += crawlStats.unchangedSkipped;
			prefilterDropped += crawlStats.prefilterDropped;
			browserMsUsed += crawlStats.browserMsUsed;
			if (!crawlStats.ok && crawlStats.error) {
				errors.push(`${id}: ${crawlStats.error}`);
			}
		}

		const detailStats = await step.do(
			"detail-batch-0",
			{ retries: { limit: 1, delay: "3 seconds" }, timeout: "1 minute" },
			async () => processDetailFetchBatch(this.env, MAX_DETAIL_FETCHES_PER_INSTANCE),
		);
		prefilterDropped += detailStats.prefilterDropped;
		hasMoreDetail = detailStats.hasMore;

		const aiStats = await step.do(
			"ai-decision-batch-0",
			{ retries: { limit: 1, delay: "4 seconds" }, timeout: "4 minutes" },
			async () => processAiDecisionBatch(this.env, MAX_AI_CANDIDATES_PER_INSTANCE),
		);
		aiDecided += aiStats.processed;
		aiAccepted += aiStats.accepted;
		jobsUpserted += aiStats.jobsUpserted;
		neuronsEstimated += aiStats.neuronsUsed;
		budgetPaused = aiStats.budgetPaused;
		hasMoreAi = aiStats.hasMore;

		const finalStatus: RunStatus = budgetPaused
			? "partial_budget"
			: errors.length > 0 && sourcesCrawled === errors.length
				? "error"
				: "ok";

		await step.do("finalize-and-continue", async () => {
			await finalizeScrapeRun(this.env, runId, {
				status: finalStatus,
				sourcesCrawled,
				rawFetched,
				unchangedSkipped,
				prefilterDropped,
				aiDecided,
				aiAccepted,
				jobsUpserted,
				neuronsEstimated,
				browserMsUsed,
				errorSummary: errors.length > 0 ? errors.slice(0, 4).join("; ") : null,
			});

			const hasMoreWork = !budgetPaused && (plan.hasMoreDueSources || hasMoreDetail || hasMoreAi);
			if (hasMoreWork && continuationDepth < MAX_CONTINUATION_DEPTH && !sourceId) {
				await triggerScrapeRun(this.env, {
					trigger,
					forceAll: false,
					continuationDepth: continuationDepth + 1,
				});
			}
			return { ok: true };
		});

		return {
			status: finalStatus,
			jobsUpserted,
			neuronsEstimated: Number(neuronsEstimated.toFixed(2)),
		};
	}
}
