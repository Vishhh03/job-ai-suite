import type {
	AppSettingsRow,
	ApplicationRow,
	ApplicationStatus,
	DailyNeuronUsageRow,
	EmailDisposition,
	EmailDirection,
	NeedsReviewRow,
	ProcessedEmailRow,
	SyncStatus,
} from "../types.ts";

export async function getOrCreateSettings(
	db: D1Database,
	defaultBackfillDays = 60,
): Promise<AppSettingsRow> {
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
				id, backfill_days, backfill_completed, last_sync_status, created_at, updated_at
			) VALUES (1, ?, 0, 'idle', ?, ?)`,
		)
		.bind(defaultBackfillDays, now, now)
		.run();

	const created = await db
		.prepare("SELECT * FROM app_settings WHERE id = 1")
		.first<AppSettingsRow>();
	if (!created) {
		throw new Error("Failed to initialize app_settings row");
	}
	return created;
}

export interface SettingsPatch {
	owner_email?: string | null;
	encrypted_refresh_token?: string | null;
	encrypted_access_token?: string | null;
	access_token_expires_at?: number | null;
	gmail_history_id?: string | null;
	backfill_days?: number;
	backfill_completed?: number;
	backfill_page_token?: string | null;
	spreadsheet_id?: string | null;
	spreadsheet_url?: string | null;
	last_sync_at?: string | null;
	last_sync_status?: SyncStatus;
	last_sync_error?: string | null;
	sync_started_at?: string | null;
	cf_account_id?: string | null;
	encrypted_cf_api_token?: string | null;
	ai_provider?: string;
	ai_base_url?: string | null;
	encrypted_ai_api_key?: string | null;
	ai_primary_model?: string | null;
	ai_fallback_model?: string | null;
	gmail_account_index?: number;
	confidence_threshold?: number;
	ignored_senders?: string | null;
}

const ALLOWED_SETTINGS_KEYS: ReadonlyArray<keyof SettingsPatch> = [
	"owner_email",
	"encrypted_refresh_token",
	"encrypted_access_token",
	"access_token_expires_at",
	"gmail_history_id",
	"backfill_days",
	"backfill_completed",
	"backfill_page_token",
	"spreadsheet_id",
	"spreadsheet_url",
	"last_sync_at",
	"last_sync_status",
	"last_sync_error",
	"sync_started_at",
	"cf_account_id",
	"encrypted_cf_api_token",
	"ai_provider",
	"ai_base_url",
	"encrypted_ai_api_key",
	"ai_primary_model",
	"ai_fallback_model",
	"gmail_account_index",
	"confidence_threshold",
	"ignored_senders",
];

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

export async function tryAcquireSyncLock(db: D1Database, staleAfterMs = 180_000): Promise<boolean> {
	const now = new Date();
	const staleBeforeIso = new Date(now.getTime() - staleAfterMs).toISOString();
	const res = await db
		.prepare(
			`UPDATE app_settings
			 SET sync_started_at = ?, last_sync_status = 'running', updated_at = ?
			 WHERE id = 1
			   AND (sync_started_at IS NULL OR sync_started_at < ?)`,
		)
		.bind(now.toISOString(), now.toISOString(), staleBeforeIso)
		.run();

	return (res.meta.changes ?? 0) === 1;
}

export async function releaseSyncLock(
	db: D1Database,
	status: SyncStatus,
	errorMessage: string | null = null,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`UPDATE app_settings
			 SET sync_started_at = NULL,
			     last_sync_at = ?,
			     last_sync_status = ?,
			     last_sync_error = ?,
			     updated_at = ?
			 WHERE id = 1`,
		)
		.bind(now, status, errorMessage, now)
		.run();
}

export async function getProcessedEmailIds(db: D1Database, ids: string[]): Promise<Set<string>> {
	const found = new Set<string>();
	if (ids.length === 0) {
		return found;
	}

	const chunkSize = 80;
	for (let i = 0; i < ids.length; i += chunkSize) {
		const slice = ids.slice(i, i + chunkSize);
		const placeholders = slice.map(() => "?").join(", ");
		const result = await db
			.prepare(
				`SELECT gmail_message_id FROM processed_emails WHERE gmail_message_id IN (${placeholders})`,
			)
			.bind(...slice)
			.all<{ gmail_message_id: string }>();
		for (const row of result.results) {
			found.add(row.gmail_message_id);
		}
	}

	return found;
}

export async function upsertProcessedEmail(
	db: D1Database,
	entry: {
		gmail_message_id: string;
		gmail_thread_id: string;
		direction: EmailDirection;
		email_date: string;
		sender: string | null;
		subject: string | null;
		disposition: EmailDisposition;
		application_id?: string | null;
		raw_snippet?: string | null;
		neurons_estimated?: number;
	},
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO processed_emails (
				gmail_message_id, gmail_thread_id, direction, email_date,
				sender, subject, disposition, application_id, raw_snippet,
				neurons_estimated, processed_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(gmail_message_id) DO UPDATE SET
				disposition = excluded.disposition,
				application_id = COALESCE(excluded.application_id, processed_emails.application_id),
				neurons_estimated = processed_emails.neurons_estimated + excluded.neurons_estimated,
				processed_at = excluded.processed_at`,
		)
		.bind(
			entry.gmail_message_id,
			entry.gmail_thread_id,
			entry.direction,
			entry.email_date,
			entry.sender,
			entry.subject,
			entry.disposition,
			entry.application_id ?? null,
			entry.raw_snippet ?? null,
			entry.neurons_estimated ?? 0,
			now,
		)
		.run();
}

export async function listPendingAiEmails(
	db: D1Database,
	limit: number,
): Promise<ProcessedEmailRow[]> {
	const result = await db
		.prepare(
			`SELECT * FROM processed_emails
			 WHERE disposition = 'pending_ai'
			 ORDER BY email_date ASC
			 LIMIT ?`,
		)
		.bind(limit)
		.all<ProcessedEmailRow>();
	return result.results;
}

export async function getDailyNeuronUsage(
	db: D1Database,
	utcDate: string,
): Promise<DailyNeuronUsageRow> {
	const row = await db
		.prepare("SELECT * FROM daily_neuron_usage WHERE utc_date = ?")
		.bind(utcDate)
		.first<DailyNeuronUsageRow>();
	if (row) {
		return row;
	}
	return {
		utc_date: utcDate,
		prompt_tokens: 0,
		completion_tokens: 0,
		estimated_neurons: 0,
		ai_calls: 0,
		actual_neurons: null,
		actual_synced_at: null,
		updated_at: new Date().toISOString(),
	};
}

export async function recordNeuronUsage(
	db: D1Database,
	utcDate: string,
	promptTokens: number,
	completionTokens: number,
	estimatedNeurons: number,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO daily_neuron_usage (
				utc_date, prompt_tokens, completion_tokens, estimated_neurons, ai_calls, updated_at
			) VALUES (?, ?, ?, ?, 1, ?)
			ON CONFLICT(utc_date) DO UPDATE SET
				prompt_tokens = daily_neuron_usage.prompt_tokens + excluded.prompt_tokens,
				completion_tokens = daily_neuron_usage.completion_tokens + excluded.completion_tokens,
				estimated_neurons = daily_neuron_usage.estimated_neurons + excluded.estimated_neurons,
				ai_calls = daily_neuron_usage.ai_calls + 1,
				updated_at = excluded.updated_at`,
		)
		.bind(utcDate, promptTokens, completionTokens, estimatedNeurons, now)
		.run();
}

export async function upsertActualNeuronUsage(
	db: D1Database,
	utcDate: string,
	actualNeurons: number,
	syncedAtIso: string,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO daily_neuron_usage (
				utc_date, prompt_tokens, completion_tokens, estimated_neurons, ai_calls, actual_neurons, actual_synced_at, updated_at
			) VALUES (?, 0, 0, 0, 0, ?, ?, ?)
			ON CONFLICT(utc_date) DO UPDATE SET
				actual_neurons = excluded.actual_neurons,
				actual_synced_at = excluded.actual_synced_at,
				updated_at = excluded.updated_at`,
		)
		.bind(utcDate, actualNeurons, syncedAtIso, now)
		.run();
}

export async function findApplicationByThread(
	db: D1Database,
	threadId: string,
): Promise<ApplicationRow | null> {
	return db
		.prepare("SELECT * FROM applications WHERE gmail_thread_id = ? LIMIT 1")
		.bind(threadId)
		.first<ApplicationRow>();
}

export async function findApplicationByCompanyAndRole(
	db: D1Database,
	normalizedCompany: string,
	normalizedRole: string,
): Promise<ApplicationRow | null> {
	return db
		.prepare(
			`SELECT * FROM applications
			 WHERE normalized_company = ? AND normalized_role = ?
			 ORDER BY last_email_at DESC
			 LIMIT 1`,
		)
		.bind(normalizedCompany, normalizedRole)
		.first<ApplicationRow>();
}

export async function findApplicationsByCompany(
	db: D1Database,
	normalizedCompany: string,
): Promise<ApplicationRow[]> {
	const res = await db
		.prepare(
			`SELECT * FROM applications
			 WHERE normalized_company = ?
			 ORDER BY last_email_at DESC`,
		)
		.bind(normalizedCompany)
		.all<ApplicationRow>();
	return res.results;
}

export async function getApplicationById(
	db: D1Database,
	id: string,
): Promise<ApplicationRow | null> {
	return db
		.prepare("SELECT * FROM applications WHERE id = ? LIMIT 1")
		.bind(id)
		.first<ApplicationRow>();
}

export async function deleteApplicationAndMarkNotJob(db: D1Database, id: string): Promise<boolean> {
	const existing = await getApplicationById(db, id);
	if (!existing) {
		return false;
	}
	await db.batch([
		db
			.prepare(
				"UPDATE processed_emails SET disposition = 'not_job', application_id = NULL WHERE application_id = ?",
			)
			.bind(id),
		db.prepare("DELETE FROM applications WHERE id = ?").bind(id),
	]);
	return true;
}

export type InsertApplicationInput = Omit<
	ApplicationRow,
	"created_at" | "updated_at" | "sheet_row_dirty" | "user_notes"
> & {
	user_notes?: string | null;
};

export async function insertApplication(
	db: D1Database,
	app: InsertApplicationInput,
): Promise<ApplicationRow> {
	const now = new Date().toISOString();
	const userNotes = app.user_notes ?? null;
	await db
		.prepare(
			`INSERT INTO applications (
				id, company, normalized_company, role, normalized_role,
				status, applied_date, last_updated, last_email_at,
				source_ats, location, contact, ai_summary, user_notes,
				gmail_thread_id, gmail_link, confidence, sheet_row_dirty,
				created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
		)
		.bind(
			app.id,
			app.company,
			app.normalized_company,
			app.role,
			app.normalized_role,
			app.status,
			app.applied_date,
			app.last_updated,
			app.last_email_at,
			app.source_ats,
			app.location,
			app.contact,
			app.ai_summary,
			userNotes,
			app.gmail_thread_id,
			app.gmail_link,
			app.confidence,
			now,
			now,
		)
		.run();

	return {
		...app,
		user_notes: userNotes,
		sheet_row_dirty: 1,
		created_at: now,
		updated_at: now,
	};
}

export async function updateApplication(
	db: D1Database,
	id: string,
	patch: Partial<Omit<ApplicationRow, "id" | "created_at" | "updated_at" | "sheet_row_dirty">>,
): Promise<void> {
	const assignments: string[] = ["sheet_row_dirty = 1", "updated_at = ?"];
	const now = new Date().toISOString();
	const values: unknown[] = [now];

	const keys: ReadonlyArray<keyof typeof patch> = [
		"company",
		"normalized_company",
		"role",
		"normalized_role",
		"status",
		"applied_date",
		"last_updated",
		"last_email_at",
		"source_ats",
		"location",
		"contact",
		"ai_summary",
		"user_notes",
		"gmail_thread_id",
		"gmail_link",
		"confidence",
	];

	for (const key of keys) {
		if (key in patch && patch[key] !== undefined) {
			assignments.push(`${key} = ?`);
			values.push(patch[key]);
		}
	}

	values.push(id);
	await db
		.prepare(`UPDATE applications SET ${assignments.join(", ")} WHERE id = ?`)
		.bind(...values)
		.run();
}

export async function saveApplicationNotesFromSheet(
	db: D1Database,
	id: string,
	userNotes: string | null,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare("UPDATE applications SET user_notes = ?, updated_at = ? WHERE id = ?")
		.bind(userNotes, now, id)
		.run();
}

export async function listApplications(db: D1Database): Promise<ApplicationRow[]> {
	const res = await db
		.prepare("SELECT * FROM applications ORDER BY applied_date DESC, last_email_at DESC")
		.all<ApplicationRow>();
	return res.results;
}

export async function listDirtyApplications(db: D1Database): Promise<ApplicationRow[]> {
	const res = await db
		.prepare("SELECT * FROM applications WHERE sheet_row_dirty = 1 ORDER BY applied_date ASC")
		.all<ApplicationRow>();
	return res.results;
}

export async function markApplicationsSynced(db: D1Database, ids: string[]): Promise<void> {
	if (ids.length === 0) {
		return;
	}
	const chunkSize = 80;
	for (let i = 0; i < ids.length; i += chunkSize) {
		const slice = ids.slice(i, i + chunkSize);
		const placeholders = slice.map(() => "?").join(", ");
		await db
			.prepare(`UPDATE applications SET sheet_row_dirty = 0 WHERE id IN (${placeholders})`)
			.bind(...slice)
			.run();
	}
}

export async function insertNeedsReview(
	db: D1Database,
	item: Omit<NeedsReviewRow, "created_at" | "resolution" | "resolved_application_id">,
): Promise<void> {
	const now = new Date().toISOString();
	await db
		.prepare(
			`INSERT INTO needs_review (
				id, gmail_message_id, gmail_thread_id, direction, email_date,
				sender, subject, reason, suggested_company, suggested_role,
				suggested_status, ai_summary, confidence, gmail_link,
				resolution, resolved_application_id, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?)
			ON CONFLICT(gmail_message_id) DO NOTHING`,
		)
		.bind(
			item.id,
			item.gmail_message_id,
			item.gmail_thread_id,
			item.direction,
			item.email_date,
			item.sender,
			item.subject,
			item.reason,
			item.suggested_company,
			item.suggested_role,
			item.suggested_status,
			item.ai_summary,
			item.confidence,
			item.gmail_link,
			now,
		)
		.run();
}

export async function listPendingNeedsReview(db: D1Database): Promise<NeedsReviewRow[]> {
	const res = await db
		.prepare(
			`SELECT * FROM needs_review
			 WHERE resolution = 'pending'
			 ORDER BY email_date DESC`,
		)
		.all<NeedsReviewRow>();
	return res.results;
}

export async function getNeedsReviewById(
	db: D1Database,
	id: string,
): Promise<NeedsReviewRow | null> {
	return db
		.prepare("SELECT * FROM needs_review WHERE id = ? LIMIT 1")
		.bind(id)
		.first<NeedsReviewRow>();
}

export async function resolveNeedsReview(
	db: D1Database,
	id: string,
	resolution: "approved" | "dismissed",
	applicationId: string | null = null,
): Promise<void> {
	await db
		.prepare(
			`UPDATE needs_review
			 SET resolution = ?, resolved_application_id = ?
			 WHERE id = ?`,
		)
		.bind(resolution, applicationId, id)
		.run();
}

export interface DashboardStats {
	totalApplications: number;
	statusCounts: Record<ApplicationStatus, number>;
	pendingNeedsReview: number;
	pendingAiQueue: number;
	totalProcessedEmails: number;
	neuronUsageToday: DailyNeuronUsageRow;
}

export async function getDashboardStats(db: D1Database, utcDate: string): Promise<DashboardStats> {
	const [statusRows, reviewRow, queueRow, processedRow, neuronUsage] = await Promise.all([
		db
			.prepare("SELECT status, COUNT(*) as cnt FROM applications GROUP BY status")
			.all<{ status: ApplicationStatus; cnt: number }>(),
		db
			.prepare("SELECT COUNT(*) as cnt FROM needs_review WHERE resolution = 'pending'")
			.first<{ cnt: number }>(),
		db
			.prepare("SELECT COUNT(*) as cnt FROM processed_emails WHERE disposition = 'pending_ai'")
			.first<{ cnt: number }>(),
		db.prepare("SELECT COUNT(*) as cnt FROM processed_emails").first<{ cnt: number }>(),
		getDailyNeuronUsage(db, utcDate),
	]);

	const statusCounts: Record<ApplicationStatus, number> = {
		Applied: 0,
		Assessment: 0,
		Interviewing: 0,
		Offer: 0,
		Rejected: 0,
		Withdrawn: 0,
	};

	let totalApplications = 0;
	for (const row of statusRows.results) {
		if (row.status in statusCounts) {
			statusCounts[row.status] = row.cnt;
			totalApplications += row.cnt;
		}
	}

	return {
		totalApplications,
		statusCounts,
		pendingNeedsReview: reviewRow?.cnt ?? 0,
		pendingAiQueue: queueRow?.cnt ?? 0,
		totalProcessedEmails: processedRow?.cnt ?? 0,
		neuronUsageToday: neuronUsage,
	};
}
