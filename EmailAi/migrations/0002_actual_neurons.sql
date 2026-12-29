ALTER TABLE app_settings ADD COLUMN encrypted_cf_api_token TEXT;

ALTER TABLE daily_neuron_usage ADD COLUMN actual_neurons REAL;

ALTER TABLE daily_neuron_usage ADD COLUMN actual_synced_at TEXT;
