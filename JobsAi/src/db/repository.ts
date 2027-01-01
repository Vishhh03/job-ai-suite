import type {
	AdapterType,
	AppSettingsRow,
	CandidateStage,
	DailyUsageRow,
	ExpClarity,
	JobRow,
	JobStatus,
	RegionTag,
	RoleCategory,
	RunStatus,
	ScrapeCandidateRow,
	ScrapeRunRow,
	SeenDisposition,
	SeenPostingRow,
	SourceRow,
	WorkMode,
} from "../types.ts";

export interface SettingsPatch {
	owner_email?: string | null;
	last_run_at?: string | null;
	last_run_status?: RunStatus;
	last_run_error?: string | null;
	active_workflow_id?: string | null;
	run_started_at?: string | null;
	cf_account_id?: string | null;
	encrypted_cf_api_token?: string | null;
	ai_provider?: string;
	ai_base_url?: string | null;
	encrypted_ai_api_key?: string | null;
	ai_decision_model?: string | null;
	ai_extract_model?: string | null;
	ai_fallback_model?: string | null;
	include_stretch_by_default?: number;
	default_region_filter?: string;
	max_exp_years?: number;
	strict_india_eligibility?: number;
}

const ALLOWED_SETTINGS_KEYS: ReadonlyArray<keyof SettingsPatch> = [
	"owner_email",
	"last_run_at",
	"last_run_status",
	"last_run_error",
	"active_workflow_id",
	"run_started_at",
	"cf_account_id",
	"encrypted_cf_api_token",
	"ai_provider",
	"ai_base_url",
	"encrypted_ai_api_key",
	"ai_decision_model",
	"ai_extract_model",
	"ai_fallback_model",
	"include_stretch_by_default",
	"default_region_filter",
	"max_exp_years",
	"strict_india_eligibility",
];

export async function getOrCreateSettings(db: D1Database): Promise<AppSettingsRow> {
	const existing = await db
		.prepare("SELECT * FROM app_settings WHERE id = 1")
		.first<AppSettingsRow>();
	if (existing) {
		return existing;
	}
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT OR IGNORE INTO app_settings (
				id, last_run_status, include_stretch_by_default, default_region_filter, created_at, updated_at
			) VALUES (1, 'idle', 1, 'INDIA_REMOTE', ?, ?)`,
		)
		.bind(now, now)
		.run();

	const created = await db
		.prepare("SELECT * FROM app_settings WHERE id = 1")
		.first<AppSettingsRow>();
	if (!created) {
		throw new Error("Failed to initialize app_settings row");
	}
	return created;
}

export async function updateSettings(db: D1Database, patch: SettingsPatch): Promise<void> {
	const assignments: string[] = [];
	const values: unknown[] = [];

	for (const key of ALLOWED_SETTINGS_KEYS) {
		if (key in patch && patch[key] !== undefined) {
			assignments.push(`${key} = ?`);
			values.push(patch[key]);
		}
	}

	if (assignments.length === 0) {
		return;
	}

	assignments.push("updated_at = ?");
	values.push(new Date().toISOString());

	await db
		.prepare(`UPDATE app_settings SET ${assignments.join(", ")} WHERE id = 1`)
		.bind(...values)
		.run();
}

export async function tryAcquireRunLock(
	db: D1Database,
	workflowId: string,
	staleAfterMs = 900_000,
): Promise<boolean> {
	const now = new Date();
	const staleBeforeIso = new Date(now.getTime() - staleAfterMs).toISOString();
	const res = await db
		.prepare(
			`UPDATE app_settings
			 SET run_started_at = ?, active_workflow_id = ?, last_run_status = 'running', last_run_error = NULL, updated_at = ?
			 WHERE id = 1
			   AND (run_started_at IS NULL OR run_started_at < ?)`,
		)
		.bind(now.toISOString(), workflowId, now.toISOString(), staleBeforeIso)
		.run();

	return (res.meta.changes ?? 0) === 1;
}

export async function releaseRunLock(
	db: D1Database,
	status: RunStatus,
	errorMessage: string | null = null,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`UPDATE app_settings
			 SET run_started_at = NULL,
			     active_workflow_id = NULL,
			     last_run_at = ?,
			     last_run_status = ?,
			     last_run_error = ?,
			     updated_at = ?
			 WHERE id = 1`,
		)
		.bind(now, status, errorMessage, now)
		.run();
}

export async function listSources(db: D1Database, enabledOnly = false): Promise<SourceRow[]> {
	const sql = enabledOnly
		? "SELECT * FROM sources WHERE enabled = 1 ORDER BY priority ASC, name ASC"
		: "SELECT * FROM sources ORDER BY enabled DESC, priority ASC, name ASC";
	const res = await db.prepare(sql).all<SourceRow>();
	return res.results;
}

export async function getSourceById(db: D1Database, id: string): Promise<SourceRow | null> {
	return db.prepare("SELECT * FROM sources WHERE id = ?").bind(id).first<SourceRow>();
}

export async function createSource(
	db: D1Database,
	input: {
		id: string;
		name: string;
		company: string | null;
		adapter_type: AdapterType;
		source_url: string;
		config_json: string | null;
		priority?: number;
		crawl_interval_minutes?: number;
	},
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO sources (
				id, name, company, adapter_type, source_url, config_json, enabled, priority,
				crawl_interval_minutes, last_status, jobs_found_last_run, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'idle', 0, ?, ?)`,
		)
		.bind(
			input.id,
			input.name,
			input.company,
			input.adapter_type,
			input.source_url,
			input.config_json,
			input.priority ?? 40,
			input.crawl_interval_minutes ?? 1380,
			now,
			now,
		)
		.run();
}

export async function toggleSourceEnabled(db: D1Database, id: string): Promise<boolean> {
	const now = new Date().toISOString();
	const res = await db
		.prepare(
			`UPDATE sources
			 SET enabled = CASE WHEN enabled = 1 THEN 0 ELSE 1 END, updated_at = ?
			 WHERE id = ?`,
		)
		.bind(now, id)
		.run();
	return (res.meta.changes ?? 0) > 0;
}

export async function deleteSource(db: D1Database, id: string): Promise<boolean> {
	const res = await db.prepare("DELETE FROM sources WHERE id = ?").bind(id).run();
	return (res.meta.changes ?? 0) > 0;
}

export async function updateSourceCrawlState(
	db: D1Database,
	sourceId: string,
	status: string,
	jobsFound: number,
	errorMessage: string | null,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`UPDATE sources
			 SET last_crawled_at = ?, last_status = ?, jobs_found_last_run = ?, last_error = ?, updated_at = ?
			 WHERE id = ?`,
		)
		.bind(now, status, jobsFound, errorMessage, now, sourceId)
		.run();
}

export async function getSeenHashesForSource(
	db: D1Database,
	sourceId: string,
): Promise<Map<string, SeenPostingRow>> {
	const res = await db
		.prepare("SELECT * FROM seen_postings WHERE source_id = ?")
		.bind(sourceId)
		.all<SeenPostingRow>();
	const map = new Map<string, SeenPostingRow>();
	for (const row of res.results) {
		map.set(row.external_id, row);
	}
	return map;
}

export async function getExistingFingerprints(
	db: D1Database,
	fingerprints: string[],
): Promise<Set<string>> {
	const found = new Set<string>();
	const unique = [...new Set(fingerprints)];
	for (let i = 0; i < unique.length; i += 75) {
		const chunk = unique.slice(i, i + 75);
		const placeholders = chunk.map(() => "?").join(", ");
		const res = await db
			.prepare(`SELECT dedup_fingerprint FROM jobs WHERE dedup_fingerprint IN (${placeholders})`)
			.bind(...chunk)
			.all<{ dedup_fingerprint: string }>();
		for (const row of res.results) {
			found.add(row.dedup_fingerprint);
		}
	}
	return found;
}

export async function touchSeenPostings(
	db: D1Database,
	sourceId: string,
	externalIds: string[],
	nowIso: string,
): Promise<void> {
	const unique = [...new Set(externalIds)];
	const statements: D1PreparedStatement[] = [];
	for (let i = 0; i < unique.length; i += 75) {
		const chunk = unique.slice(i, i + 75);
		const placeholders = chunk.map(() => "?").join(", ");
		statements.push(
			db
				.prepare(
					`UPDATE seen_postings SET last_seen_at = ?
					 WHERE source_id = ? AND external_id IN (${placeholders})`,
				)
				.bind(nowIso, sourceId, ...chunk),
		);
		statements.push(
			db
				.prepare(
					`UPDATE jobs SET last_seen_at = ?, status = CASE WHEN status = 'expired' THEN 'active' ELSE status END, updated_at = ?
					 WHERE source_id = ? AND external_id IN (${placeholders})`,
				)
				.bind(nowIso, nowIso, sourceId, ...chunk),
		);
	}
	for (let i = 0; i < statements.length; i += 50) {
		await db.batch(statements.slice(i, i + 50));
	}
}

export interface UpsertSeenPostingInput {
	source_id: string;
	external_id: string;
	content_hash: string;
	dedup_fingerprint: string;
	title: string;
	company: string;
	disposition: SeenDisposition;
	exp_min_years: number | null;
	exp_max_years: number | null;
	decision_reason: string | null;
	neurons_estimated: number;
}

function prepareUpsertSeenPosting(
	db: D1Database,
	row: UpsertSeenPostingInput,
	now: string,
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO seen_postings (
				source_id, external_id, content_hash, dedup_fingerprint, title, company,
				disposition, exp_min_years, exp_max_years, decision_reason, neurons_estimated,
				first_seen_at, last_seen_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(source_id, external_id) DO UPDATE SET
				content_hash = excluded.content_hash,
				dedup_fingerprint = excluded.dedup_fingerprint,
				title = excluded.title,
				company = excluded.company,
				disposition = excluded.disposition,
				exp_min_years = excluded.exp_min_years,
				exp_max_years = excluded.exp_max_years,
				decision_reason = excluded.decision_reason,
				neurons_estimated = seen_postings.neurons_estimated + excluded.neurons_estimated,
				last_seen_at = excluded.last_seen_at`,
		)
		.bind(
			row.source_id,
			row.external_id,
			row.content_hash,
			row.dedup_fingerprint,
			row.title,
			row.company,
			row.disposition,
			row.exp_min_years ?? null,
			row.exp_max_years ?? null,
			row.decision_reason ?? null,
			row.neurons_estimated,
			now,
			now,
		);
}

export async function upsertSeenPosting(
	db: D1Database,
	row: UpsertSeenPostingInput,
): Promise<void> {
	await prepareUpsertSeenPosting(db, row, new Date().toISOString()).run();
}

export async function batchUpsertSeenPostings(
	db: D1Database,
	rows: UpsertSeenPostingInput[],
): Promise<void> {
	if (rows.length === 0) return;
	const now = new Date().toISOString();
	for (let i = 0; i < rows.length; i += 50) {
		const chunk = rows.slice(i, i + 50);
		await db.batch(chunk.map((row) => prepareUpsertSeenPosting(db, row, now)));
	}
}

export interface EnqueueCandidateInput {
	id: string;
	source_id: string;
	external_id: string;
	content_hash: string;
	dedup_fingerprint: string;
	company: string;
	raw_title: string;
	raw_location: string;
	job_url: string;
	apply_url: string;
	published_at: string | null;
	salary_raw: string | null;
	compressed_text: string;
	regex_exp_hint: string | null;
	stage?: CandidateStage;
}

function prepareEnqueueCandidate(
	db: D1Database,
	candidate: EnqueueCandidateInput,
	now: string,
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT INTO scrape_candidates (
				id, source_id, external_id, content_hash, dedup_fingerprint, company,
				raw_title, raw_location, job_url, apply_url, published_at, salary_raw,
				compressed_text, regex_exp_hint, stage, attempts, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
			ON CONFLICT(source_id, external_id) DO UPDATE SET
				content_hash = excluded.content_hash,
				dedup_fingerprint = excluded.dedup_fingerprint,
				company = excluded.company,
				raw_title = excluded.raw_title,
				raw_location = excluded.raw_location,
				job_url = excluded.job_url,
				apply_url = excluded.apply_url,
				published_at = excluded.published_at,
				salary_raw = excluded.salary_raw,
				compressed_text = excluded.compressed_text,
				regex_exp_hint = excluded.regex_exp_hint,
				stage = excluded.stage,
				attempts = 0,
				updated_at = excluded.updated_at`,
		)
		.bind(
			candidate.id,
			candidate.source_id,
			candidate.external_id,
			candidate.content_hash,
			candidate.dedup_fingerprint,
			candidate.company,
			candidate.raw_title,
			candidate.raw_location,
			candidate.job_url,
			candidate.apply_url,
			candidate.published_at ?? null,
			candidate.salary_raw ?? null,
			candidate.compressed_text,
			candidate.regex_exp_hint ?? null,
			candidate.stage ?? "pending_decision",
			now,
			now,
		);
}

export async function enqueueScrapeCandidate(
	db: D1Database,
	candidate: EnqueueCandidateInput,
): Promise<void> {
	await prepareEnqueueCandidate(db, candidate, new Date().toISOString()).run();
}

export async function batchEnqueueScrapeCandidates(
	db: D1Database,
	candidates: EnqueueCandidateInput[],
): Promise<void> {
	if (candidates.length === 0) return;
	const now = new Date().toISOString();
	for (let i = 0; i < candidates.length; i += 50) {
		const chunk = candidates.slice(i, i + 50);
		await db.batch(chunk.map((cand) => prepareEnqueueCandidate(db, cand, now)));
	}
}

export async function listPendingCandidates(
	db: D1Database,
	limit = 10,
	stage: CandidateStage = "pending_decision",
): Promise<ScrapeCandidateRow[]> {
	const res = await db
		.prepare(
			`SELECT * FROM scrape_candidates
			 WHERE stage = ?
			 ORDER BY created_at ASC
			 LIMIT ?`,
		)
		.bind(stage, limit)
		.all<ScrapeCandidateRow>();
	return res.results;
}

export async function markCandidateStage(
	db: D1Database,
	id: string,
	stage: CandidateStage,
	incrementAttempts = false,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`UPDATE scrape_candidates
			 SET stage = ?,
			     attempts = attempts + ?,
			     updated_at = ?
			 WHERE id = ?`,
		)
		.bind(stage, incrementAttempts ? 1 : 0, now, id)
		.run();
}

export async function batchMarkCandidateStages(
	db: D1Database,
	updates: Array<{ id: string; stage: CandidateStage; incrementAttempts?: boolean }>,
): Promise<void> {
	if (updates.length === 0) return;
	const now = new Date().toISOString();
	for (let i = 0; i < updates.length; i += 50) {
		const chunk = updates.slice(i, i + 50);
		await db.batch(
			chunk.map((u) =>
				db
					.prepare(
						`UPDATE scrape_candidates
						 SET stage = ?,
						     attempts = attempts + ?,
						     updated_at = ?
						 WHERE id = ?`,
					)
					.bind(u.stage, u.incrementAttempts ? 1 : 0, now, u.id),
			),
		);
	}
}

export async function countPendingCandidates(db: D1Database): Promise<number> {
	const row = await db
		.prepare(
			"SELECT COUNT(*) AS count FROM scrape_candidates WHERE stage IN ('pending_decision', 'pending_fetch_detail')",
		)
		.first<{ count: number }>();
	return Number(row?.count ?? 0);
}

export async function upsertJob(
	db: D1Database,
	job: {
		id: string;
		source_id: string;
		external_id: string;
		dedup_fingerprint: string;
		company: string;
		title: string;
		role_category: RoleCategory;
		experience_label: string;
		exp_min_years: number | null;
		exp_max_years: number | null;
		exp_clarity: ExpClarity;
		is_stretch: boolean;
		location: string;
		region_tag: RegionTag;
		is_india_or_remote: boolean;
		work_mode: WorkMode;
		tech_stack: string[];
		salary_text: string | null;
		ai_summary: string;
		evidence_quote: string | null;
		job_url: string;
		apply_url: string;
		source_name: string;
		confidence: number;
		decision_model: string | null;
		extract_model: string | null;
		posted_at: string | null;
	},
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO jobs (
				id, source_id, external_id, dedup_fingerprint, company, title, role_category,
				experience_label, exp_min_years, exp_max_years, exp_clarity, is_stretch,
				location, region_tag, is_india_or_remote, work_mode, tech_stack_json,
				salary_text, ai_summary, evidence_quote, job_url, apply_url, source_name,
				confidence, decision_model, extract_model, status, posted_at,
				first_seen_at, last_seen_at, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
			ON CONFLICT(dedup_fingerprint) DO UPDATE SET
				company = excluded.company,
				title = excluded.title,
				role_category = excluded.role_category,
				experience_label = excluded.experience_label,
				exp_min_years = excluded.exp_min_years,
				exp_max_years = excluded.exp_max_years,
				exp_clarity = excluded.exp_clarity,
				is_stretch = excluded.is_stretch,
				location = excluded.location,
				region_tag = excluded.region_tag,
				is_india_or_remote = excluded.is_india_or_remote,
				work_mode = excluded.work_mode,
				tech_stack_json = excluded.tech_stack_json,
				salary_text = COALESCE(excluded.salary_text, jobs.salary_text),
				ai_summary = excluded.ai_summary,
				evidence_quote = excluded.evidence_quote,
				job_url = excluded.job_url,
				apply_url = excluded.apply_url,
				source_name = excluded.source_name,
				confidence = excluded.confidence,
				decision_model = excluded.decision_model,
				extract_model = excluded.extract_model,
				status = CASE
					WHEN jobs.status IN ('dismissed', 'applied') THEN jobs.status
					ELSE 'active'
				END,
				posted_at = COALESCE(excluded.posted_at, jobs.posted_at),
				last_seen_at = excluded.last_seen_at,
				updated_at = excluded.updated_at`,
		)
		.bind(
			job.id,
			job.source_id,
			job.external_id,
			job.dedup_fingerprint,
			job.company,
			job.title,
			job.role_category,
			job.experience_label,
			job.exp_min_years,
			job.exp_max_years,
			job.exp_clarity,
			job.is_stretch ? 1 : 0,
			job.location,
			job.region_tag,
			job.is_india_or_remote ? 1 : 0,
			job.work_mode,
			JSON.stringify(job.tech_stack),
			job.salary_text,
			job.ai_summary,
			job.evidence_quote,
			job.job_url,
			job.apply_url,
			job.source_name,
			job.confidence,
			job.decision_model,
			job.extract_model,
			job.posted_at,
			now,
			now,
			now,
			now,
		)
		.run();
}

export async function expireMissingJobsForSource(
	db: D1Database,
	sourceId: string,
	crawlStartedIso: string,
): Promise<number> {
	const now = new Date().toISOString();
	const res = await db
		.prepare(
			`UPDATE jobs
			 SET status = 'expired', updated_at = ?
			 WHERE source_id = ?
			   AND status = 'active'
			   AND last_seen_at < ?`,
		)
		.bind(now, sourceId, crawlStartedIso)
		.run();
	return res.meta.changes ?? 0;
}

export async function updateJobStatus(
	db: D1Database,
	jobId: string,
	status: JobStatus,
): Promise<boolean> {
	const now = new Date().toISOString();
	const res = await db
		.prepare("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?")
		.bind(status, now, jobId)
		.run();
	return (res.meta.changes ?? 0) > 0;
}

export async function listJobs(
	db: D1Database,
	options: {
		includeApplied?: boolean;
		includeHidden?: boolean;
		excludeUs?: boolean;
		limit?: number;
	} = {},
): Promise<JobRow[]> {
	const statusClause =
		options.includeApplied || options.includeHidden
			? "status IN ('active', 'applied')"
			: "status = 'active'";
	const regionClause = options.excludeUs === false ? "" : "AND region_tag != 'US'";
	const res = await db
		.prepare(
			`SELECT * FROM jobs
			 WHERE ${statusClause}
			   ${regionClause}
			 ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC,
			          is_india_or_remote DESC,
			          is_stretch ASC,
			          COALESCE(posted_at, last_seen_at) DESC
			 LIMIT ?`,
		)
		.bind(options.limit ?? 500)
		.all<JobRow>();
	return res.results;
}

export async function createScrapeRun(
	db: D1Database,
	input: { id: string; trigger_type: string; workflow_id: string | null },
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO scrape_runs (
				id, trigger_type, workflow_id, status, started_at
			) VALUES (?, ?, ?, 'running', ?)`,
		)
		.bind(input.id, input.trigger_type, input.workflow_id, now)
		.run();
}

export async function updateScrapeRun(
	db: D1Database,
	runId: string,
	patch: {
		status?: RunStatus;
		sources_crawled?: number;
		raw_fetched?: number;
		unchanged_skipped?: number;
		prefilter_dropped?: number;
		ai_decided?: number;
		ai_accepted?: number;
		jobs_upserted?: number;
		neurons_estimated?: number;
		browser_ms_used?: number;
		error_summary?: string | null;
		finished_at?: string | null;
	},
): Promise<void> {
	const entries = Object.entries(patch).filter(([, val]) => val !== undefined);
	if (entries.length === 0) return;
	const assignments = entries.map(([key]) => `${key} = ?`);
	const values = entries.map(([, val]) => val);
	await db
		.prepare(`UPDATE scrape_runs SET ${assignments.join(", ")} WHERE id = ?`)
		.bind(...values, runId)
		.run();
}

export async function listRecentScrapeRuns(db: D1Database, limit = 10): Promise<ScrapeRunRow[]> {
	const res = await db
		.prepare("SELECT * FROM scrape_runs ORDER BY started_at DESC LIMIT ?")
		.bind(limit)
		.all<ScrapeRunRow>();
	return res.results;
}

export async function getDailyUsage(db: D1Database, utcDate: string): Promise<DailyUsageRow> {
	const existing = await db
		.prepare("SELECT * FROM daily_usage WHERE utc_date = ?")
		.bind(utcDate)
		.first<DailyUsageRow>();
	if (existing) {
		return existing;
	}
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT OR IGNORE INTO daily_usage (
				utc_date, decision_calls, extract_calls, prompt_tokens, completion_tokens,
				estimated_neurons, browser_ms_used, updated_at
			) VALUES (?, 0, 0, 0, 0, 0, 0, ?)`,
		)
		.bind(utcDate, now)
		.run();

	return {
		utc_date: utcDate,
		decision_calls: 0,
		extract_calls: 0,
		prompt_tokens: 0,
		completion_tokens: 0,
		estimated_neurons: 0,
		browser_ms_used: 0,
		actual_neurons: null,
		actual_synced_at: null,
		updated_at: now,
	};
}

export async function recordAiUsage(
	db: D1Database,
	utcDate: string,
	usage: {
		decisionCalls: number;
		extractCalls: number;
		promptTokens: number;
		completionTokens: number;
		estimatedNeurons: number;
	},
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO daily_usage (
				utc_date, decision_calls, extract_calls, prompt_tokens, completion_tokens,
				estimated_neurons, browser_ms_used, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
			ON CONFLICT(utc_date) DO UPDATE SET
				decision_calls = daily_usage.decision_calls + excluded.decision_calls,
				extract_calls = daily_usage.extract_calls + excluded.extract_calls,
				prompt_tokens = daily_usage.prompt_tokens + excluded.prompt_tokens,
				completion_tokens = daily_usage.completion_tokens + excluded.completion_tokens,
				estimated_neurons = daily_usage.estimated_neurons + excluded.estimated_neurons,
				updated_at = excluded.updated_at`,
		)
		.bind(
			utcDate,
			usage.decisionCalls,
			usage.extractCalls,
			usage.promptTokens,
			usage.completionTokens,
			usage.estimatedNeurons,
			now,
		)
		.run();
}

export async function recordBrowserUsageMs(
	db: D1Database,
	utcDate: string,
	browserMs: number,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO daily_usage (
				utc_date, decision_calls, extract_calls, prompt_tokens, completion_tokens,
				estimated_neurons, browser_ms_used, updated_at
			) VALUES (?, 0, 0, 0, 0, 0, ?, ?)
			ON CONFLICT(utc_date) DO UPDATE SET
				browser_ms_used = daily_usage.browser_ms_used + excluded.browser_ms_used,
				updated_at = excluded.updated_at`,
		)
		.bind(utcDate, Math.max(0, Math.round(browserMs)), now)
		.run();
}

export async function upsertActualNeuronUsage(
	db: D1Database,
	utcDate: string,
	actualNeurons: number,
	syncedAt: string,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO daily_usage (
				utc_date, decision_calls, extract_calls, prompt_tokens, completion_tokens,
				estimated_neurons, browser_ms_used, actual_neurons, actual_synced_at, updated_at
			) VALUES (?, 0, 0, 0, 0, 0, 0, ?, ?, ?)
			ON CONFLICT(utc_date) DO UPDATE SET
				actual_neurons = excluded.actual_neurons,
				actual_synced_at = excluded.actual_synced_at,
				updated_at = excluded.updated_at`,
		)
		.bind(utcDate, actualNeurons, syncedAt, now)
		.run();
}

export interface DashboardMetrics {
	totalActiveJobs: number;
	appliedJobs: number;
	indiaOrRemoteJobs: number;
	stretchJobs: number;
	fresh24hJobs: number;
	enabledSourcesCount: number;
	totalSourcesCount: number;
	pendingCandidatesCount: number;
	seenTotalCount: number;
	usageToday: DailyUsageRow;
}

export async function getDashboardMetrics(
	db: D1Database,
	utcDate: string,
	options: { excludeUs?: boolean } = {},
): Promise<DashboardMetrics> {
	const since24h = new Date(Date.now() - 86_400_000).toISOString();
	const regionClause = options.excludeUs === false ? "" : "AND region_tag != 'US'";
	const [jobAgg, srcAgg, pendingCount, seenAgg, usageToday] = await Promise.all([
		db
			.prepare(
				`SELECT
					SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS totalActive,
					SUM(CASE WHEN status = 'applied' THEN 1 ELSE 0 END) AS appliedCount,
					SUM(CASE WHEN status = 'active' AND is_india_or_remote = 1 THEN 1 ELSE 0 END) AS indiaOrRemote,
					SUM(CASE WHEN status = 'active' AND is_stretch = 1 THEN 1 ELSE 0 END) AS stretch,
					SUM(CASE WHEN status = 'active' AND COALESCE(posted_at, first_seen_at) >= ? THEN 1 ELSE 0 END) AS fresh24h
				 FROM jobs
				 WHERE status IN ('active', 'applied')
				   ${regionClause}`,
			)
			.bind(since24h)
			.first<{
				totalActive: number | null;
				appliedCount: number | null;
				indiaOrRemote: number | null;
				stretch: number | null;
				fresh24h: number | null;
			}>(),
		db
			.prepare(
				`SELECT
					COUNT(*) AS total,
					SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled
				 FROM sources`,
			)
			.first<{ total: number | null; enabled: number | null }>(),
		countPendingCandidates(db),
		db.prepare("SELECT COUNT(*) AS count FROM seen_postings").first<{ count: number | null }>(),
		getDailyUsage(db, utcDate),
	]);

	return {
		totalActiveJobs: Number(jobAgg?.totalActive ?? 0),
		appliedJobs: Number(jobAgg?.appliedCount ?? 0),
		indiaOrRemoteJobs: Number(jobAgg?.indiaOrRemote ?? 0),
		stretchJobs: Number(jobAgg?.stretch ?? 0),
		fresh24hJobs: Number(jobAgg?.fresh24h ?? 0),
		enabledSourcesCount: Number(srcAgg?.enabled ?? 0),
		totalSourcesCount: Number(srcAgg?.total ?? 0),
		pendingCandidatesCount: pendingCount,
		seenTotalCount: Number(seenAgg?.count ?? 0),
		usageToday,
	};
}
