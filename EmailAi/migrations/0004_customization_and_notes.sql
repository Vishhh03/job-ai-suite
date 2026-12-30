ALTER TABLE applications ADD COLUMN user_notes TEXT;

ALTER TABLE app_settings ADD COLUMN gmail_account_index INTEGER NOT NULL DEFAULT 0;

ALTER TABLE app_settings ADD COLUMN confidence_threshold REAL NOT NULL DEFAULT 0.7;

ALTER TABLE app_settings ADD COLUMN ignored_senders TEXT;
