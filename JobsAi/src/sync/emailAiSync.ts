import { normalizeCompanyName, normalizeRoleTitle } from "../scrapers/textUtils.ts";
import { logWarn } from "../utils/logger.ts";

export interface EmailAiApplicationSummary {
	company: string;
	normalized_company: string;
	role: string;
	normalized_role: string;
	status: string;
	applied_date: string;
}

export interface EmailAiSyncResult {
	checkedApps: number;
	checkedJobs: number;
	markedApplied: number;
	matchedTitles: string[];
}

const ROLE_NOISE_TOKENS = new Set([
	"0",
	"1",
	"2",
	"3",
	"4",
	"years",
	"year",
	"yrs",
	"yr",
	"full",
	"time",
	"india",
	"remote",
	"hybrid",
	"onsite",
	"level",
	"bangalore",
	"bengaluru",
	"chennai",
	"hyderabad",
	"pune",
	"mumbai",
]);

function normalizeRoleTokens(title: string): string[] {
	const expanded = title
		.replace(/\bjr\.?\b/gi, "junior")
		.replace(/\bsr\.?\b/gi, "senior")
		.replace(/\bl\b/gi, "i");
	const base = normalizeRoleTitle(expanded);
	return base
		.split(/\s+/)
		.map((t) => t.trim())
		.filter((t) => t.length > 0 && !ROLE_NOISE_TOKENS.has(t));
}

function companiesMatch(jobCompany: string, appCompany: string, appNormCompany: string): boolean {
	const jc = normalizeCompanyName(jobCompany);
	const ac = normalizeCompanyName(appNormCompany || appCompany);
	if (!jc || !ac) return false;
	if (jc === ac) return true;

	const shorter = jc.length <= ac.length ? jc : ac;
	const longer = jc.length > ac.length ? jc : ac;
	if (shorter.length < 4) return false;

	const escaped = shorter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(longer);
}

/**
 * Matches a JobsAi job row against an EmailAi tracked application with high
 * precision so team-specific roles at the same company do not cross-collide.
 */
export function doesEmailAppMatchJob(
	job: { company: string; title: string },
	app: Pick<
		EmailAiApplicationSummary,
		"company" | "normalized_company" | "role" | "normalized_role"
	>,
): boolean {
	if (!companiesMatch(job.company, app.company, app.normalized_company)) {
		return false;
	}

	const jobTokens = normalizeRoleTokens(job.title);
	const appTokens = normalizeRoleTokens(app.role || app.normalized_role);
	if (jobTokens.length === 0 || appTokens.length === 0) {
		return false;
	}

	if (jobTokens.join(" ") === appTokens.join(" ")) {
		return true;
	}

	const jobSet = new Set(jobTokens);
	const appSet = new Set(appTokens);
	let overlap = 0;
	for (const tok of jobSet) {
		if (appSet.has(tok)) overlap++;
	}

	const unionSize = new Set([...jobSet, ...appSet]).size;
	const jaccard = unionSize > 0 ? overlap / unionSize : 0;
	return overlap >= 2 && jaccard >= 0.75;
}

/**
 * Reads tracked applications from EmailAi D1 (read-only) and promotes any
 * matching active JobsAi postings to status = 'applied'.
 */
export async function syncAppliedFromEmailAi(
	jobsDb: D1Database,
	emailAiDb?: D1Database | null,
): Promise<EmailAiSyncResult> {
	if (!emailAiDb) {
		return { checkedApps: 0, checkedJobs: 0, markedApplied: 0, matchedTitles: [] };
	}

	let apps: EmailAiApplicationSummary[] = [];
	try {
		const res = await emailAiDb
			.prepare(
				`SELECT company, normalized_company, role, normalized_role, status, applied_date
				 FROM applications
				 WHERE status IS NOT NULL AND TRIM(status) != ''`,
			)
			.all<EmailAiApplicationSummary>();
		apps = res.results;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (!msg.includes("no such table")) {
			logWarn("Could not read EmailAi applications table; skipping applied sync", { error: msg });
		}
		return { checkedApps: 0, checkedJobs: 0, markedApplied: 0, matchedTitles: [] };
	}

	if (apps.length === 0) {
		return { checkedApps: 0, checkedJobs: 0, markedApplied: 0, matchedTitles: [] };
	}

	const activeRes = await jobsDb
		.prepare("SELECT id, company, title FROM jobs WHERE status = 'active' AND region_tag != 'US'")
		.all<{ id: string; company: string; title: string }>();
	const activeJobs = activeRes.results;
	if (activeJobs.length === 0) {
		return { checkedApps: apps.length, checkedJobs: 0, markedApplied: 0, matchedTitles: [] };
	}

	const matchedJobs = activeJobs.filter((job) =>
		apps.some((app) => doesEmailAppMatchJob(job, app)),
	);
	if (matchedJobs.length === 0) {
		return {
			checkedApps: apps.length,
			checkedJobs: activeJobs.length,
			markedApplied: 0,
			matchedTitles: [],
		};
	}

	const now = new Date().toISOString();
	for (let i = 0; i < matchedJobs.length; i += 50) {
		const chunk = matchedJobs.slice(i, i + 50);
		await jobsDb.batch(
			chunk.map((job) =>
				jobsDb
					.prepare(
						"UPDATE jobs SET status = 'applied', updated_at = ? WHERE id = ? AND status = 'active'",
					)
					.bind(now, job.id),
			),
		);
	}

	return {
		checkedApps: apps.length,
		checkedJobs: activeJobs.length,
		markedApplied: matchedJobs.length,
		matchedTitles: matchedJobs.map((j) => `${j.company} — ${j.title}`),
	};
}
