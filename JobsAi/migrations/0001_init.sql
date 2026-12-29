CREATE TABLE IF NOT EXISTS app_settings (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	owner_email TEXT,
	last_run_at TEXT,
	last_run_status TEXT NOT NULL DEFAULT 'idle',
	last_run_error TEXT,
	active_workflow_id TEXT,
	run_started_at TEXT,
	cf_account_id TEXT,
	encrypted_cf_api_token TEXT,
	include_stretch_by_default INTEGER NOT NULL DEFAULT 1,
	default_region_filter TEXT NOT NULL DEFAULT 'INDIA_REMOTE',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	company TEXT,
	adapter_type TEXT NOT NULL,
	source_url TEXT NOT NULL,
	config_json TEXT,
	enabled INTEGER NOT NULL DEFAULT 1,
	priority INTEGER NOT NULL DEFAULT 50,
	crawl_interval_minutes INTEGER NOT NULL DEFAULT 1380,
	last_crawled_at TEXT,
	last_status TEXT NOT NULL DEFAULT 'idle',
	last_error TEXT,
	jobs_found_last_run INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sources_enabled_priority
	ON sources (enabled, priority ASC, last_crawled_at ASC);

CREATE TABLE IF NOT EXISTS seen_postings (
	source_id TEXT NOT NULL,
	external_id TEXT NOT NULL,
	content_hash TEXT NOT NULL,
	dedup_fingerprint TEXT NOT NULL,
	title TEXT NOT NULL,
	company TEXT NOT NULL,
	disposition TEXT NOT NULL,
	exp_min_years REAL,
	exp_max_years REAL,
	decision_reason TEXT,
	neurons_estimated REAL NOT NULL DEFAULT 0,
	first_seen_at TEXT NOT NULL,
	last_seen_at TEXT NOT NULL,
	PRIMARY KEY (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_seen_postings_fingerprint
	ON seen_postings (dedup_fingerprint);

CREATE INDEX IF NOT EXISTS idx_seen_postings_disposition
	ON seen_postings (disposition, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS scrape_candidates (
	id TEXT PRIMARY KEY,
	source_id TEXT NOT NULL,
	external_id TEXT NOT NULL,
	content_hash TEXT NOT NULL,
	dedup_fingerprint TEXT NOT NULL,
	company TEXT NOT NULL,
	raw_title TEXT NOT NULL,
	raw_location TEXT NOT NULL,
	job_url TEXT NOT NULL,
	apply_url TEXT NOT NULL,
	published_at TEXT,
	salary_raw TEXT,
	compressed_text TEXT NOT NULL,
	regex_exp_hint TEXT,
	stage TEXT NOT NULL DEFAULT 'pending_decision',
	attempts INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_scrape_candidates_stage
	ON scrape_candidates (stage, created_at ASC);

CREATE TABLE IF NOT EXISTS jobs (
	id TEXT PRIMARY KEY,
	source_id TEXT NOT NULL,
	external_id TEXT NOT NULL,
	dedup_fingerprint TEXT NOT NULL UNIQUE,
	company TEXT NOT NULL,
	title TEXT NOT NULL,
	role_category TEXT NOT NULL,
	experience_label TEXT NOT NULL,
	exp_min_years REAL,
	exp_max_years REAL,
	exp_clarity TEXT NOT NULL DEFAULT 'explicit',
	is_stretch INTEGER NOT NULL DEFAULT 0,
	location TEXT NOT NULL,
	region_tag TEXT NOT NULL,
	is_india_or_remote INTEGER NOT NULL DEFAULT 0,
	work_mode TEXT NOT NULL DEFAULT 'Unspecified',
	tech_stack_json TEXT NOT NULL DEFAULT '[]',
	salary_text TEXT,
	ai_summary TEXT NOT NULL DEFAULT '',
	evidence_quote TEXT,
	job_url TEXT NOT NULL,
	apply_url TEXT NOT NULL,
	source_name TEXT NOT NULL,
	confidence REAL NOT NULL DEFAULT 0.8,
	decision_model TEXT,
	extract_model TEXT,
	status TEXT NOT NULL DEFAULT 'active',
	posted_at TEXT,
	first_seen_at TEXT NOT NULL,
	last_seen_at TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_status_region_posted
	ON jobs (status, is_india_or_remote DESC, is_stretch ASC, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_jobs_source_status
	ON jobs (source_id, status, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS scrape_runs (
	id TEXT PRIMARY KEY,
	trigger_type TEXT NOT NULL,
	workflow_id TEXT,
	status TEXT NOT NULL,
	sources_crawled INTEGER NOT NULL DEFAULT 0,
	raw_fetched INTEGER NOT NULL DEFAULT 0,
	unchanged_skipped INTEGER NOT NULL DEFAULT 0,
	prefilter_dropped INTEGER NOT NULL DEFAULT 0,
	ai_decided INTEGER NOT NULL DEFAULT 0,
	ai_accepted INTEGER NOT NULL DEFAULT 0,
	jobs_upserted INTEGER NOT NULL DEFAULT 0,
	neurons_estimated REAL NOT NULL DEFAULT 0,
	browser_ms_used INTEGER NOT NULL DEFAULT 0,
	error_summary TEXT,
	started_at TEXT NOT NULL,
	finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_scrape_runs_started
	ON scrape_runs (started_at DESC);

CREATE TABLE IF NOT EXISTS daily_usage (
	utc_date TEXT PRIMARY KEY,
	decision_calls INTEGER NOT NULL DEFAULT 0,
	extract_calls INTEGER NOT NULL DEFAULT 0,
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	estimated_neurons REAL NOT NULL DEFAULT 0,
	browser_ms_used INTEGER NOT NULL DEFAULT 0,
	actual_neurons REAL,
	actual_synced_at TEXT,
	updated_at TEXT NOT NULL
);
