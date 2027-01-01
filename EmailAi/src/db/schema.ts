import initSql from "../../migrations/0001_init.sql?raw";

function splitSqlStatements(sql: string): string[] {
	return sql
		.split(";")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

async function getColumnNames(db: D1Database, table: string): Promise<Set<string>> {
	const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
	return new Set(info.results.map((row) => row.name));
}

export async function ensureSchema(db: D1Database): Promise<void> {
	const existing = await db
		.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'daily_neuron_usage' LIMIT 1",
		)
		.first<{ name: string }>();

	if (!existing) {
		const statements = splitSqlStatements(initSql);
		await db.batch(statements.map((stmt) => db.prepare(stmt)));
	}

	const [settingsCols, neuronCols, appCols] = await Promise.all([
		getColumnNames(db, "app_settings"),
		getColumnNames(db, "daily_neuron_usage"),
		getColumnNames(db, "applications"),
	]);

	const alterStatements: string[] = [];
	if (!settingsCols.has("encrypted_cf_api_token")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN encrypted_cf_api_token TEXT");
	}
	if (!settingsCols.has("cf_account_id")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN cf_account_id TEXT");
	}
	if (!settingsCols.has("gmail_account_index")) {
		alterStatements.push(
			"ALTER TABLE app_settings ADD COLUMN gmail_account_index INTEGER NOT NULL DEFAULT 0",
		);
	}
	if (!settingsCols.has("confidence_threshold")) {
		alterStatements.push(
			"ALTER TABLE app_settings ADD COLUMN confidence_threshold REAL NOT NULL DEFAULT 0.7",
		);
	}
	if (!settingsCols.has("ignored_senders")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ignored_senders TEXT");
	}
	if (!settingsCols.has("ai_provider")) {
		alterStatements.push(
			"ALTER TABLE app_settings ADD COLUMN ai_provider TEXT NOT NULL DEFAULT 'workers-ai'",
		);
	}
	if (!settingsCols.has("ai_base_url")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ai_base_url TEXT");
	}
	if (!settingsCols.has("encrypted_ai_api_key")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN encrypted_ai_api_key TEXT");
	}
	if (!settingsCols.has("ai_primary_model")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ai_primary_model TEXT");
	}
	if (!settingsCols.has("ai_fallback_model")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ai_fallback_model TEXT");
	}
	if (!neuronCols.has("actual_neurons")) {
		alterStatements.push("ALTER TABLE daily_neuron_usage ADD COLUMN actual_neurons REAL");
	}
	if (!neuronCols.has("actual_synced_at")) {
		alterStatements.push("ALTER TABLE daily_neuron_usage ADD COLUMN actual_synced_at TEXT");
	}
	if (!appCols.has("user_notes")) {
		alterStatements.push("ALTER TABLE applications ADD COLUMN user_notes TEXT");
	}

	if (alterStatements.length > 0) {
		await db.batch(alterStatements.map((stmt) => db.prepare(stmt)));
	}
}
