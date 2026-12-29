import initSql from "../../migrations/0001_init.sql?raw";
import { DEFAULT_SOURCES } from "./seedSources.ts";

function splitSqlStatements(sql: string): string[] {
	return sql
		.split(";")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

export async function ensureSchema(db: D1Database): Promise<void> {
	const existing = await db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'daily_usage' LIMIT 1")
		.first<{ name: string }>();

	if (!existing) {
		const statements = splitSqlStatements(initSql);
		await db.batch(statements.map((stmt) => db.prepare(stmt)));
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
