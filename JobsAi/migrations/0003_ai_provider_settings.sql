ALTER TABLE app_settings ADD COLUMN ai_provider TEXT NOT NULL DEFAULT 'workers-ai';

ALTER TABLE app_settings ADD COLUMN ai_base_url TEXT;

ALTER TABLE app_settings ADD COLUMN encrypted_ai_api_key TEXT;

ALTER TABLE app_settings ADD COLUMN ai_decision_model TEXT;

ALTER TABLE app_settings ADD COLUMN ai_extract_model TEXT;

ALTER TABLE app_settings ADD COLUMN ai_fallback_model TEXT;
