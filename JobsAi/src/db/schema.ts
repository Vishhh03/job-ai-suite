import initSql from "../../migrations/0001_init.sql?raw";
import { DEFAULT_SOURCES } from "./seedSources.ts";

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
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'daily_usage' LIMIT 1")
		.first<{ name: string }>();

	if (!existing) {
		const statements = splitSqlStatements(initSql);
		await db.batch(statements.map((stmt) => db.prepare(stmt)));
	}

	const [settingsCols, usageCols] = await Promise.all([
		getColumnNames(db, "app_settings"),
		getColumnNames(db, "daily_usage"),
	]);

	const alterStatements: string[] = [];
	if (!settingsCols.has("cf_account_id")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN cf_account_id TEXT");
	}
	if (!settingsCols.has("encrypted_cf_api_token")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN encrypted_cf_api_token TEXT");
	}
	if (!settingsCols.has("max_exp_years")) {
		alterStatements.push(
			"ALTER TABLE app_settings ADD COLUMN max_exp_years INTEGER NOT NULL DEFAULT 3",
		);
	}
	if (!settingsCols.has("strict_india_eligibility")) {
		alterStatements.push(
			"ALTER TABLE app_settings ADD COLUMN strict_india_eligibility INTEGER NOT NULL DEFAULT 1",
		);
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
	if (!settingsCols.has("ai_decision_model")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ai_decision_model TEXT");
	}
	if (!settingsCols.has("ai_extract_model")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ai_extract_model TEXT");
	}
	if (!settingsCols.has("ai_fallback_model")) {
		alterStatements.push("ALTER TABLE app_settings ADD COLUMN ai_fallback_model TEXT");
	}
	if (!usageCols.has("actual_neurons")) {
		alterStatements.push("ALTER TABLE daily_usage ADD COLUMN actual_neurons REAL");
	}
	if (!usageCols.has("actual_synced_at")) {
		alterStatements.push("ALTER TABLE daily_usage ADD COLUMN actual_synced_at TEXT");
	}

	if (alterStatements.length > 0) {
		await db.batch(alterStatements.map((stmt) => db.prepare(stmt)));
	}

	const now = new Date().toISOString();
	const seedStatements = [
		db
			.prepare(
				`INSERT OR IGNORE INTO app_settings (
					id, last_run_status, include_stretch_by_default, default_region_filter, created_at, updated_at
				) VALUES (1, 'idle', 1, 'INDIA_REMOTE', ?, ?)`,
			)
			.bind(now, now),
		...DEFAULT_SOURCES.map((src) =>
			db
				.prepare(
					`INSERT OR IGNORE INTO sources (
						id, name, company, adapter_type, source_url, config_json, enabled, priority,
						crawl_interval_minutes, last_status, jobs_found_last_run, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'idle', 0, ?, ?)`,
				)
				.bind(
					src.id,
					src.name,
					src.company,
					src.adapter_type,
					src.source_url,
					src.config_json,
					src.priority,
					src.crawl_interval_minutes,
					now,
					now,
				),
		),
	];

	await db.batch(seedStatements);
}
