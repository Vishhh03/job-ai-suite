import { z } from "zod";

export const APPLICATION_STATUSES = [
	"Applied",
	"Assessment",
	"Interviewing",
	"Offer",
	"Rejected",
	"Withdrawn",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const ApplicationStatusSchema = z.enum(APPLICATION_STATUSES);

export const STATUS_STAGE_RANK: Record<ApplicationStatus, number> = {
	Applied: 1,
	Assessment: 2,
	Interviewing: 3,
	Offer: 4,
	Rejected: 5,
	Withdrawn: 5,
};

export const AI_EMAIL_CATEGORIES = [
	"application_confirmation",
	"direct_application_sent",
	"assessment",
	"interview",
	"offer",
	"rejection",
	"withdrawn",
	"job_alert_digest",
	"cold_recruiter_outreach",
	"not_job_related",
] as const;

export type AiEmailCategory = (typeof AI_EMAIL_CATEGORIES)[number];

export const AiExtractionSchema = z.object({
	category: z.enum(AI_EMAIL_CATEGORIES),
	confidence: z.number().min(0).max(1),
	company: z.string().trim().min(1).max(160).nullable(),
	role: z.string().trim().min(1).max(200).nullable(),
	status: ApplicationStatusSchema.nullable(),
	source_ats: z.string().trim().min(1).max(80).nullable(),
	location: z.string().trim().min(1).max(120).nullable(),
	contact: z.string().trim().min(1).max(160).nullable(),
	summary: z.string().trim().max(300).default(""),
	evidence_quote: z.string().trim().max(260).nullable().default(null),
	uncertainty_reason: z.string().trim().max(240).nullable().default(null),
});

export type AiExtraction = z.infer<typeof AiExtractionSchema>;

export const BUILTIN_AI_PROVIDERS = [
	"workers-ai",
	"gemini",
	"openai",
	"anthropic",
	"openai-compatible",
] as const;

export type BuiltinAiProviderId = (typeof BUILTIN_AI_PROVIDERS)[number];

export const AiProviderIdSchema = z.enum(BUILTIN_AI_PROVIDERS);

export type EmailDirection = "inbox" | "sent";

export type SyncStatus = "idle" | "running" | "ok" | "partial_budget" | "error";

export type EmailDisposition =
	| "pending_ai"
	| "prefilter_skipped"
	| "not_job"
	| "cold_outreach"
	| "job_alert"
	| "applied_logged"
	| "needs_review"
	| "ai_error";

export interface AppSettingsRow {
	id: number;
	owner_email: string | null;
	encrypted_refresh_token: string | null;
	encrypted_access_token: string | null;
	access_token_expires_at: number | null;
	gmail_history_id: string | null;
	backfill_days: number;
	backfill_completed: number;
	backfill_page_token: string | null;
	spreadsheet_id: string | null;
	spreadsheet_url: string | null;
	last_sync_at: string | null;
	last_sync_status: SyncStatus;
	last_sync_error: string | null;
	sync_started_at: string | null;
	cf_account_id: string | null;
	encrypted_cf_api_token: string | null;
	ai_provider: string;
	ai_base_url: string | null;
	encrypted_ai_api_key: string | null;
	ai_primary_model: string | null;
	ai_fallback_model: string | null;
	gmail_account_index: number;
	confidence_threshold: number;
	ignored_senders: string | null;
	created_at: string;
	updated_at: string;
}

export interface ApplicationRow {
	id: string;
	company: string;
	normalized_company: string;
	role: string;
	normalized_role: string;
	status: ApplicationStatus;
	applied_date: string;
	last_updated: string;
	last_email_at: string;
	source_ats: string | null;
	location: string | null;
	contact: string | null;
	ai_summary: string | null;
	user_notes: string | null;
	gmail_thread_id: string | null;
	gmail_link: string | null;
	confidence: number;
	sheet_row_dirty: number;
	created_at: string;
	updated_at: string;
}

export interface NeedsReviewRow {
	id: string;
	gmail_message_id: string;
	gmail_thread_id: string;
	direction: EmailDirection;
	email_date: string;
	sender: string;
	subject: string;
	reason: string;
	suggested_company: string | null;
	suggested_role: string | null;
	suggested_status: string | null;
	ai_summary: string | null;
	confidence: number | null;
	gmail_link: string;
	resolution: "pending" | "approved" | "dismissed";
	resolved_application_id: string | null;
	created_at: string;
}

export interface ProcessedEmailRow {
	gmail_message_id: string;
	gmail_thread_id: string;
	direction: EmailDirection;
	email_date: string;
	sender: string | null;
	subject: string | null;
	disposition: EmailDisposition;
	application_id: string | null;
	raw_snippet: string | null;
	neurons_estimated: number;
	processed_at: string;
}

export interface DailyNeuronUsageRow {
	utc_date: string;
	prompt_tokens: number;
	completion_tokens: number;
	estimated_neurons: number;
	ai_calls: number;
	actual_neurons: number | null;
	actual_synced_at: string | null;
	updated_at: string;
}

export interface ParsedGmailMessage {
	id: string;
	threadId: string;
	historyId: string;
	labelIds: string[];
	direction: EmailDirection;
	emailDateIso: string;
	from: string;
	to: string;
	subject: string;
	listUnsubscribe: string | null;
	attachmentNames: string[];
	snippet: string;
	bodyText: string;
	gmailLink: string;
}
