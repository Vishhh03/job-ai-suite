import { z } from "zod";

export const ADAPTER_TYPES = [
	"ashby",
	"greenhouse",
	"lever",
	"remoteok",
	"remotive",
	"himalayas",
	"jobicy",
	"wwr_rss",
	"hn_algolia",
	"html_jsonld",
	"browser_markdown",
] as const;

export type AdapterType = (typeof ADAPTER_TYPES)[number];
export const AdapterTypeSchema = z.enum(ADAPTER_TYPES);

export const ROLE_CATEGORIES = [
	"Software Engineering",
	"Backend",
	"Fullstack",
	"Frontend",
	"DevOps / SRE",
	"Cloud / Platform",
	"Systems / Firmware",
	"QA / SDET",
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number];
export const RoleCategorySchema = z.enum(ROLE_CATEGORIES);

export const REGION_TAGS = ["India", "Remote", "US", "Europe", "APAC", "Global"] as const;
export type RegionTag = (typeof REGION_TAGS)[number];
export const RegionTagSchema = z.enum(REGION_TAGS);

export const WORK_MODES = ["Remote", "Hybrid", "Onsite", "Unspecified"] as const;
export type WorkMode = (typeof WORK_MODES)[number];
export const WorkModeSchema = z.enum(WORK_MODES);

export const EXP_CLARITIES = ["explicit", "inferred", "unspecified"] as const;
export type ExpClarity = (typeof EXP_CLARITIES)[number];
export const ExpClaritySchema = z.enum(EXP_CLARITIES);

export const JOB_STATUSES = ["active", "expired", "dismissed", "applied"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JobStatusSchema = z.enum(JOB_STATUSES);

export const DECISION_VERDICTS = ["accept", "stretch", "reject"] as const;
export type DecisionVerdict = (typeof DECISION_VERDICTS)[number];

export const AiDecisionSchema = z.object({
	verdict: z.enum(DECISION_VERDICTS),
	is_target_role: z.boolean(),
	exp_min_years: z.number().min(0).max(30).nullable(),
	exp_max_years: z.number().min(0).max(30).nullable(),
	exp_clarity: ExpClaritySchema,
	confidence: z.number().min(0).max(1),
	exp_evidence: z.string().trim().max(180).nullable().default(null),
	reason: z.string().trim().max(220).default(""),
});

export type AiDecision = z.infer<typeof AiDecisionSchema>;

export const AiJobExtractionSchema = z.object({
	final_keep: z.boolean(),
	clean_role: z.string().trim().min(1).max(180),
	role_category: RoleCategorySchema,
	experience_label: z.string().trim().min(1).max(80),
	exp_min_years: z.number().min(0).max(30).nullable(),
	exp_max_years: z.number().min(0).max(30).nullable(),
	exp_clarity: ExpClaritySchema,
	is_stretch: z.boolean(),
	location_clean: z.string().trim().min(1).max(140),
	region_tag: RegionTagSchema,
	is_india_or_remote: z.boolean(),
	work_mode: WorkModeSchema,
	tech_stack: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
	salary_text: z.string().trim().max(100).nullable().default(null),
	ai_summary: z.string().trim().max(320).default(""),
	evidence_quote: z.string().trim().max(240).nullable().default(null),
	confidence: z.number().min(0).max(1),
	rejection_reason: z.string().trim().max(220).nullable().default(null),
});

export type AiJobExtraction = z.infer<typeof AiJobExtractionSchema>;

export const BUILTIN_AI_PROVIDERS = [
	"workers-ai",
	"gemini",
	"openai",
	"anthropic",
	"openai-compatible",
] as const;

export type BuiltinAiProviderId = (typeof BUILTIN_AI_PROVIDERS)[number];

export const AiProviderIdSchema = z.enum(BUILTIN_AI_PROVIDERS);

export type RunStatus = "idle" | "running" | "ok" | "partial_budget" | "error";

export type SeenDisposition =
	| "prefilter_role_rejected"
	| "prefilter_exp_rejected"
	| "decision_rejected"
	| "extractor_vetoed"
	| "accepted"
	| "stretch"
	| "duplicate"
	| "ai_error";

export type CandidateStage = "pending_fetch_detail" | "pending_decision" | "done" | "failed";

export interface AppSettingsRow {
	id: number;
	owner_email: string | null;
	last_run_at: string | null;
	last_run_status: RunStatus;
	last_run_error: string | null;
	active_workflow_id: string | null;
	run_started_at: string | null;
	cf_account_id: string | null;
	encrypted_cf_api_token: string | null;
	ai_provider: string;
	ai_base_url: string | null;
	encrypted_ai_api_key: string | null;
	ai_decision_model: string | null;
	ai_extract_model: string | null;
	ai_fallback_model: string | null;
	include_stretch_by_default: number;
	default_region_filter: string;
	max_exp_years: number;
	strict_india_eligibility: number;
	created_at: string;
	updated_at: string;
}

export interface SourceRow {
	id: string;
	name: string;
	company: string | null;
	adapter_type: AdapterType;
	source_url: string;
	config_json: string | null;
	enabled: number;
	priority: number;
	crawl_interval_minutes: number;
	last_crawled_at: string | null;
	last_status: string;
	last_error: string | null;
	jobs_found_last_run: number;
	created_at: string;
	updated_at: string;
}

export interface SeenPostingRow {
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
	first_seen_at: string;
	last_seen_at: string;
}

export interface ScrapeCandidateRow {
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
	stage: CandidateStage;
	attempts: number;
	created_at: string;
	updated_at: string;
}

export interface JobRow {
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
	is_stretch: number;
	location: string;
	region_tag: RegionTag;
	is_india_or_remote: number;
	work_mode: WorkMode;
	tech_stack_json: string;
	salary_text: string | null;
	ai_summary: string;
	evidence_quote: string | null;
	job_url: string;
	apply_url: string;
	source_name: string;
	confidence: number;
	decision_model: string | null;
	extract_model: string | null;
	status: JobStatus;
	posted_at: string | null;
	first_seen_at: string;
	last_seen_at: string;
	created_at: string;
	updated_at: string;
}

export interface ScrapeRunRow {
	id: string;
	trigger_type: string;
	workflow_id: string | null;
	status: RunStatus;
	sources_crawled: number;
	raw_fetched: number;
	unchanged_skipped: number;
	prefilter_dropped: number;
	ai_decided: number;
	ai_accepted: number;
	jobs_upserted: number;
	neurons_estimated: number;
	browser_ms_used: number;
	error_summary: string | null;
	started_at: string;
	finished_at: string | null;
}

export interface DailyUsageRow {
	utc_date: string;
	decision_calls: number;
	extract_calls: number;
	prompt_tokens: number;
	completion_tokens: number;
	estimated_neurons: number;
	browser_ms_used: number;
	actual_neurons: number | null;
	actual_synced_at: string | null;
	updated_at: string;
}

export interface RawScrapedJob {
	externalId: string;
	company: string;
	title: string;
	location: string;
	department?: string | null;
	team?: string | null;
	employmentType?: string | null;
	jobUrl: string;
	applyUrl: string;
	publishedAt: string | null;
	salaryRaw: string | null;
	descriptionText: string;
	needsDetailFetch?: boolean;
	detailUrl?: string | null;
}
