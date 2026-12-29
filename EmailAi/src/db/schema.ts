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

	const [settingsCols, neuronCols] = await Promise.all([
		getColumnNames(db, "app_settings"),
		getColumnNames(db, "daily_neuron_usage"),
	]);

	const alterStatements: string[] = [];
	if (!settingsCols.has("encrypted_cf_api_token")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN encrypted_cf_api_token TEXT");
	}
	if (!settingsCols.has("cf_account_id")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN cf_account_id TEXT");
	}
	if (!neuronCols.has("actual_neurons")) {
		alterStatements.push("ALTER TABLE daily_neuron_usage ADD COLUMN actual_neurons REAL");
	}
	if (!neuronCols.has("actual_synced_at")) {
		alterStatements.push("ALTER TABLE daily_neuron_usage ADD COLUMN actual_synced_at TEXT");
	}

	if (alterStatements.length > 0) {
		await db.batch(alterStatements.map((stmt) => db.prepare(stmt)));
	}
}
