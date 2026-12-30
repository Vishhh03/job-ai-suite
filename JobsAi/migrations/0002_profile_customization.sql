ALTER TABLE app_settings ADD COLUMN max_exp_years INTEGER NOT NULL DEFAULT 3;

ALTER TABLE app_settings ADD COLUMN strict_india_eligibility INTEGER NOT NULL DEFAULT 1;
