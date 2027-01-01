import { reconcileActualNeurons } from "../ai/cloudflareAnalytics.ts";
import {
	isQuotaOrRateLimitError,
	runDecisionGate,
	runSmartExtraction,
} from "../ai/decisionPipeline.ts";
import { resolveJobsAiRuntime } from "../ai/providers.ts";
import {
	batchEnqueueScrapeCandidates,
	batchMarkCandidateStages,
	batchUpsertSeenPostings,
	countPendingCandidates,
	createScrapeRun,
	expireMissingJobsForSource,
	getDailyUsage,
	getExistingFingerprints,
	getOrCreateSettings,
	getSeenHashesForSource,
	getSourceById,
	listPendingCandidates,
	listSources,
	markCandidateStage,
	recordAiUsage,
	releaseRunLock,
	touchSeenPostings,
	tryAcquireRunLock,
	updateScrapeRun,
	updateSourceCrawlState,
	upsertJob,
	upsertSeenPosting,
	type EnqueueCandidateInput,
	type UpsertSeenPostingInput,
} from "../db/repository.ts";
import { ensureSchema } from "../db/schema.ts";
import { syncAppliedFromEmailAi } from "./emailAiSync.ts";
import { fetchJobDetail, fetchSourceListings } from "../scrapers/adapters.ts";
import { buildDedupFingerprint, computeSha256Hex } from "../scrapers/textUtils.ts";
import {
	isIneligibleLocationForIndia,
	prefilterAndCompressJob,
	prefilterByTitleOnly,
} from "../pipeline/prefilter.ts";
import type { RawScrapedJob, RunStatus, SourceRow } from "../types.ts";
import { logError, logInfo, logWarn } from "../utils/logger.ts";

export interface SourceCrawlStepStats {
	sourceId: string;
	rawFetched: number;
	unchangedSkipped: number;
	prefilterDropped: number;
	queuedForDetail: number;
	queuedForAi: number;
	browserMsUsed: number;
	ok: boolean;
	error: string | null;
}

export interface DetailBatchStepStats {
	fetched: number;
	prefilterDropped: number;
	queuedForAi: number;
	failed: number;
	hasMore: boolean;
}

export interface AiBatchStepStats {
	processed: number;
	accepted: number;
	jobsUpserted: number;
	neuronsUsed: number;
	budgetPaused: boolean;
	hasMore: boolean;
}

function utcToday(): string {
	return new Date().toISOString().slice(0, 10);
}

export function isSourceDue(source: SourceRow, forceAll: boolean): boolean {
	if (forceAll || !source.last_crawled_at) return true;
	const lastMs = Date.parse(source.last_crawled_at);
	if (!Number.isFinite(lastMs)) return true;
	return Date.now() - lastMs >= source.crawl_interval_minutes * 60_000;
}

/**
 * Step helper: crawls one source, checks content hashes + cross-source dedup,
 * applies Stage 1 pre-filters, and queues unseen candidates in D1.
 */
export async function crawlAndStageSource(
	env: Env,
	source: SourceRow,
): Promise<SourceCrawlStepStats> {
	const utcDate = utcToday();
	const crawlStartIso = new Date().toISOString();
	const [dailyUsage, settings] = await Promise.all([
		getDailyUsage(env.DB, utcDate),
		getOrCreateSettings(env.DB),
	]);
	const profile = {
		maxExpYears: settings.max_exp_years ?? 3,
		strictIndiaEligibility: settings.strict_india_eligibility !== 0,
	};
	const browserCap = Number.parseInt(env.DAILY_BROWSER_MS_SOFT_LIMIT || "480000", 10) || 480_000;

	let rawFetched = 0;
	let unchangedSkipped = 0;
	let prefilterDropped = 0;
	let queuedForDetail = 0;
	let queuedForAi = 0;
	let browserMsUsed = 0;

	try {
		const fetched = await fetchSourceListings(source, env, {
			utcDate,
			currentBrowserMs: dailyUsage.browser_ms_used,
			dailyBrowserMsSoftLimit: browserCap,
		});
		browserMsUsed = fetched.browserMsUsed;
		rawFetched = fetched.jobs.length;

		const seenMap = await getSeenHashesForSource(env.DB, source.id);
		const touchIds: string[] = [];
		const unseenCandidates: Array<{
			job: RawScrapedJob;
			contentHash: string;
			fingerprint: string;
		}> = [];

		for (const job of fetched.jobs) {
			const fingerprint = buildDedupFingerprint(job.company, job.title, job.location);
			const contentHash = await computeSha256Hex(
				`${job.title}|${job.location}|${job.salaryRaw ?? ""}|${job.descriptionText.slice(0, 1500)}`,
			);
			const prev = seenMap.get(job.externalId);
			if (prev && prev.content_hash === contentHash && prev.disposition !== "ai_error") {
				unchangedSkipped++;
				touchIds.push(job.externalId);
				continue;
			}
			unseenCandidates.push({ job, contentHash, fingerprint });
		}

		if (touchIds.length > 0) {
			await touchSeenPostings(env.DB, source.id, touchIds, crawlStartIso);
		}

		const existingFingerprints = await getExistingFingerprints(
			env.DB,
			unseenCandidates.map((c) => c.fingerprint),
		);

		const seenBatch: UpsertSeenPostingInput[] = [];
		const candidateBatch: EnqueueCandidateInput[] = [];

		for (const entry of unseenCandidates) {
			const { job, contentHash, fingerprint } = entry;

			if (existingFingerprints.has(fingerprint)) {
				seenBatch.push({
					source_id: source.id,
					external_id: job.externalId,
					content_hash: contentHash,
					dedup_fingerprint: fingerprint,
					title: job.title,
					company: job.company,
					disposition: "duplicate",
					exp_min_years: null,
					exp_max_years: null,
					decision_reason: "Duplicate of existing active job across sources",
					neurons_estimated: 0,
				});
				unchangedSkipped++;
				continue;
			}

			if (job.needsDetailFetch && job.detailUrl) {
				const titleCheck = prefilterByTitleOnly(job, profile);
				if (!titleCheck.pass) {
					prefilterDropped++;
					seenBatch.push({
						source_id: source.id,
						external_id: job.externalId,
						content_hash: contentHash,
						dedup_fingerprint: fingerprint,
						title: job.title,
						company: job.company,
						disposition: titleCheck.disposition ?? "prefilter_role_rejected",
						exp_min_years: null,
						exp_max_years: null,
						decision_reason: titleCheck.reason ?? "Excluded by title prefilter",
						neurons_estimated: 0,
					});
					continue;
				}

				queuedForDetail++;
				candidateBatch.push({
					id: `cand_${source.id}_${await computeSha256Hex(job.externalId)}`.slice(0, 48),
					source_id: source.id,
					external_id: job.externalId,
					content_hash: contentHash,
					dedup_fingerprint: fingerprint,
					company: job.company,
					raw_title: job.title,
					raw_location: job.location,
					job_url: job.jobUrl,
					apply_url: job.applyUrl,
					published_at: job.publishedAt,
					salary_raw: job.salaryRaw,
					compressed_text: job.detailUrl,
					regex_exp_hint: job.department ?? null,
					stage: "pending_fetch_detail",
				});
				continue;
			}

			const prefilter = prefilterAndCompressJob(job, profile);
			if (!prefilter.pass) {
				prefilterDropped++;
				seenBatch.push({
					source_id: source.id,
					external_id: job.externalId,
					content_hash: contentHash,
					dedup_fingerprint: fingerprint,
					title: job.title,
					company: job.company,
					disposition: prefilter.disposition,
					exp_min_years: prefilter.expMinYears,
					exp_max_years: prefilter.expMaxYears,
					decision_reason: prefilter.reason,
					neurons_estimated: 0,
				});
				continue;
			}

			queuedForAi++;
			candidateBatch.push({
				id: `cand_${source.id}_${await computeSha256Hex(job.externalId)}`.slice(0, 48),
				source_id: source.id,
				external_id: job.externalId,
				content_hash: contentHash,
				dedup_fingerprint: fingerprint,
				company: job.company,
				raw_title: job.title,
				raw_location: job.location,
				job_url: job.jobUrl,
				apply_url: job.applyUrl,
				published_at: job.publishedAt,
				salary_raw: job.salaryRaw,
				compressed_text: prefilter.compressedText,
				regex_exp_hint: prefilter.regexExpHint,
				stage: "pending_decision",
			});
		}

		await batchUpsertSeenPostings(env.DB, seenBatch);
		await batchEnqueueScrapeCandidates(env.DB, candidateBatch);

		if (fetched.isFullSnapshot && rawFetched > 0) {
			await expireMissingJobsForSource(env.DB, source.id, crawlStartIso);
		}

		await updateSourceCrawlState(env.DB, source.id, "ok", rawFetched, null);

		return {
			sourceId: source.id,
			rawFetched,
			unchangedSkipped,
			prefilterDropped,
			queuedForDetail,
			queuedForAi,
			browserMsUsed,
			ok: true,
			error: null,
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		logWarn("Source crawl failed", { sourceId: source.id, error: message });
		await updateSourceCrawlState(env.DB, source.id, "error", 0, message.slice(0, 300));
		return {
			sourceId: source.id,
			rawFetched,
			unchangedSkipped,
			prefilterDropped,
			queuedForDetail,
			queuedForAi,
			browserMsUsed,
			ok: false,
			error: message,
		};
	}
}

/**
 * Step helper: fetches detail pages (e.g., Greenhouse individual endpoints) in bounded
 * subrequest batches (<= 15 per step), compresses JDs, and applies Stage 1 experience filter.
 */
export async function processDetailFetchBatch(
	env: Env,
	batchSize = 15,
): Promise<DetailBatchStepStats> {
	const batch = await listPendingCandidates(env.DB, batchSize, "pending_fetch_detail");
	if (batch.length === 0) {
		return { fetched: 0, prefilterDropped: 0, queuedForAi: 0, failed: 0, hasMore: false };
	}

	const settings = await getOrCreateSettings(env.DB);
	const profile = {
		maxExpYears: settings.max_exp_years ?? 3,
		strictIndiaEligibility: settings.strict_india_eligibility !== 0,
	};

	let fetchedCount = 0;
	let prefilterDropped = 0;
	let queuedForAi = 0;
	let failed = 0;
	const sourceCache = new Map<string, SourceRow | null>();
	const seenBatch: UpsertSeenPostingInput[] = [];
	const decisionBatch: EnqueueCandidateInput[] = [];
	const doneIds: string[] = [];
	const failedIds: string[] = [];

	for (const cand of batch) {
		let source = sourceCache.get(cand.source_id);
		if (source === undefined) {
			source = await getSourceById(env.DB, cand.source_id);
			sourceCache.set(cand.source_id, source);
		}
		if (!source) {
			failedIds.push(cand.id);
			failed++;
			continue;
		}

		try {
			const detail = await fetchJobDetail(source, cand.compressed_text);
			fetchedCount++;
			const fullJob: RawScrapedJob = {
				externalId: cand.external_id,
				company: cand.company,
				title: cand.raw_title,
				location: detail.location || cand.raw_location,
				department: cand.regex_exp_hint,
				jobUrl: cand.job_url,
				applyUrl: cand.apply_url,
				publishedAt: cand.published_at,
				salaryRaw: detail.salaryRaw || cand.salary_raw,
				descriptionText: detail.descriptionText,
			};

			const prefilter = prefilterAndCompressJob(fullJob, profile);
			if (!prefilter.pass) {
				prefilterDropped++;
				seenBatch.push({
					source_id: cand.source_id,
					external_id: cand.external_id,
					content_hash: cand.content_hash,
					dedup_fingerprint: cand.dedup_fingerprint,
					title: cand.raw_title,
					company: cand.company,
					disposition: prefilter.disposition,
					exp_min_years: prefilter.expMinYears,
					exp_max_years: prefilter.expMaxYears,
					decision_reason: prefilter.reason,
					neurons_estimated: 0,
				});
				doneIds.push(cand.id);
				continue;
			}

			queuedForAi++;
			decisionBatch.push({
				id: cand.id,
				source_id: cand.source_id,
				external_id: cand.external_id,
				content_hash: cand.content_hash,
				dedup_fingerprint: cand.dedup_fingerprint,
				company: fullJob.company,
				raw_title: fullJob.title,
				raw_location: fullJob.location,
				job_url: fullJob.jobUrl,
				apply_url: fullJob.applyUrl,
				published_at: fullJob.publishedAt,
				salary_raw: fullJob.salaryRaw,
				compressed_text: prefilter.compressedText,
				regex_exp_hint: prefilter.regexExpHint,
				stage: "pending_decision",
			});
		} catch (err) {
			logWarn("Detail fetch failed for candidate", {
				candidateId: cand.id,
				error: err instanceof Error ? err.message : String(err),
			});
			failedIds.push(cand.id);
			failed++;
		}
	}

	await batchUpsertSeenPostings(env.DB, seenBatch);
	await batchEnqueueScrapeCandidates(env.DB, decisionBatch);
	await batchMarkCandidateStages(env.DB, [
		...doneIds.map((id) => ({ id, stage: "done" as const })),
		...failedIds.map((id) => ({ id, stage: "failed" as const, incrementAttempts: true })),
	]);

	const remaining = await listPendingCandidates(env.DB, 1, "pending_fetch_detail");
	return {
		fetched: fetchedCount,
		prefilterDropped,
		queuedForAi,
		failed,
		hasMore: remaining.length > 0,
	};
}

/**
 * Step helper: runs Stage 2 Decision Model (@cf/ibm-granite/granite-4.0-h-micro) on
 * up to `batchSize` queued candidates, then runs Stage 3 Smart Extractor ONLY on
 * accepted/stretch/uncertain items.
 */
export async function processAiDecisionBatch(
	env: Env,
	batchSize?: number,
): Promise<AiBatchStepStats> {
	const limit = batchSize ?? (Number.parseInt(env.MAX_CANDIDATES_PER_BATCH || "10", 10) || 10);
	const softLimit = Number.parseInt(env.DAILY_NEURON_SOFT_LIMIT || "5500", 10) || 5500;

	const utcDate = utcToday();
	const [usage, settings] = await Promise.all([
		getDailyUsage(env.DB, utcDate),
		getOrCreateSettings(env.DB),
	]);
	const aiRuntime = await resolveJobsAiRuntime(env, settings);
	const profile = {
		maxExpYears: settings.max_exp_years ?? 3,
		strictIndiaEligibility: settings.strict_india_eligibility !== 0,
	};
	const effectiveStartNeurons = Math.max(usage.estimated_neurons, usage.actual_neurons ?? 0);
	if (aiRuntime.usesWorkersAi && effectiveStartNeurons >= softLimit) {
		return {
			processed: 0,
			accepted: 0,
			jobsUpserted: 0,
			neuronsUsed: 0,
			budgetPaused: true,
			hasMore: (await countPendingCandidates(env.DB)) > 0,
		};
	}

	const candidates = await listPendingCandidates(env.DB, limit, "pending_decision");
	if (candidates.length === 0) {
		return {
			processed: 0,
			accepted: 0,
			jobsUpserted: 0,
			neuronsUsed: 0,
			budgetPaused: false,
			hasMore: false,
		};
	}
	if (!aiRuntime.configured) {
		throw new Error(aiRuntime.configError || "Selected AI provider is not configured.");
	}

	const sourceMap = new Map<string, SourceRow | null>();
	let processed = 0;
	let accepted = 0;
	let jobsUpserted = 0;
	let neuronsUsed = 0;
	let budgetPaused = false;
	let runningTotalNeurons = effectiveStartNeurons;

	for (const cand of candidates) {
		if (aiRuntime.usesWorkersAi && runningTotalNeurons >= softLimit) {
			budgetPaused = true;
			break;
		}

		let source = sourceMap.get(cand.source_id);
		if (source === undefined) {
			source = await getSourceById(env.DB, cand.source_id);
			sourceMap.set(cand.source_id, source);
		}
		const sourceName = source?.name ?? cand.company;

		if (
			profile.strictIndiaEligibility &&
			isIneligibleLocationForIndia(cand.raw_location, cand.compressed_text)
		) {
			processed++;
			await upsertSeenPosting(env.DB, {
				source_id: cand.source_id,
				external_id: cand.external_id,
				content_hash: cand.content_hash,
				dedup_fingerprint: cand.dedup_fingerprint,
				title: cand.raw_title,
				company: cand.company,
				disposition: "prefilter_role_rejected",
				exp_min_years: null,
				exp_max_years: null,
				decision_reason: `Location or restricted remote excludes India (${cand.raw_location || "JD location"})`,
				neurons_estimated: 0,
			});
			await markCandidateStage(env.DB, cand.id, "done");
			continue;
		}

		try {
			const decisionRes = await runDecisionGate(
				aiRuntime.registry,
				cand,
				aiRuntime.decisionModel,
				aiRuntime.fallbackModel,
				profile,
			);
			processed++;
			neuronsUsed += decisionRes.estimatedNeurons;
			runningTotalNeurons += decisionRes.estimatedNeurons;

			await recordAiUsage(env.DB, utcDate, {
				decisionCalls: 1,
				extractCalls: 0,
				promptTokens: decisionRes.promptTokens,
				completionTokens: decisionRes.completionTokens,
				estimatedNeurons: decisionRes.estimatedNeurons,
			});

			const d = decisionRes.decision;
			const decisiveReject =
				(!d.is_target_role && d.confidence >= 0.62) ||
				(d.verdict === "reject" && d.confidence >= 0.65);

			if (decisiveReject) {
				await upsertSeenPosting(env.DB, {
					source_id: cand.source_id,
					external_id: cand.external_id,
					content_hash: cand.content_hash,
					dedup_fingerprint: cand.dedup_fingerprint,
					title: cand.raw_title,
					company: cand.company,
					disposition: "decision_rejected",
					exp_min_years: d.exp_min_years,
					exp_max_years: d.exp_max_years,
					decision_reason: d.reason || d.exp_evidence || "Rejected by Decision Model",
					neurons_estimated: decisionRes.estimatedNeurons,
				});
				await markCandidateStage(env.DB, cand.id, "done");
				continue;
			}

			// Stage 3 Smart Extraction runs ONLY on accepted / stretch / uncertain candidates.
			const extractRes = await runSmartExtraction(aiRuntime.registry, cand, d, {
				extractModel: aiRuntime.extractModel,
				fallbackModel: aiRuntime.fallbackModel,
				maxExpYears: profile.maxExpYears,
				strictIndiaEligibility: profile.strictIndiaEligibility,
			});
			neuronsUsed += extractRes.estimatedNeurons;
			runningTotalNeurons += extractRes.estimatedNeurons;

			await recordAiUsage(env.DB, utcDate, {
				decisionCalls: 0,
				extractCalls: 1,
				promptTokens: extractRes.promptTokens,
				completionTokens: extractRes.completionTokens,
				estimatedNeurons: extractRes.estimatedNeurons,
			});

			const ex = extractRes.extraction;
			const totalCandNeurons = Number(
				(decisionRes.estimatedNeurons + extractRes.estimatedNeurons).toFixed(2),
			);

			if (!ex.final_keep) {
				await upsertSeenPosting(env.DB, {
					source_id: cand.source_id,
					external_id: cand.external_id,
					content_hash: cand.content_hash,
					dedup_fingerprint: cand.dedup_fingerprint,
					title: cand.raw_title,
					company: cand.company,
					disposition: "extractor_vetoed",
					exp_min_years: ex.exp_min_years,
					exp_max_years: ex.exp_max_years,
					decision_reason: ex.rejection_reason || "Vetoed by extraction guard",
					neurons_estimated: totalCandNeurons,
				});
				await markCandidateStage(env.DB, cand.id, "done");
				continue;
			}

			accepted++;
			jobsUpserted++;

			const jobId = `job_${await computeSha256Hex(cand.dedup_fingerprint)}`.slice(0, 32);
			await upsertJob(env.DB, {
				id: jobId,
				source_id: cand.source_id,
				external_id: cand.external_id,
				dedup_fingerprint: cand.dedup_fingerprint,
				company: cand.company,
				title: ex.clean_role,
				role_category: ex.role_category,
				experience_label: ex.experience_label,
				exp_min_years: ex.exp_min_years,
				exp_max_years: ex.exp_max_years,
				exp_clarity: ex.exp_clarity,
				is_stretch: ex.is_stretch,
				location: ex.location_clean,
				region_tag: ex.region_tag,
				is_india_or_remote: ex.is_india_or_remote,
				work_mode: ex.work_mode,
				tech_stack: ex.tech_stack,
				salary_text: ex.salary_text || cand.salary_raw,
				ai_summary: ex.ai_summary,
				evidence_quote: ex.evidence_quote,
				job_url: cand.job_url,
				apply_url: cand.apply_url,
				source_name: sourceName,
				confidence: ex.confidence,
				decision_model: decisionRes.modelUsed,
				extract_model: extractRes.modelUsed,
				posted_at: cand.published_at,
			});

			await upsertSeenPosting(env.DB, {
				source_id: cand.source_id,
				external_id: cand.external_id,
				content_hash: cand.content_hash,
				dedup_fingerprint: cand.dedup_fingerprint,
				title: ex.clean_role,
				company: cand.company,
				disposition: ex.is_stretch ? "stretch" : "accepted",
				exp_min_years: ex.exp_min_years,
				exp_max_years: ex.exp_max_years,
				decision_reason: ex.evidence_quote || ex.experience_label,
				neurons_estimated: totalCandNeurons,
			});

			await markCandidateStage(env.DB, cand.id, "done");
		} catch (err) {
			if (isQuotaOrRateLimitError(err)) {
				budgetPaused = true;
				break;
			}
			logError("AI decision/extraction error on candidate", err, { candidateId: cand.id });
			await upsertSeenPosting(env.DB, {
				source_id: cand.source_id,
				external_id: cand.external_id,
				content_hash: cand.content_hash,
				dedup_fingerprint: cand.dedup_fingerprint,
				title: cand.raw_title,
				company: cand.company,
				disposition: "ai_error",
				exp_min_years: null,
				exp_max_years: null,
				decision_reason: err instanceof Error ? err.message.slice(0, 180) : "AI error",
				neurons_estimated: 0,
			});
			await markCandidateStage(env.DB, cand.id, "failed", true);
		}
	}

	const remainingPending = await countPendingCandidates(env.DB);
	return {
		processed,
		accepted,
		jobsUpserted,
		neuronsUsed: Number(neuronsUsed.toFixed(2)),
		budgetPaused,
		hasMore: remainingPending > 0,
	};
}

export async function finalizeScrapeRun(
	env: Env,
	runId: string,
	totals: {
		status: RunStatus;
		sourcesCrawled: number;
		rawFetched: number;
		unchangedSkipped: number;
		prefilterDropped: number;
		aiDecided: number;
		aiAccepted: number;
		jobsUpserted: number;
		neuronsEstimated: number;
		browserMsUsed: number;
		errorSummary: string | null;
	},
): Promise<void> {
	const now = new Date().toISOString();
	await updateScrapeRun(env.DB, runId, {
		status: totals.status,
		sources_crawled: totals.sourcesCrawled,
		raw_fetched: totals.rawFetched,
		unchanged_skipped: totals.unchangedSkipped,
		prefilter_dropped: totals.prefilterDropped,
		ai_decided: totals.aiDecided,
		ai_accepted: totals.aiAccepted,
		jobs_upserted: totals.jobsUpserted,
		neurons_estimated: Number(totals.neuronsEstimated.toFixed(2)),
		browser_ms_used: totals.browserMsUsed,
		error_summary: totals.errorSummary,
		finished_at: now,
	});
	await releaseRunLock(env.DB, totals.status, totals.errorSummary);

	const settings = await getOrCreateSettings(env.DB);
	const aiRuntime = await resolveJobsAiRuntime(env, settings);
	await Promise.all([
		aiRuntime.usesWorkersAi
			? reconcileActualNeurons(env, settings, utcToday(), { force: true }).catch(() => undefined)
			: Promise.resolve(undefined),
		syncAppliedFromEmailAi(env.DB, env.EMAILAI_DB).catch(() => undefined),
	]);
}

/**
 * Direct sequential runner used in Vitest integration tests or as fallback when
 * Workflows runtime is unavailable.
 */
export async function runScrapeDirect(
	env: Env,
	options: { trigger: "manual" | "cron" | "test"; forceAll?: boolean; sourceIds?: string[] },
): Promise<{
	runId: string;
	status: RunStatus;
	sourcesCrawled: number;
	rawFetched: number;
	prefilterDropped: number;
	aiDecided: number;
	jobsUpserted: number;
	neuronsEstimated: number;
}> {
	await ensureSchema(env.DB);
	const runId = `run_${crypto.randomUUID().slice(0, 12)}`;
	const lockOk = await tryAcquireRunLock(env.DB, runId);
	if (!lockOk) {
		throw new Error("Another scrape run is already active");
	}

	await createScrapeRun(env.DB, { id: runId, trigger_type: options.trigger, workflow_id: null });

	let sourcesCrawled = 0;
	let rawFetched = 0;
	let unchangedSkipped = 0;
	let prefilterDropped = 0;
	let aiDecided = 0;
	let aiAccepted = 0;
	let jobsUpserted = 0;
	let neuronsEstimated = 0;
	let browserMsUsed = 0;
	let budgetPaused = false;
	const errors: string[] = [];

	try {
		const allSources = await listSources(env.DB, true);
		const dueSources = options.sourceIds?.length
			? allSources.filter((s) => options.sourceIds?.includes(s.id))
			: allSources.filter((s) => isSourceDue(s, Boolean(options.forceAll)));

		for (const source of dueSources) {
			const res = await crawlAndStageSource(env, source);
			sourcesCrawled++;
			rawFetched += res.rawFetched;
			unchangedSkipped += res.unchangedSkipped;
			prefilterDropped += res.prefilterDropped;
			browserMsUsed += res.browserMsUsed;
			if (!res.ok && res.error) errors.push(`${source.name}: ${res.error}`);
		}

		for (let i = 0; i < 20; i++) {
			const det = await processDetailFetchBatch(env, 15);
			prefilterDropped += det.prefilterDropped;
			if (!det.hasMore) break;
		}

		for (let i = 0; i < 25; i++) {
			const aiRes = await processAiDecisionBatch(env);
			aiDecided += aiRes.processed;
			aiAccepted += aiRes.accepted;
			jobsUpserted += aiRes.jobsUpserted;
			neuronsEstimated += aiRes.neuronsUsed;
			if (aiRes.budgetPaused) {
				budgetPaused = true;
				break;
			}
			if (!aiRes.hasMore || aiRes.processed === 0) break;
		}

		const finalStatus: RunStatus = budgetPaused
			? "partial_budget"
			: errors.length > 0 && sourcesCrawled === errors.length
				? "error"
				: "ok";

		await finalizeScrapeRun(env, runId, {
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

		return {
			runId,
			status: finalStatus,
			sourcesCrawled,
			rawFetched,
			prefilterDropped,
			aiDecided,
			jobsUpserted,
			neuronsEstimated,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		await finalizeScrapeRun(env, runId, {
			status: "error",
			sourcesCrawled,
			rawFetched,
			unchangedSkipped,
			prefilterDropped,
			aiDecided,
			aiAccepted,
			jobsUpserted,
			neuronsEstimated,
			browserMsUsed,
			errorSummary: msg,
		});
		throw err;
	}
}

export async function triggerScrapeRun(
	env: Env,
	options: {
		trigger: "manual" | "cron";
		forceAll?: boolean;
		sourceId?: string;
		continuationDepth?: number;
	},
): Promise<{ started: boolean; workflowId?: string; runId?: string; reason?: string }> {
	await ensureSchema(env.DB);
	const workflowId = `wf-${crypto.randomUUID().slice(0, 12)}`;
	const runId = `run_${crypto.randomUUID().slice(0, 12)}`;

	const lockAcquired = await tryAcquireRunLock(env.DB, workflowId);
	if (!lockAcquired) {
		return { started: false, reason: "Another scrape workflow is already running." };
	}

	await createScrapeRun(env.DB, {
		id: runId,
		trigger_type: options.trigger,
		workflow_id: workflowId,
	});

	try {
		await env.SCRAPE_WORKFLOW.create({
			id: workflowId,
			params: {
				runId,
				trigger: options.trigger,
				forceAll: Boolean(options.forceAll),
				sourceId: options.sourceId ?? null,
				continuationDepth: options.continuationDepth ?? 0,
			},
		});
		logInfo("Triggered ScrapeWorkflow", {
			workflowId,
			runId,
			trigger: options.trigger,
			continuationDepth: options.continuationDepth ?? 0,
		});
		return { started: true, workflowId, runId };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		await updateScrapeRun(env.DB, runId, {
			status: "error",
			error_summary: msg,
			finished_at: new Date().toISOString(),
		});
		await releaseRunLock(env.DB, "error", msg);
		throw err;
	}
}
