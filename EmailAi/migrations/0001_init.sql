CREATE TABLE IF NOT EXISTS app_settings (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	owner_email TEXT,
	encrypted_refresh_token TEXT,
	encrypted_access_token TEXT,
	access_token_expires_at INTEGER,
	gmail_history_id TEXT,
	backfill_days INTEGER NOT NULL DEFAULT 60,
	backfill_completed INTEGER NOT NULL DEFAULT 0,
	backfill_page_token TEXT,
	spreadsheet_id TEXT,
	spreadsheet_url TEXT,
	last_sync_at TEXT,
	last_sync_status TEXT NOT NULL DEFAULT 'idle',
	last_sync_error TEXT,
	sync_started_at TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
	id TEXT PRIMARY KEY,
	company TEXT NOT NULL,
	normalized_company TEXT NOT NULL,
	role TEXT NOT NULL,
	normalized_role TEXT NOT NULL,
	status TEXT NOT NULL,
	applied_date TEXT NOT NULL,
	last_updated TEXT NOT NULL,
	last_email_at TEXT NOT NULL,
	source_ats TEXT,
	location TEXT,
	contact TEXT,
	ai_summary TEXT,
	gmail_thread_id TEXT,
	gmail_link TEXT,
	confidence REAL NOT NULL DEFAULT 1.0,
	sheet_row_dirty INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_applications_thread
	ON applications (gmail_thread_id);

CREATE INDEX IF NOT EXISTS idx_applications_company_role
	ON applications (normalized_company, normalized_role);

CREATE INDEX IF NOT EXISTS idx_applications_last_email
	ON applications (last_email_at DESC);

CREATE TABLE IF NOT EXISTS needs_review (
	id TEXT PRIMARY KEY,
	gmail_message_id TEXT NOT NULL UNIQUE,
	gmail_thread_id TEXT NOT NULL,
	direction TEXT NOT NULL,
	email_date TEXT NOT NULL,
	sender TEXT NOT NULL,
	subject TEXT NOT NULL,
	reason TEXT NOT NULL,
	suggested_company TEXT,
	suggested_role TEXT,
	suggested_status TEXT,
	ai_summary TEXT,
	confidence REAL,
	gmail_link TEXT NOT NULL,
	resolution TEXT NOT NULL DEFAULT 'pending',
	resolved_application_id TEXT,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_needs_review_resolution
	ON needs_review (resolution, email_date DESC);

CREATE TABLE IF NOT EXISTS processed_emails (
	gmail_message_id TEXT PRIMARY KEY,
	gmail_thread_id TEXT NOT NULL,
	direction TEXT NOT NULL,
	email_date TEXT NOT NULL,
	sender TEXT,
	subject TEXT,
	disposition TEXT NOT NULL,
	application_id TEXT,
	raw_snippet TEXT,
	neurons_estimated REAL NOT NULL DEFAULT 0,
	processed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_processed_emails_disposition
	ON processed_emails (disposition, email_date DESC);

CREATE TABLE IF NOT EXISTS daily_neuron_usage (
	utc_date TEXT PRIMARY KEY,
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	estimated_neurons REAL NOT NULL DEFAULT 0,
	ai_calls INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL
);
