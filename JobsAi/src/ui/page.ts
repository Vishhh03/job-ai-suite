import type { AiKeySource } from "../ai/providers.ts";
import type { DashboardMetrics } from "../db/repository.ts";
import {
	ADAPTER_TYPES,
	BUILTIN_AI_PROVIDERS,
	ROLE_CATEGORIES,
	type AppSettingsRow,
	type BuiltinAiProviderId,
	type JobRow,
	type ScrapeRunRow,
	type SourceRow,
} from "../types.ts";
import { CLIENT_SCRIPT, POPOVER_POLYFILL_SCRIPT, THEME_INIT_SCRIPT } from "./client.ts";
import { BASE_STYLES } from "./styles.ts";

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function safeExternalUrl(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return null;
}

function companyInitials(company: string): string {
	const parts = company
		.trim()
		.split(/\s+/)
		.filter((p) => p.length > 0);
	if (parts.length === 0) return "?";
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[1][0]).toUpperCase();
}

function parseTechStack(json: string): string[] {
	try {
		const parsed = JSON.parse(json) as unknown;
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
	} catch {
		return [];
	}
}

function parseSourceConfig(json: string | null): { slug?: string; careersHome?: string } {
	if (!json) return {};
	try {
		const parsed = JSON.parse(json) as unknown;
		if (!parsed || typeof parsed !== "object") return {};
		const obj = parsed as Record<string, unknown>;
		return {
			slug: typeof obj.slug === "string" ? obj.slug : undefined,
			careersHome: typeof obj.careersHome === "string" ? obj.careersHome : undefined,
		};
	} catch {
		return {};
	}
}

function extractSlugFromUrl(src: SourceRow): string | null {
	const cfg = parseSourceConfig(src.config_json);
	if (cfg.slug) return cfg.slug;
	if (src.adapter_type === "ashby") {
		const m = /api\.ashbyhq\.com\/posting-api\/job-board\/([^/?#]+)/i.exec(src.source_url);
		return m?.[1] ?? null;
	}
	if (src.adapter_type === "greenhouse") {
		const m = /boards-api\.greenhouse\.io\/v1\/boards\/([^/?#]+)/i.exec(src.source_url);
		return m?.[1] ?? null;
	}
	if (src.adapter_type === "lever") {
		const m = /api\.lever\.co\/v0\/postings\/([^/?#]+)/i.exec(src.source_url);
		return m?.[1] ?? null;
	}
	return null;
}

function resolveSourceCareerUrl(src: SourceRow): string | null {
	const cfg = parseSourceConfig(src.config_json);
	const explicit = safeExternalUrl(cfg.careersHome);
	if (explicit) return explicit;
	const slug = extractSlugFromUrl(src);
	switch (src.adapter_type) {
		case "ashby":
			return slug ? `https://jobs.ashbyhq.com/${slug}` : null;
		case "greenhouse":
			return slug ? `https://job-boards.greenhouse.io/${slug}` : null;
		case "lever":
			return slug ? `https://jobs.lever.co/${slug}` : null;
		case "remoteok":
			return "https://remoteok.com/remote-dev-jobs";
		case "remotive":
			return "https://remotive.com/remote-jobs/software-development";
		case "himalayas":
			return "https://himalayas.app/jobs";
		case "jobicy":
			return "https://jobicy.com/jobs";
		case "wwr_rss":
			return safeExternalUrl(src.source_url.replace(/\.rss(?:\?.*)?$/i, ""));
		case "hn_algolia":
			return "https://news.ycombinator.com/submitted?id=whoishiring";
		case "html_jsonld":
		case "browser_markdown":
			return safeExternalUrl(src.source_url);
		default:
			return null;
	}
}

function formatDisplayUrl(raw: string): string {
	return raw.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "");
}

const BRAND_ICON_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
	<rect x="3" y="6" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.75"/>
	<path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6" stroke="currentColor" stroke-width="1.75"/>
	<path d="M3 11.5h18" stroke="currentColor" stroke-width="1.5"/>
</svg>`;

const ICON_EXTERNAL = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M6.25 3.5H3.5C2.95 3.5 2.5 3.95 2.5 4.5V12.5C2.5 13.05 2.95 13.5 3.5 13.5H11.5C12.05 13.5 12.5 13.05 12.5 12.5V9.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
	<path d="M9.5 2.5H13.5V6.5M13.25 2.75L7.5 8.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const ICON_MENU = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M2.5 4.25H13.5M2.5 8H13.5M2.5 11.75H13.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

const ICON_MOON = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M13.2 9.9A5.5 5.5 0 0 1 6.1 2.8a5.6 5.6 0 1 0 7.1 7.1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
</svg>`;

const ICON_SUN = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<circle cx="8" cy="8" r="2.75" stroke="currentColor" stroke-width="1.4"/>
	<path d="M8 1.75V3M8 13V14.25M1.75 8H3M13 8H14.25M3.6 3.6L4.5 4.5M11.5 11.5L12.4 12.4M12.4 3.6L11.5 4.5M4.5 11.5L3.6 12.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
</svg>`;

const ICON_SORT = `<svg class="sort-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path class="sort-up" d="M4.75 6.25L8 3L11.25 6.25" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
	<path class="sort-down" d="M4.75 9.75L8 13L11.25 9.75" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const ICON_CHECK_CIRCLE = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.5"/>
	<path d="M5.2 8.1L7.1 10L10.8 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const ICON_CLOCK = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.5"/>
	<path d="M8 4.75V8.25L10.25 9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const ICON_ALERT = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M8 2.25L14.25 13.25H1.75L8 2.25Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
	<path d="M8 6.25V9.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
	<circle cx="8" cy="11.4" r="0.75" fill="currentColor"/>
</svg>`;

const ICON_BOOKMARK = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M4 2.5H12C12.28 2.5 12.5 2.72 12.5 3V13.5L8 10.6L3.5 13.5V3C3.5 2.72 3.72 2.5 4 2.5Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
</svg>`;

function renderNotice(notice?: { type: "ok" | "err" | "warn"; text: string } | null): string {
	if (!notice) return "";
	const icon =
		notice.type === "ok" ? ICON_CHECK_CIRCLE : notice.type === "warn" ? ICON_CLOCK : ICON_ALERT;
	const roleAttr = notice.type === "err" ? ' role="alert"' : ' role="status"';
	return `<div class="alert alert-${notice.type}"${roleAttr}>
		<span class="alert-icon">${icon}</span>
		<div class="alert-body">${escapeHtml(notice.text)}</div>
		<button type="button" class="alert-close" aria-label="Dismiss notification">&times;</button>
	</div>`;
}

function renderThemeButton(className: string): string {
	return `<button id="theme-toggle" class="${className}" type="button">
		<span class="when-light">${ICON_MOON}<span>Dark theme</span></span>
		<span class="when-dark">${ICON_SUN}<span>Light theme</span></span>
	</button>`;
}

function runStatusMeta(status: AppSettingsRow["last_run_status"]): { label: string; cls: string } {
	switch (status) {
		case "ok":
			return { label: "Healthy", cls: "badge-ok" };
		case "running":
			return { label: "Running", cls: "badge-info" };
		case "partial_budget":
			return { label: "Neuron Cap Paused", cls: "badge-warn" };
		case "error":
			return { label: "Error", cls: "badge-err" };
		default:
			return { label: "Ready", cls: "badge-neutral" };
	}
}

export function renderJobsBoardPage(input: {
	isAdmin: boolean;
	adminEmail: string | null;
	authConfigured: boolean;
	settings: AppSettingsRow;
	metrics: DashboardMetrics;
	jobs: JobRow[];
	sources: SourceRow[];
	recentRuns: ScrapeRunRow[];
	dailyNeuronSoftLimit: number;
	dailyBrowserMsSoftLimit: number;
	cfAccountId?: string;
	cfTokenSource?: "env" | "settings" | null;
	aiProvider?: BuiltinAiProviderId;
	aiBaseUrl?: string;
	aiDecisionModel?: string;
	aiExtractModel?: string;
	aiFallbackModel?: string;
	aiKeySource?: AiKeySource;
	notice?: { type: "ok" | "err" | "warn"; text: string } | null;
}): string {
	const {
		isAdmin,
		adminEmail,
		authConfigured,
		settings,
		metrics,
		jobs,
		sources,
		recentRuns,
		dailyNeuronSoftLimit,
		dailyBrowserMsSoftLimit,
		cfAccountId = "",
		cfTokenSource = null,
		aiProvider = "workers-ai",
		aiBaseUrl = "",
		aiDecisionModel = "",
		aiExtractModel = "",
		aiFallbackModel = "",
		aiKeySource = "none",
		notice,
	} = input;

	const defaultRegion = settings.default_region_filter || "INDIA_REMOTE";
	const includeStretchDefault = settings.include_stretch_by_default !== 0;
	const maxExpYears = settings.max_exp_years ?? 3;
	const strictIndia = settings.strict_india_eligibility !== 0;
	const stretchRangeLabel = `${Math.max(1, maxExpYears - 2)}–${maxExpYears}y`;
	const runMeta = runStatusMeta(settings.last_run_status);
	const lastRunText = settings.last_run_at
		? `<time datetime="${escapeHtml(settings.last_run_at)}">${escapeHtml(settings.last_run_at.replace("T", " ").slice(0, 16))} UTC</time>`
		: "Not crawled yet";

	const activeJobs = jobs.filter((j) => j.status === "active");
	const regionCount = (code: string) =>
		code === "ALL"
			? activeJobs.length
			: code === "INDIA_REMOTE"
				? activeJobs.filter((j) => j.is_india_or_remote === 1).length
				: activeJobs.filter((j) => j.region_tag === code).length;

	const regionPills = [
		{ id: "INDIA_REMOTE", label: `India + Remote (${regionCount("INDIA_REMOTE")})` },
		{ id: "ALL", label: `All Eligible (${regionCount("ALL")})` },
		{ id: "India", label: `India (${regionCount("India")})` },
		{ id: "Remote", label: `Remote (${regionCount("Remote")})` },
		{ id: "Europe", label: `Europe (${regionCount("Europe")})` },
		{ id: "APAC", label: `APAC (${regionCount("APAC")})` },
		...(!strictIndia ? [{ id: "US", label: `US (${regionCount("US")})` }] : []),
	]
		.map((p) => {
			const active = defaultRegion === p.id;
			return `<button class="filter-pill${active ? " active" : ""}" type="button" aria-pressed="${active}" data-region-filter="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`;
		})
		.join("");

	const roleOptions = [
		`<option value="ALL">All target roles</option>`,
		...ROLE_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`),
	].join("");

	const displaySources = [...sources].sort((a, b) => {
		const aCompany = a.company ? 0 : 1;
		const bCompany = b.company ? 0 : 1;
		if (aCompany !== bCompany) return aCompany - bCompany;
		return (a.company || a.name).localeCompare(b.company || b.name, undefined, {
			sensitivity: "base",
		});
	});
	const companySourcesCount = displaySources.filter((s) => Boolean(s.company)).length;
	const jobBoardSourcesCount = displaySources.length - companySourcesCount;
	const activeCountBySourceId = new Map<string, number>();
	for (const job of activeJobs) {
		activeCountBySourceId.set(job.source_id, (activeCountBySourceId.get(job.source_id) ?? 0) + 1);
	}

	const sourceOptions = [
		`<option value="ALL">All sources</option>`,
		...displaySources.map(
			(s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`,
		),
	].join("");

	const sourceRowsHtml =
		displaySources.length === 0
			? `<tr><td colspan="5"><div class="empty-state"><strong>No sources configured yet.</strong></div></td></tr>`
			: displaySources
					.map((src) => {
						const isCompany = Boolean(src.company);
						const label = src.company || src.name;
						const careerHref = resolveSourceCareerUrl(src);
						const feedHref = safeExternalUrl(src.source_url);
						const matchedCount = activeCountBySourceId.get(src.id) ?? 0;
						const lastCrawled = src.last_crawled_at
							? `<time datetime="${escapeHtml(src.last_crawled_at)}">${escapeHtml(src.last_crawled_at.slice(0, 10))}</time>`
							: "Pending";
						const statusCls =
							src.last_status === "ok"
								? "badge-ok"
								: src.last_status === "error"
									? "badge-err"
									: "badge-neutral";
						const statusLabel =
							src.last_status === "ok"
								? "Active"
								: src.last_status === "error"
									? "Error"
									: src.last_status;
						const sameLink = careerHref && feedHref && careerHref === feedHref;
						const searchBlob = [label, src.name, src.adapter_type, careerHref ?? "", feedHref ?? ""]
							.join(" ")
							.toLowerCase();

						return `<tr data-source-kind="${isCompany ? "company" : "board"}" data-source-search="${escapeHtml(searchBlob)}">
							<th scope="row">
								<div class="company-cell">
									<div class="avatar" aria-hidden="true">${escapeHtml(companyInitials(label))}</div>
									<div>
										<div class="company-name">${escapeHtml(label)}</div>
										<div class="chip-row chip-row-tight">
											<span class="chip">${isCompany ? "Company Careers" : "Job Board / Feed"}</span>
											${src.enabled === 0 ? `<span class="badge badge-warn">Paused</span>` : ""}
										</div>
									</div>
								</div>
							</th>
							<td data-label="Career Page">
								${
									careerHref
										? `<a class="source-link" href="${escapeHtml(careerHref)}" target="_blank" rel="noopener noreferrer">
												<span>${escapeHtml(formatDisplayUrl(careerHref))}</span>
												${ICON_EXTERNAL}
											</a>`
										: `<span class="muted">N/A</span>`
								}
							</td>
							<td data-label="Link Used">
								${
									feedHref
										? sameLink
											? `<span class="field-hint">Same as career page</span>`
											: `<a class="source-link feed-url" href="${escapeHtml(feedHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(feedHref)}</a>`
										: `<span class="muted">N/A</span>`
								}
								<div class="field-hint">Adapter: ${escapeHtml(src.adapter_type)}</div>
							</td>
							<td data-label="Matched Roles" class="num">
								<span class="badge ${matchedCount > 0 ? "badge-ok" : "badge-neutral"}">${matchedCount} open</span>
								<div class="field-hint">${src.jobs_found_last_run} scanned last run</div>
							</td>
							<td data-label="Status" class="num">
								<span class="badge ${statusCls}">${escapeHtml(statusLabel)}</span>
								<div class="field-hint">${lastCrawled}</div>
							</td>
						</tr>`;
					})
					.join("");

	const emptySourcesRowHtml =
		displaySources.length > 0
			? `<tr id="empty-sources-row" hidden>
					<td colspan="5">
						<div class="empty-state">
							<strong>No sources match your filter.</strong>
						</div>
					</td>
				</tr>`
			: "";

	const jobRowsHtml =
		jobs.length === 0
			? `<tr><td colspan="7"><div class="empty-state"><strong>No matched openings yet.</strong><br/>Waiting for the next scheduled crawl${isAdmin ? " — or click <strong>Scrape Now</strong> above." : "."}</div></td></tr>`
			: jobs
					.map((job) => {
						const stack = parseTechStack(job.tech_stack_json);
						const postedDate = (job.posted_at ?? job.first_seen_at).slice(0, 10);
						const applyHref = safeExternalUrl(job.apply_url) || safeExternalUrl(job.job_url) || "#";
						const searchBlob = [
							job.company,
							job.title,
							job.role_category,
							job.experience_label,
							job.location,
							job.region_tag,
							job.work_mode,
							job.source_name,
							job.ai_summary,
							job.evidence_quote ?? "",
							stack.join(" "),
						]
							.join(" ")
							.toLowerCase();
						const expNum = job.exp_min_years ?? (job.exp_clarity === "unspecified" ? 1.5 : 2);
						const expBadgeCls = job.is_stretch === 1 ? "badge-warn" : "badge-ok";
						const expLabel =
							job.is_stretch === 1 ? `${job.experience_label} · Stretch` : job.experience_label;

						const adminRowActions = isAdmin
							? `${
									job.status === "applied"
										? `<form class="inline-form" method="post" action="/admin/jobs/${escapeHtml(job.id)}/status">
												<input type="hidden" name="status" value="active" />
												<button class="btn btn-sm" type="submit">Unmark<span class="visually-hidden"> ${escapeHtml(job.title)} at ${escapeHtml(job.company)}</span></button>
											</form>`
										: `<form class="inline-form" method="post" action="/admin/jobs/${escapeHtml(job.id)}/status">
												<input type="hidden" name="status" value="applied" />
												<button class="btn btn-sm" type="submit">Applied<span class="visually-hidden"> for ${escapeHtml(job.title)} at ${escapeHtml(job.company)}</span></button>
											</form>`
								}
								<form class="inline-form js-confirm-form" method="post" action="/admin/jobs/${escapeHtml(job.id)}/status" data-confirm-title="Dismiss ${escapeHtml(job.title)}?" data-confirm-body="Hide this role at ${escapeHtml(job.company)} from the public board?" data-confirm-action="Dismiss job">
									<input type="hidden" name="status" value="dismissed" />
									<button class="btn btn-sm btn-quiet" type="submit">Dismiss<span class="visually-hidden"> ${escapeHtml(job.title)} at ${escapeHtml(job.company)}</span></button>
								</form>`
							: "";

						return `<tr
							data-job-id="${escapeHtml(job.id)}"
							data-company="${escapeHtml(job.company)}"
							data-role="${escapeHtml(job.title)}"
							data-category="${escapeHtml(job.role_category)}"
							data-region="${escapeHtml(job.region_tag)}"
							data-indiaremote="${job.is_india_or_remote}"
							data-stretch="${job.is_stretch}"
							data-status="${escapeHtml(job.status)}"
							data-sourceid="${escapeHtml(job.source_id)}"
							data-expnum="${expNum}"
							data-posted="${escapeHtml(postedDate)}"
							data-search="${escapeHtml(searchBlob)}"
						>
							<th scope="row">
								<div class="company-cell">
									<div class="avatar" aria-hidden="true">${escapeHtml(companyInitials(job.company))}</div>
									<div>
										<div class="company-name">${escapeHtml(job.company)}</div>
										<div class="company-loc">${escapeHtml(job.location)}</div>
									</div>
								</div>
							</th>
							<td data-label="Role">
								<div class="role-title-row">
									<span class="role-title">${escapeHtml(job.title)}</span>
									${job.status === "applied" ? `<span class="badge badge-info">Applied</span>` : ""}
								</div>
								<div class="summary-sub">${escapeHtml(job.ai_summary || job.role_category)}</div>
								${job.evidence_quote ? `<div class="evidence-quote">${escapeHtml(job.evidence_quote)}</div>` : ""}
								${
									stack.length > 0
										? `<div class="chip-row">${stack.map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join("")}${
												job.salary_text
													? `<span class="chip">${escapeHtml(job.salary_text)}</span>`
													: ""
											}</div>`
										: job.salary_text
											? `<div class="chip-row"><span class="chip">${escapeHtml(job.salary_text)}</span></div>`
											: ""
								}
							</td>
							<td data-label="Experience" class="num">
								<span class="badge ${expBadgeCls}">${escapeHtml(expLabel)}</span>
								<div class="field-hint">${escapeHtml(job.role_category)}</div>
							</td>
							<td data-label="Region">
								<span class="badge badge-info">${escapeHtml(job.region_tag)}</span>
								<div class="field-hint">${escapeHtml(job.work_mode)}</div>
							</td>
							<td data-label="Source">
								<span class="chip">${escapeHtml(job.source_name)}</span>
							</td>
							<td data-label="Posted" class="num" data-value="${escapeHtml(postedDate)}">
								<time datetime="${escapeHtml(postedDate)}">${escapeHtml(postedDate)}</time>
							</td>
							<td data-label="Apply">
								<div class="row-actions">
									<a class="btn btn-primary btn-sm" href="${escapeHtml(applyHref)}" target="_blank" rel="noopener noreferrer">
										<span>Apply</span>
										<span class="visually-hidden"> for ${escapeHtml(job.title)} at ${escapeHtml(job.company)}</span>
										${ICON_EXTERNAL}
									</a>
									<button
										type="button"
										class="btn btn-sm btn-quiet js-save-job-btn"
										data-save-job-id="${escapeHtml(job.id)}"
										aria-pressed="false"
									>
										${ICON_BOOKMARK}
										<span class="save-label">Save</span>
										<span class="visually-hidden"> ${escapeHtml(job.title)} at ${escapeHtml(job.company)}</span>
									</button>
									${adminRowActions}
								</div>
							</td>
						</tr>`;
					})
					.join("");

	const emptyFilterRowHtml =
		jobs.length > 0
			? `<tr id="empty-filter-row" hidden>
					<td colspan="7">
						<div class="empty-state">
							<strong>No openings match your active filters.</strong><br/>
							<button id="reset-filters" class="btn btn-sm" type="button">Reset all filters</button>
						</div>
					</td>
				</tr>`
			: "";

	const hasActualNeurons = metrics.usageToday.actual_neurons !== null;
	const displayedNeurons = hasActualNeurons
		? (metrics.usageToday.actual_neurons ?? 0)
		: metrics.usageToday.estimated_neurons;
	const neuronRounded = Math.round(displayedNeurons);
	const browserSecUsed = Math.round(metrics.usageToday.browser_ms_used / 1000);
	const browserSecCap = Math.round(dailyBrowserMsSoftLimit / 1000);

	const adminSectionHtml = isAdmin
		? `<section id="admin-section" class="panel" aria-labelledby="admin-heading">
			<div class="panel-header">
				<div>
					<h2 id="admin-heading" class="panel-title">Admin Pipeline &amp; Sources (${escapeHtml(adminEmail ?? "")})</h2>
					<p class="panel-desc">Two-tier AI funnel: Granite Micro decision gate &rarr; Llama 4 Scout extractor.</p>
				</div>
				<div class="row-actions">
					<form class="inline-form" method="post" action="/admin/sync-applied">
						<button class="btn btn-sm" type="submit">Sync Applied (EmailAi)</button>
					</form>
					<form id="scrape-form" class="inline-form" method="post" action="/scrape">
						<button id="scrape-btn" class="btn btn-primary btn-sm" type="submit">Scrape All Sources Now</button>
					</form>
				</div>
			</div>

			<div class="metric-strip">
				<div class="metric-cell">
					<div class="metric-head"><span>AI Decision / Extract Calls (UTC)</span></div>
					<div class="metric-value-sm">${metrics.usageToday.decision_calls} / ${metrics.usageToday.extract_calls}</div>
					<div class="metric-sub">${metrics.seenTotalCount} total seen URLs cached · ${metrics.pendingCandidatesCount} queued</div>
				</div>
				<div class="metric-cell">
					<div class="metric-head">
						<span>Workers AI Neurons (UTC)</span>
						<span class="badge ${hasActualNeurons ? "badge-ok" : "badge-neutral"}">${hasActualNeurons ? "Actual" : "Est."}</span>
					</div>
					<div class="metric-value-sm">${displayedNeurons.toFixed(1)} <span class="metric-unit">/ ${dailyNeuronSoftLimit}</span></div>
					<progress value="${Math.min(dailyNeuronSoftLimit, neuronRounded)}" max="${dailyNeuronSoftLimit}" aria-label="Daily Workers AI neuron usage"></progress>
				</div>
				<div class="metric-cell">
					<div class="metric-head"><span>Browser Rendering (UTC)</span></div>
					<div class="metric-value-sm">${browserSecUsed}s <span class="metric-unit">/ ${browserSecCap}s</span></div>
					<progress value="${Math.min(browserSecCap, browserSecUsed)}" max="${browserSecCap}" aria-label="Daily Browser Rendering seconds"></progress>
				</div>
			</div>

			<form method="post" action="/admin/settings" class="settings-fieldset">
				<legend>Candidate Profile &amp; Board Defaults</legend>
				<p class="field-hint">Customize the experience ceiling, regional eligibility rules, and default public board filters.</p>
				<div class="settings-grid">
					<div class="field">
						<label for="pref-max-exp">Max Experience Cap (years)</label>
						<input id="pref-max-exp" type="number" inputmode="numeric" name="max_exp_years" min="1" max="15" value="${maxExpYears}" />
					</div>
					<div class="field">
						<label for="pref-india-mode">Location Eligibility Rule</label>
						<select id="pref-india-mode" name="strict_india_eligibility">
							<option value="1"${strictIndia ? " selected" : ""}>India + India-eligible Remote only</option>
							<option value="0"${!strictIndia ? " selected" : ""}>Global / All Regions (include US/EU-only)</option>
						</select>
					</div>
					<div class="field">
						<label for="pref-default-region">Default Board Region View</label>
						<select id="pref-default-region" name="default_region_filter">
							${["INDIA_REMOTE", "ALL", "India", "Remote", "Europe", "APAC"]
								.map(
									(r) =>
										`<option value="${escapeHtml(r)}"${defaultRegion === r ? " selected" : ""}>${escapeHtml(r)}</option>`,
								)
								.join("")}
						</select>
					</div>
					<div class="field">
						<label for="pref-stretch">Include Stretch Roles by Default</label>
						<div class="settings-actions">
							<select id="pref-stretch" class="input-grow" name="include_stretch_by_default">
								<option value="1"${includeStretchDefault ? " selected" : ""}>Yes (include ${escapeHtml(stretchRangeLabel)} stretch)</option>
								<option value="0"${!includeStretchDefault ? " selected" : ""}>No (strictly &lt; ${maxExpYears}y only)</option>
							</select>
							<button class="btn btn-primary btn-sm" type="submit" name="action" value="save_preferences">Save Profile</button>
						</div>
					</div>
				</div>
			</form>

			<form method="post" action="/admin/sources" class="settings-fieldset">
				<legend>Add Career Website / ATS Source</legend>
				<div class="settings-grid">
					<div class="field">
						<label for="src-name">Display Name</label>
						<input id="src-name" type="text" name="name" required placeholder="e.g. Razorpay Careers" />
					</div>
					<div class="field">
						<label for="src-company">Company (optional for job boards)</label>
						<input id="src-company" type="text" name="company" placeholder="e.g. Razorpay" />
					</div>
					<div class="field">
						<label for="src-adapter">Scraper Adapter</label>
						<select id="src-adapter" name="adapter_type">
							${ADAPTER_TYPES.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("")}
						</select>
					</div>
					<div class="field">
						<label for="src-interval">Crawl Interval (hours)</label>
						<input id="src-interval" type="number" inputmode="numeric" name="crawl_interval_hours" min="1" max="168" value="23" />
					</div>
					<div class="field">
						<label for="src-careers-home">Public Career Page URL (optional)</label>
						<input id="src-careers-home" type="url" name="careers_home" placeholder="https://razorpay.com/jobs/" />
					</div>
					<div class="field">
						<label for="src-url">Feed / ATS / Career Page URL</label>
						<div class="settings-actions">
							<input id="src-url" class="input-grow" type="url" name="source_url" required placeholder="https://boards-api.greenhouse.io/v1/boards/.../jobs" />
							<button class="btn btn-primary btn-sm" type="submit">Add Source</button>
						</div>
					</div>
				</div>
			</form>

			<div class="table-wrap" tabindex="0" role="region" aria-label="Configured job sources">
				<table class="admin-table">
					<thead>
						<tr>
							<th scope="col">Source</th>
							<th scope="col">Adapter</th>
							<th scope="col">Last Status</th>
							<th scope="col">Jobs</th>
							<th scope="col">Controls</th>
						</tr>
					</thead>
					<tbody>
						${sources
							.map((src) => {
								const isCustom = !src.id.startsWith("src_");
								return `<tr>
									<th scope="row">
										<div>${escapeHtml(src.name)}</div>
										<div class="field-hint">${escapeHtml(src.source_url)}</div>
									</th>
									<td><span class="chip">${escapeHtml(src.adapter_type)}</span></td>
									<td>
										<span class="badge ${src.last_status === "ok" ? "badge-ok" : src.last_status === "error" ? "badge-err" : "badge-neutral"}">${escapeHtml(src.last_status)}</span>
										${src.last_error ? `<div class="field-hint">${escapeHtml(src.last_error.slice(0, 90))}</div>` : ""}
									</td>
									<td class="num">${src.jobs_found_last_run}</td>
									<td>
										<div class="row-actions">
											<form class="inline-form" method="post" action="/scrape">
												<input type="hidden" name="source_id" value="${escapeHtml(src.id)}" />
												<button class="btn btn-sm" type="submit">Crawl</button>
											</form>
											<form class="inline-form" method="post" action="/admin/sources/${escapeHtml(src.id)}/toggle">
												<button class="btn btn-sm" type="submit">${src.enabled === 1 ? "Pause" : "Enable"}</button>
											</form>
											${
												isCustom
													? `<form class="inline-form js-confirm-form" method="post" action="/admin/sources/${escapeHtml(src.id)}/delete" data-confirm-title="Delete ${escapeHtml(src.name)}?" data-confirm-body="Remove this custom source from JobsAi?" data-confirm-action="Delete source">
														<button class="btn btn-sm btn-danger" type="submit">Delete</button>
													</form>`
													: ""
											}
										</div>
									</td>
								</tr>`;
							})
							.join("")}
					</tbody>
				</table>
			</div>

			${
				recentRuns.length > 0
					? `<div class="table-wrap" tabindex="0" role="region" aria-label="Recent scrape runs">
						<table class="admin-table">
							<thead>
								<tr>
									<th scope="col">Started</th>
									<th scope="col">Trigger</th>
									<th scope="col">Status</th>
									<th scope="col">Sources</th>
									<th scope="col">Raw / 0-Neuron Skipped</th>
									<th scope="col">AI Decided / Kept</th>
									<th scope="col">Neurons</th>
								</tr>
							</thead>
							<tbody>
								${recentRuns
									.map(
										(r) => `<tr>
										<td class="num">${escapeHtml(r.started_at.replace("T", " ").slice(0, 16))}</td>
										<td>${escapeHtml(r.trigger_type)}</td>
										<td><span class="badge ${runStatusMeta(r.status).cls}">${escapeHtml(r.status)}</span></td>
										<td class="num">${r.sources_crawled}</td>
										<td class="num">${r.raw_fetched} / ${r.unchanged_skipped + r.prefilter_dropped}</td>
										<td class="num">${r.ai_decided} / ${r.jobs_upserted}</td>
										<td class="num">${r.neurons_estimated.toFixed(1)}</td>
									</tr>`,
									)
									.join("")}
							</tbody>
						</table>
					</div>`
					: ""
			}

			<form method="post" action="/admin/settings" class="settings-fieldset">
				<legend>AI Provider &amp; Model Routing</legend>
				<p class="field-hint">${
					aiProvider === "workers-ai"
						? `Active: <code>workers-ai</code> (${escapeHtml(aiDecisionModel)} &rarr; ${escapeHtml(aiExtractModel)}).`
						: aiKeySource === "env"
							? `Active: <code>${escapeHtml(aiProvider)}</code> using Worker secret API key.`
							: aiKeySource === "settings"
								? `Active: <code>${escapeHtml(aiProvider)}</code> using AES-256-GCM encrypted API key.`
								: `Active: <code>${escapeHtml(aiProvider)}</code> (configure an API key below).`
				}</p>
				<div class="settings-grid">
					<div class="field">
						<label for="ai-provider">AI Provider</label>
						<select id="ai-provider" name="ai_provider">
							${BUILTIN_AI_PROVIDERS.map(
								(p) =>
									`<option value="${escapeHtml(p)}"${aiProvider === p ? " selected" : ""}>${escapeHtml(p)}</option>`,
							).join("")}
						</select>
					</div>
					<div class="field">
						<label for="ai-base-url">Custom Base URL (optional)</label>
						<input id="ai-base-url" type="url" name="ai_base_url" autocorrect="off" autocapitalize="none" spellcheck="false" value="${escapeHtml(aiBaseUrl)}" placeholder="Required for openai-compatible (e.g. https://openrouter.ai/api/v1)" />
					</div>
					<div class="field">
						<label for="ai-decision-model">Decision Gate Model (supports provider:model)</label>
						<input id="ai-decision-model" type="text" name="ai_decision_model" autocorrect="off" autocapitalize="none" spellcheck="false" value="${escapeHtml(settings.ai_decision_model ?? "")}" placeholder="${escapeHtml(aiDecisionModel || "Default for provider")}" />
					</div>
					<div class="field">
						<label for="ai-extract-model">Smart Extractor Model</label>
						<input id="ai-extract-model" type="text" name="ai_extract_model" autocorrect="off" autocapitalize="none" spellcheck="false" value="${escapeHtml(settings.ai_extract_model ?? "")}" placeholder="${escapeHtml(aiExtractModel || "Default for provider")}" />
					</div>
					<div class="field">
						<label for="ai-fallback-model">Fallback Model</label>
						<input id="ai-fallback-model" type="text" name="ai_fallback_model" autocorrect="off" autocapitalize="none" spellcheck="false" value="${escapeHtml(settings.ai_fallback_model ?? "")}" placeholder="${escapeHtml(aiFallbackModel || "Default for provider")}" />
					</div>
					<div class="field">
						<label for="ai-api-key">Provider API Key</label>
						<div class="settings-actions">
							<input id="ai-api-key" class="input-grow" type="password" name="ai_api_key" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="${aiKeySource !== "none" ? "Paste new key to replace" : "Paste Gemini, OpenAI, Anthropic, or compatible key"}" />
							<button class="btn btn-primary btn-sm" type="submit" name="action" value="save_ai_provider">Save AI Provider</button>
							${aiKeySource === "settings" ? `<button class="btn btn-sm btn-danger" type="submit" name="action" value="clear_ai_api_key">Clear Key</button>` : ""}
						</div>
					</div>
				</div>
			</form>

			<form method="post" action="/admin/settings" class="settings-fieldset">
				<legend>Cloudflare Actual Neurons (GraphQL Analytics)</legend>
				<p class="field-hint">${
					cfTokenSource === "env"
						? "Using Worker secret CLOUDFLARE_API_TOKEN."
						: cfTokenSource === "settings"
							? "Connected with an encrypted API token."
							: "Optional: connect a read-only token (Account Analytics: Read) to sync actual Cloudflare Neurons."
				}</p>
				<div class="settings-grid">
					<div class="field">
						<label for="cf_account_id">Cloudflare Account ID</label>
						<input id="cf_account_id" type="text" name="cf_account_id" autocomplete="off" value="${escapeHtml(cfAccountId)}" placeholder="32-char Account ID" />
					</div>
					<div class="field">
						<label for="cf_api_token">Cloudflare API Token</label>
						<div class="settings-actions">
							<input id="cf_api_token" class="input-grow" type="password" name="cf_api_token" autocomplete="off" placeholder="${cfTokenSource ? "Paste new token to replace" : "Paste Account Analytics: Read token"}" />
							<button class="btn btn-primary btn-sm" type="submit" name="action" value="save_cf_token">Connect</button>
							${cfTokenSource ? `<button class="btn btn-sm" type="submit" name="action" value="refresh_cf_neurons">Refresh</button>` : ""}
							${cfTokenSource === "settings" ? `<button class="btn btn-sm btn-danger" type="submit" name="action" value="clear_cf_token">Clear</button>` : ""}
						</div>
					</div>
				</div>
			</form>
		</section>`
		: "";

	const topbar = `
<a href="#main-content" class="skip-link visually-hidden">Skip to main content</a>
<header class="topbar">
	<div class="topbar-inner">
		<a class="brand" href="/">
			<div class="brand-mark">${BRAND_ICON_SVG}</div>
			<div class="brand-copy">
				<span class="brand-title">JobsAi</span>
				<span class="brand-sub">
					<span class="dot-live" aria-hidden="true"></span>
					<span>Software &amp; DevOps · &lt; ${maxExpYears} Yrs Exp</span>
				</span>
			</div>
		</a>
		<nav class="topbar-actions" aria-label="Board actions">
			${
				isAdmin
					? `<form class="inline-form" method="post" action="/scrape">
							<button class="btn btn-primary" type="submit">Scrape Now</button>
						</form>`
					: ""
			}
			<a id="export-xlsx-link" class="btn" href="/export.xlsx">Export .xlsx</a>
			<button id="menu-trigger" type="button" class="btn btn-quiet menu-trigger" popovertarget="workspace-menu" aria-expanded="false" aria-label="Workspace menu">
				${ICON_MENU}
				<span>Menu</span>
			</button>
			<div id="workspace-menu" class="workspace-menu" popover="auto">
				${renderThemeButton("menu-item")}
				<a class="menu-item" href="/api/jobs" target="_blank" rel="noopener noreferrer">JSON Feed (/api/jobs)</a>
				<div class="menu-divider" role="separator"></div>
				${
					isAdmin
						? `<a class="menu-item" href="#admin-section">Admin Pipeline &amp; Sources</a>
							<form class="inline-form" method="post" action="/auth/logout">
								<button class="menu-item" type="submit">Sign Out (${escapeHtml(adminEmail ?? "")})</button>
							</form>`
						: authConfigured
							? `<a class="menu-item" href="/auth/google">Admin Sign In (Google)</a>`
							: `<span class="menu-item muted">Admin OAuth unconfigured</span>`
				}
			</div>
		</nav>
	</div>
</header>`;

	const body = `
<main id="main-content" class="page-main">
	<div class="page-intro">
		<h1 id="page-heading" tabindex="-1" class="page-title">Early-Career Software &amp; DevOps Openings</h1>
		<p class="page-subtitle">Curated by Cloudflare Workers AI for India &amp; India-eligible Remote engineers (~2 years, &lt; 3 yrs minimum; restricted remote &amp; US-only roles excluded) &middot; ${metrics.enabledSourcesCount} live sources</p>
	</div>

	${renderNotice(notice)}

	<section class="metric-strip" aria-label="Job board summary">
		<div class="metric-cell">
			<div class="metric-head"><span>Matched Openings (&lt; ${maxExpYears}y)</span></div>
			<div class="metric-value">${metrics.totalActiveJobs}</div>
			<div class="metric-sub">${metrics.totalActiveJobs - metrics.stretchJobs} core &middot; ${metrics.stretchJobs} stretch (${escapeHtml(stretchRangeLabel)})</div>
		</div>
		<div class="metric-cell">
			<div class="metric-head"><span>India + Remote</span></div>
			<div class="metric-value">${metrics.indiaOrRemoteJobs}</div>
			<div class="metric-sub">${metrics.fresh24hJobs} added in last 24h</div>
		</div>
		<div class="metric-cell">
			<div class="metric-head"><span>Tracked Sources</span></div>
			<div class="metric-value">${displaySources.length}</div>
			<div class="metric-sub">${companySourcesCount} company sites &middot; ${jobBoardSourcesCount} job boards</div>
		</div>
		<div class="metric-cell">
			<div class="metric-head">
				<span>Scraper Status</span>
				<span class="badge ${runMeta.cls}">${escapeHtml(runMeta.label)}</span>
			</div>
			<div class="metric-value-sm">${lastRunText}</div>
			<div class="metric-sub">Daily cron (08:30 IST)</div>
		</div>
	</section>

	<div class="tabs-shell">
		<div class="tablist" focusgroup="tablist nomemory" role="tablist" aria-label="Job board views">
			<button type="button" class="tab-btn" id="tab-openings" role="tab" aria-selected="true" focusgroupstart>
				<span>Open Roles</span>
				<span class="tab-count">${metrics.totalActiveJobs}</span>
			</button>
			<button type="button" class="tab-btn" id="tab-sources" role="tab" aria-selected="false">
				<span>Companies &amp; Sources</span>
				<span class="tab-count">${displaySources.length}</span>
			</button>
		</div>

		<div class="tab-panels">
			<div id="panel-openings" role="tabpanel" aria-labelledby="tab-openings">
				<section class="panel" aria-labelledby="jobs-heading">
		<div class="panel-header">
			<div>
				<h2 id="jobs-heading" class="panel-title">Open Roles (${metrics.totalActiveJobs})</h2>
				<p class="panel-desc" id="visible-count">${metrics.totalActiveJobs} open${metrics.appliedJobs > 0 ? ` · ${metrics.appliedJobs} applied` : ""}</p>
			</div>
		</div>

		<search class="filter-toolbar">
			<div class="filter-row">
				<div class="pill-group" role="group" aria-label="Filter by region">${regionPills}</div>
				<button id="stretch-toggle" class="filter-pill${includeStretchDefault ? " active" : ""}" type="button" aria-pressed="${includeStretchDefault}">
					Include ${escapeHtml(stretchRangeLabel)} Stretch
				</button>
				<button id="applied-toggle" class="filter-pill" type="button" aria-pressed="false">
					Show Applied (${metrics.appliedJobs})
				</button>
				<button id="saved-toggle" class="filter-pill" type="button" aria-pressed="false">
					Saved (<span id="saved-count">0</span>)
				</button>
			</div>
			<div class="filter-row">
				<div class="filter-controls">
					<label for="role-filter" class="visually-hidden">Filter by role category</label>
					<select id="role-filter" class="filter-select">${roleOptions}</select>
					<label for="source-filter" class="visually-hidden">Filter by source</label>
					<select id="source-filter" class="filter-select">${sourceOptions}</select>
					<div class="search-box">
						<label for="job-search" class="visually-hidden">Search jobs, companies, skills</label>
						<input id="job-search" class="search-input" type="search" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Search role, company, Go, Kubernetes, India..." />
						<kbd class="kbd-hint" aria-hidden="true">/</kbd>
					</div>
				</div>
			</div>
		</search>

		<p id="table-status" role="status" class="visually-hidden"></p>

		<div class="table-wrap" tabindex="0" role="region" aria-labelledby="jobs-table-caption">
			<table id="jobs-table" data-default-region="${escapeHtml(defaultRegion)}">
				<caption id="jobs-table-caption" class="visually-hidden">Matched early-career software and DevOps job openings</caption>
				<thead>
					<tr>
						<th scope="col" data-sort="company" data-type="text">
							<button type="button" class="sort-btn" commandfor="jobs-table" command="--sort" aria-description="Sortable">
								<span>Company</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col">Role, Summary &amp; Stack</th>
						<th scope="col" data-sort="exp" data-type="number">
							<button type="button" class="sort-btn" commandfor="jobs-table" command="--sort" aria-description="Sortable">
								<span>Experience</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col" data-sort="region" data-type="text">
							<button type="button" class="sort-btn" commandfor="jobs-table" command="--sort" aria-description="Sortable">
								<span>Region</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col">Source</th>
						<th scope="col" data-sort="posted" data-type="date" aria-sort="descending">
							<button type="button" class="sort-btn" commandfor="jobs-table" command="--sort" aria-description="Sortable">
								<span>Posted</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col">Apply</th>
					</tr>
				</thead>
				<tbody id="jobs-tbody">
					${jobRowsHtml}
					${emptyFilterRowHtml}
				</tbody>
			</table>
		</div>
	</section>
			</div>

			<div id="panel-sources" role="tabpanel" aria-labelledby="tab-sources" hidden="until-found">
				<section class="panel" aria-labelledby="sources-heading">
					<div class="panel-header">
						<div>
							<h2 id="sources-heading" class="panel-title">Tracked Companies &amp; Job Sources (${displaySources.length})</h2>
							<p class="panel-desc">Every career site and job feed crawled daily, showing both the public career page (when applicable) and the exact feed URL used.</p>
						</div>
					</div>

					<search class="filter-toolbar">
						<div class="filter-row">
							<div class="pill-group" role="group" aria-label="Filter sources by type">
								<button class="filter-pill active" type="button" aria-pressed="true" data-source-kind-filter="ALL">All (${displaySources.length})</button>
								<button class="filter-pill" type="button" aria-pressed="false" data-source-kind-filter="company">Company Career Sites (${companySourcesCount})</button>
								<button class="filter-pill" type="button" aria-pressed="false" data-source-kind-filter="board">Job Boards &amp; Feeds (${jobBoardSourcesCount})</button>
							</div>
							<div class="filter-controls">
								<label for="source-search" class="visually-hidden">Search companies, sources, or URLs</label>
								<input id="source-search" class="search-input" type="search" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="Search company, board, or URL..." />
							</div>
						</div>
					</search>

					<div class="table-wrap" tabindex="0" role="region" aria-labelledby="sources-table-caption">
						<table id="sources-table" class="sources-table">
							<caption id="sources-table-caption" class="visually-hidden">Companies, career pages, and feed links crawled by JobsAi</caption>
							<thead>
								<tr>
									<th scope="col">Company / Source</th>
									<th scope="col">Career Page / Board</th>
									<th scope="col">Link / Feed Used</th>
									<th scope="col">Matched Roles</th>
									<th scope="col">Status</th>
								</tr>
							</thead>
							<tbody id="sources-tbody">
								${sourceRowsHtml}
								${emptySourcesRowHtml}
							</tbody>
						</table>
					</div>
				</section>
			</div>
		</div>
	</div>

	${adminSectionHtml}

	<dialog id="confirm-dialog" closedby="any" aria-labelledby="confirm-title" aria-describedby="confirm-desc">
		<h2 id="confirm-title" class="dialog-title">Confirm action</h2>
		<p id="confirm-desc" class="dialog-body">Are you sure you want to proceed?</p>
		<form method="dialog" class="dialog-actions">
			<button class="btn" value="cancel" autofocus>Cancel</button>
			<button id="confirm-submit-btn" class="btn btn-danger" value="confirm">Confirm</button>
		</form>
	</dialog>
</main>`;

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="color-scheme" content="light dark" />
<script>${THEME_INIT_SCRIPT}</script>
<title>Software &amp; DevOps Jobs (&lt;${maxExpYears} Yrs) | JobsAi</title>
<style>${BASE_STYLES}</style>
</head>
<body>
${topbar}
${body}
<script>${CLIENT_SCRIPT}</script>
<script type="module">${POPOVER_POLYFILL_SCRIPT}</script>
</body>
</html>`;
}
