import type { AiKeySource } from "../ai/providers.ts";
import type { DashboardStats } from "../db/repository.ts";
import {
	APPLICATION_STATUSES,
	BUILTIN_AI_PROVIDERS,
	type AppSettingsRow,
	type ApplicationRow,
	type BuiltinAiProviderId,
	type NeedsReviewRow,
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
	return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

const STATUS_SORT_ORDER: Record<string, number> = {
	Applied: 1,
	Assessment: 2,
	Interviewing: 3,
	Offer: 4,
	Rejected: 5,
	Withdrawn: 6,
};

function companyInitials(company: string): string {
	const parts = company
		.trim()
		.split(/\s+/)
		.filter((p) => p.length > 0);
	if (parts.length === 0) return "?";
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[1][0]).toUpperCase();
}

const BRAND_ICON_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
	<rect x="2.5" y="4.5" width="19" height="15" rx="3" stroke="currentColor" stroke-width="1.75"/>
	<path d="M4 7.5L12 13L20 7.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const GOOGLE_G_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
	<path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/>
	<path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"/>
	<path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"/>
	<path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"/>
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

const ICON_DOT_RING = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.5"/>
	<circle cx="8" cy="8" r="2.2" fill="currentColor"/>
</svg>`;

const ICON_SPARK = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M8 2L9.4 6.6L14 8L9.4 9.4L8 14L6.6 9.4L2 8L6.6 6.6L8 2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
</svg>`;

const ICON_MINUS_CIRCLE = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.5"/>
	<path d="M5.25 8H10.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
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

const ICON_PLUS = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
	<path d="M8 3.25V12.75M3.25 8H12.75" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
</svg>`;

function statusBadgeMeta(status: string): { cls: string; icon: string } {
	switch (status) {
		case "Offer":
			return { cls: "badge-offer", icon: ICON_CHECK_CIRCLE };
		case "Interviewing":
			return { cls: "badge-interview", icon: ICON_CLOCK };
		case "Assessment":
			return { cls: "badge-assessment", icon: ICON_SPARK };
		case "Rejected":
		case "Withdrawn":
			return { cls: "badge-closed", icon: ICON_MINUS_CIRCLE };
		default:
			return { cls: "badge-applied", icon: ICON_DOT_RING };
	}
}

function syncStatusMeta(status: AppSettingsRow["last_sync_status"]): {
	label: string;
	cls: string;
	icon: string;
} {
	switch (status) {
		case "ok":
			return { label: "Healthy", cls: "badge-offer", icon: ICON_CHECK_CIRCLE };
		case "running":
			return { label: "Syncing", cls: "badge-applied", icon: ICON_DOT_RING };
		case "partial_budget":
			return { label: "Paused (Neuron Cap)", cls: "badge-interview", icon: ICON_CLOCK };
		case "error":
			return { label: "Attention Needed", cls: "badge-err", icon: ICON_ALERT };
		default:
			return { label: "Ready", cls: "badge-closed", icon: ICON_MINUS_CIRCLE };
	}
}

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

function renderDocument(options: {
	title: string;
	body: string;
	topbar?: string;
	includePopoverPolyfill?: boolean;
}): string {
	const polyfillScript = options.includePopoverPolyfill
		? `<script type="module">${POPOVER_POLYFILL_SCRIPT}</script>`
		: "";

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="color-scheme" content="light dark" />
<script>${THEME_INIT_SCRIPT}</script>
<title>${escapeHtml(options.title)}</title>
<style>${BASE_STYLES}</style>
</head>
<body>
${options.topbar ?? ""}
${options.body}
<script>${CLIENT_SCRIPT}</script>
${polyfillScript}
</body>
</html>`;
}

export function renderLoginPage(options: {
	configured: boolean;
	missingSecrets: string[];
	callbackUrl?: string;
	notice?: { type: "ok" | "err" | "warn"; text: string } | null;
}): string {
	const noticeHtml = renderNotice(options.notice);

	const configWarning = !options.configured
		? `<div class="alert alert-warn" role="status">
				<span class="alert-icon">${ICON_ALERT}</span>
				<div class="alert-body">
					<strong>Configuration incomplete:</strong> Missing Worker secrets:
					<code>${escapeHtml(options.missingSecrets.join(", "))}</code>.
					Add them in <code>.dev.vars</code> for local dev or via Worker secrets before signing in.
				</div>
			</div>`
		: "";

	const oauthHelper =
		options.notice?.type === "err"
			? `<details class="helper" open>
					<summary>Google OAuth troubleshooting checklist</summary>
					<ul>
						<li>In Google Cloud Console → <strong>Google Auth Platform → Audience</strong>, set Publishing status to <strong>In production</strong> (or add your email under <em>Test users</em>).</li>
						<li>Enable both <strong>Gmail API</strong> and <strong>Google Sheets API</strong> under APIs &amp; Services.</li>
						<li>Ensure <code>${escapeHtml(options.callbackUrl ?? "/auth/callback")}</code> is listed under Authorized redirect URIs.</li>
					</ul>
				</details>`
			: "";

	const body = `
<main class="login-main">
	<section class="login-sheet">
		<div class="login-primary">
			<div class="login-header">
				<div class="brand">
					<div class="brand-mark">${BRAND_ICON_SVG}</div>
					<div class="brand-copy">
						<span class="brand-title">EmailAi</span>
						<span class="brand-sub">Personal Job Application Tracker</span>
					</div>
				</div>
				${renderThemeButton("btn btn-quiet btn-sm")}
			</div>

			<h1 class="login-heading">Track every job application automatically from Gmail</h1>
			<p class="login-copy">
				Reads your Inbox &amp; Sent application emails with Cloudflare Workers AI, stores structured history in D1, syncs live to Google Sheets, and exports clean <code>.xlsx</code> workbooks.
			</p>

			${noticeHtml}
			${configWarning}

			<div class="login-cta">
				${
					options.configured
						? `<a class="btn btn-google" href="/auth/google">${GOOGLE_G_SVG}<span>Sign in with Google</span></a>`
						: `<p class="muted">Set required secrets above to enable Google Sign-In.</p>`
				}
				<p class="field-hint">Read-only Gmail access · Locked to owner email</p>
			</div>

			${oauthHelper}
		</div>

		<aside class="login-specs">
			<h2 class="spec-heading">Pipeline capabilities</h2>
			<dl class="spec-list">
				<div class="spec-item">
					<dt>Gmail Inbox + Sent</dt>
					<dd>Catches direct applications sent alongside ATS confirmations and interview invites.</dd>
				</div>
				<div class="spec-item">
					<dt>Zero-Neuron Pre-filter</dt>
					<dd>Drops promotions, OTPs, and job-alert digests before calling Workers AI.</dd>
				</div>
				<div class="spec-item">
					<dt>Hybrid Google Sheets</dt>
					<dd>Updates application stage in place while preserving manual <code class="nowrap">User Notes</code>.</dd>
				</div>
				<div class="spec-item">
					<dt>Excel Export &amp; Cron</dt>
					<dd>Syncs automatically every 15 minutes with one-click <code>.xlsx</code> downloads.</dd>
				</div>
			</dl>
		</aside>
	</section>
</main>`;

	return renderDocument({
		title: "Sign In | EmailAi",
		body,
	});
}

export function renderDashboardPage(input: {
	userEmail: string;
	settings: AppSettingsRow;
	stats: DashboardStats;
	applications: ApplicationRow[];
	needsReview: NeedsReviewRow[];
	dailyNeuronSoftLimit: number;
	cfAccountId?: string;
	cfTokenSource?: "env" | "settings" | null;
	aiProvider?: BuiltinAiProviderId;
	aiBaseUrl?: string;
	aiPrimaryModel?: string;
	aiFallbackModel?: string;
	aiKeySource?: AiKeySource;
	notice?: { type: "ok" | "err" | "warn"; text: string } | null;
}): string {
	const {
		userEmail,
		settings,
		stats,
		applications,
		needsReview,
		dailyNeuronSoftLimit,
		cfAccountId = "",
		cfTokenSource = null,
		aiProvider = "workers-ai",
		aiBaseUrl = "",
		aiPrimaryModel = "",
		aiFallbackModel = "",
		aiKeySource = "none",
		notice,
	} = input;

	const noticeHtml = renderNotice(notice);
	const hasActualNeurons = stats.neuronUsageToday.actual_neurons !== null;
	const displayedNeurons = hasActualNeurons
		? (stats.neuronUsageToday.actual_neurons ?? 0)
		: stats.neuronUsageToday.estimated_neurons;
	const neuronRounded = Math.round(displayedNeurons);
	const neuronPct = Math.min(
		100,
		Math.round((displayedNeurons / Math.max(1, dailyNeuronSoftLimit)) * 100),
	);
	const neuronProgressCls = neuronPct >= 90 ? "is-err" : neuronPct >= 75 ? "is-warn" : "";

	const total = Math.max(1, stats.totalApplications);
	const activePipeline =
		stats.statusCounts.Assessment + stats.statusCounts.Interviewing + stats.statusCounts.Offer;
	const closedCount = stats.statusCounts.Rejected + stats.statusCounts.Withdrawn;
	const syncMeta = syncStatusMeta(settings.last_sync_status);

	const segmentBar =
		stats.totalApplications > 0
			? `<div class="seg-track" aria-hidden="true">
					<div class="seg seg-applied" style="--seg-w:${((stats.statusCounts.Applied / total) * 100).toFixed(2)}%;"></div>
					<div class="seg seg-assessment" style="--seg-w:${((stats.statusCounts.Assessment / total) * 100).toFixed(2)}%;"></div>
					<div class="seg seg-interview" style="--seg-w:${((stats.statusCounts.Interviewing / total) * 100).toFixed(2)}%;"></div>
					<div class="seg seg-offer" style="--seg-w:${((stats.statusCounts.Offer / total) * 100).toFixed(2)}%;"></div>
					<div class="seg seg-closed" style="--seg-w:${((closedCount / total) * 100).toFixed(2)}%;"></div>
				</div>`
			: `<div class="seg-track" aria-hidden="true"></div>`;

	const statusPills = [
		`<button class="filter-pill active" type="button" aria-pressed="true" data-status-filter="ALL">All (${stats.totalApplications})</button>`,
		`<button class="filter-pill" type="button" aria-pressed="false" data-status-filter="ACTIVE">Active (${stats.totalApplications - closedCount})</button>`,
		...APPLICATION_STATUSES.map(
			(s) =>
				`<button class="filter-pill" type="button" aria-pressed="false" data-status-filter="${escapeHtml(s)}">${escapeHtml(s)} (${stats.statusCounts[s]})</button>`,
		),
	].join("");

	const reviewSection =
		needsReview.length > 0
			? `<section class="panel panel-review">
					<div class="panel-header">
						<div>
							<h2 class="panel-title">${ICON_ALERT}<span>Needs Review (${needsReview.length})</span></h2>
							<p class="panel-desc">Uncertain or multi-role updates held here so your main sheet stays accurate.</p>
						</div>
					</div>
					<div class="review-list">
						${needsReview
							.map((item) => {
								const idSafe = escapeHtml(item.id);
								const reviewGmailHref = safeExternalUrl(item.gmail_link);
								return `<article class="review-item">
									<div class="review-top">
										<div>
											<div id="rev-subject-${idSafe}" class="review-subject">
												<span>${escapeHtml(item.subject)}</span>
												<span class="badge badge-interview">${ICON_CLOCK}<span>${
													item.confidence !== null
														? `${Math.round(item.confidence * 100)}% conf`
														: "Review"
												}</span></span>
											</div>
											<div class="review-meta">
												<time datetime="${escapeHtml(item.email_date)}">${escapeHtml(item.email_date.slice(0, 10))}</time> · ${escapeHtml(item.direction)} · ${escapeHtml(item.sender)}
											</div>
										</div>
										${
											reviewGmailHref
												? `<a class="btn btn-sm" href="${escapeHtml(reviewGmailHref)}" target="_blank" rel="noopener noreferrer">
														<span>Open in Gmail</span>
														<span class="visually-hidden"> for ${escapeHtml(item.subject)}</span>
														${ICON_EXTERNAL}
													</a>`
												: ""
										}
									</div>
									<p class="review-reason"><strong>Reason:</strong> ${escapeHtml(item.reason)}</p>
									<form class="review-form" method="post" action="/review/${idSafe}/approve" aria-labelledby="rev-subject-${idSafe}">
										<div class="field">
											<label for="rev-company-${idSafe}">Company</label>
											<input id="rev-company-${idSafe}" type="text" name="company" required placeholder="Acme Corp" value="${escapeHtml(item.suggested_company ?? "")}" />
										</div>
										<div class="field">
											<label for="rev-role-${idSafe}">Role</label>
											<input id="rev-role-${idSafe}" type="text" name="role" required placeholder="Software Engineer" value="${escapeHtml(item.suggested_role ?? "")}" />
										</div>
										<div class="field">
											<label for="rev-status-${idSafe}">Status</label>
											<select id="rev-status-${idSafe}" name="status">
												${APPLICATION_STATUSES.map(
													(st) =>
														`<option value="${escapeHtml(st)}"${
															(item.suggested_status ?? "Applied") === st ? " selected" : ""
														}>${escapeHtml(st)}</option>`,
												).join("")}
											</select>
										</div>
										<div class="review-actions">
											<button class="btn btn-primary btn-sm" type="submit">Approve &amp; Sync</button>
											<button class="btn btn-sm" type="submit" formaction="/review/${idSafe}/dismiss" formnovalidate>Dismiss</button>
										</div>
									</form>
								</article>`;
							})
							.join("")}
					</div>
				</section>`
			: "";

	const appRowsHtml =
		applications.length === 0
			? `<tr><td colspan="7"><div class="empty-state"><strong>No job applications tracked yet.</strong><br/>Click <strong>Sync Now</strong> above to scan your last ${settings.backfill_days} days of Gmail, or click <strong>Add Application</strong> to log one manually.</div></td></tr>`
			: applications
					.map((app) => {
						const searchBlob = [
							app.company,
							app.role,
							app.status,
							app.source_ats ?? "",
							app.location ?? "",
							app.contact ?? "",
							app.ai_summary ?? "",
							app.user_notes ?? "",
						]
							.join(" ")
							.toLowerCase();
						const badge = statusBadgeMeta(app.status);
						const appLabel = `${app.company} — ${app.role}`;
						const gmailHref = safeExternalUrl(app.gmail_link);
						const statusRank = STATUS_SORT_ORDER[app.status] ?? 99;

						return `<tr
							data-company="${escapeHtml(app.company)}"
							data-role="${escapeHtml(app.role)}"
							data-status="${escapeHtml(app.status)}"
							data-statusrank="${statusRank}"
							data-applied="${escapeHtml(app.applied_date)}"
							data-updated="${escapeHtml(app.last_updated)}"
							data-search="${escapeHtml(searchBlob)}"
						>
							<th scope="row">
								<div class="company-cell">
									<div class="avatar" aria-hidden="true">${escapeHtml(companyInitials(app.company))}</div>
									<div>
										<div class="company-name">${escapeHtml(app.company)}</div>
										${app.location ? `<div class="company-loc">${escapeHtml(app.location)}</div>` : ""}
									</div>
								</div>
							</th>
							<td data-label="Role">
								<div class="role-title">${escapeHtml(app.role)}</div>
								${app.ai_summary ? `<div class="summary-sub">${escapeHtml(app.ai_summary)}</div>` : ""}
								${app.user_notes ? `<div class="note-sub">Note: ${escapeHtml(app.user_notes)}</div>` : ""}
							</td>
							<td data-label="Status">
								<span class="badge ${badge.cls}">${badge.icon}<span>${escapeHtml(app.status)}</span></span>
							</td>
							<td class="num" data-label="Applied" data-value="${escapeHtml(app.applied_date)}">
								<time datetime="${escapeHtml(app.applied_date)}">${escapeHtml(app.applied_date)}</time>
							</td>
							<td class="num" data-label="Updated" data-value="${escapeHtml(app.last_updated)}">
								<time datetime="${escapeHtml(app.last_updated)}">${escapeHtml(app.last_updated)}</time>
							</td>
							<td data-label="Source">
								${app.source_ats ? `<span class="source-tag">${escapeHtml(app.source_ats)}</span>` : `<span class="muted">—</span>`}
							</td>
							<td data-label="Actions">
								<div class="row-actions">
									<button
										type="button"
										class="btn btn-sm btn-quiet js-edit-app-btn"
										data-app-id="${escapeHtml(app.id)}"
										data-company="${escapeHtml(app.company)}"
										data-role="${escapeHtml(app.role)}"
										data-status="${escapeHtml(app.status)}"
										data-location="${escapeHtml(app.location ?? "")}"
										data-source="${escapeHtml(app.source_ats ?? "")}"
										data-notes="${escapeHtml(app.user_notes ?? "")}"
									>
										<span>Edit</span>
										<span class="visually-hidden"> ${escapeHtml(appLabel)}</span>
									</button>
									${
										gmailHref
											? `<a class="btn btn-sm btn-quiet" href="${escapeHtml(gmailHref)}" target="_blank" rel="noopener noreferrer"><span>Thread</span><span class="visually-hidden"> for ${escapeHtml(appLabel)}</span>${ICON_EXTERNAL}</a>`
											: ""
									}
									<form
										class="inline-form js-confirm-form"
										method="post"
										action="/applications/${escapeHtml(app.id)}/delete"
										data-confirm-title="Remove ${escapeHtml(app.company)}?"
										data-confirm-body="This removes ${escapeHtml(app.role)} at ${escapeHtml(app.company)} from your tracker and Google Sheet, and marks the thread as not job-related."
										data-confirm-action="Remove application"
									>
										<button class="btn btn-sm btn-quiet" type="submit">
											<span>Remove</span>
											<span class="visually-hidden"> ${escapeHtml(appLabel)}</span>
										</button>
									</form>
								</div>
							</td>
						</tr>`;
					})
					.join("");

	const emptyFilterRowHtml =
		applications.length > 0
			? `<tr id="empty-filter-row" hidden>
					<td colspan="7">
						<div class="empty-state">
							<strong>No applications match this filter.</strong><br/>
							<button id="reset-filters" class="btn btn-sm empty-reset" type="button">Reset filters</button>
						</div>
					</td>
				</tr>`
			: "";

	const safeSpreadsheetUrl = safeExternalUrl(settings.spreadsheet_url);

	const topbar = `
<a href="#main-content" class="skip-link visually-hidden">Skip to main content</a>
<header class="topbar">
	<div class="topbar-inner">
		<a class="brand" href="/">
			<div class="brand-mark">${BRAND_ICON_SVG}</div>
			<div class="brand-copy">
				<span class="brand-title">EmailAi</span>
				<span class="brand-sub">
					<span class="dot-live" aria-hidden="true"></span>
					<span>${escapeHtml(userEmail)}</span>
				</span>
			</div>
		</a>
		<nav class="topbar-actions" aria-label="Workspace actions">
			<form id="sync-form" class="inline-form" method="post" action="/sync">
				<button id="sync-btn" class="btn btn-primary" type="submit">Sync Now</button>
			</form>
			${
				safeSpreadsheetUrl
					? `<a class="btn" href="${escapeHtml(safeSpreadsheetUrl)}" target="_blank" rel="noopener noreferrer"><span>Open Sheet</span>${ICON_EXTERNAL}</a>`
					: ""
			}
			<a id="export-xlsx-link" class="btn" href="/export.xlsx">Export .xlsx</a>
			<button id="menu-trigger" type="button" class="btn btn-quiet menu-trigger" popovertarget="workspace-menu" aria-expanded="false" aria-label="Workspace menu">
				${ICON_MENU}
				<span>Menu</span>
			</button>
			<div id="workspace-menu" class="workspace-menu" popover="auto">
				${renderThemeButton("menu-item")}
				<a class="menu-item" href="#settings-section">Sheet &amp; customization settings</a>
				<div class="menu-divider" role="separator"></div>
				<form class="inline-form" method="post" action="/auth/logout">
					<button class="menu-item" type="submit">Sign Out</button>
				</form>
			</div>
		</nav>
	</div>
</header>`;

	const lastSyncText = settings.last_sync_at
		? `<time datetime="${escapeHtml(settings.last_sync_at)}">${escapeHtml(settings.last_sync_at.replace("T", " ").slice(0, 16))} UTC</time>`
		: "Not synced yet";

	const body = `
<main id="main-content" class="page-main">
	<div class="page-intro">
		<h1 id="page-heading" tabindex="-1" class="page-title">Application Pipeline</h1>
		<p class="page-subtitle">${stats.totalApplications} tracked · ${activePipeline} active · ${needsReview.length} pending review</p>
	</div>

	${noticeHtml}

	<section class="metric-strip">
		<div class="metric-cell">
			<div class="metric-head"><span>Tracked Applications</span></div>
			<div class="metric-value">${stats.totalApplications}</div>
			${segmentBar}
			<div class="metric-sub">${stats.statusCounts.Applied} Applied · ${closedCount} Closed</div>
		</div>

		<div class="metric-cell">
			<div class="metric-head"><span>Active Pipeline</span></div>
			<div class="metric-value">${activePipeline}</div>
			<div class="metric-sub">${stats.statusCounts.Assessment} Assessment · ${stats.statusCounts.Interviewing} Interviewing · ${stats.statusCounts.Offer} Offer</div>
		</div>

		<div class="metric-cell">
			<div class="metric-head">
				<span>Sync Status</span>
				<span class="badge ${syncMeta.cls}">${syncMeta.icon}<span>${escapeHtml(syncMeta.label)}</span></span>
			</div>
			<div class="metric-value-sm">${lastSyncText}</div>
			<div class="metric-sub">
				Backfill: ${settings.backfill_completed === 1 ? "Complete" : `In progress (${settings.backfill_days}d)`} · Cron 15m
				${stats.pendingAiQueue > 0 ? `<br/>Queued for AI: <strong>${stats.pendingAiQueue}</strong>` : ""}
			</div>
			${settings.last_sync_error ? `<div class="metric-error">${escapeHtml(settings.last_sync_error)}</div>` : ""}
		</div>

		<div class="metric-cell">
			<div class="metric-head">
				<span>Workers AI Neurons (UTC)</span>
				${
					hasActualNeurons
						? `<span class="badge badge-offer">${ICON_CHECK_CIRCLE} Actual</span>`
						: `<span class="badge badge-closed">${ICON_CLOCK} Est.</span>`
				}
			</div>
			<div class="metric-value-sm">
				${displayedNeurons.toFixed(1)} <span class="metric-unit">/ ${dailyNeuronSoftLimit}</span>
			</div>
			<progress
				class="neuron-progress ${neuronProgressCls}"
				value="${Math.min(dailyNeuronSoftLimit, neuronRounded)}"
				max="${dailyNeuronSoftLimit}"
				aria-label="Daily Workers AI neuron usage"
			></progress>
			<div class="metric-sub">${
				hasActualNeurons
					? `Cloudflare actual · Est. ${stats.neuronUsageToday.estimated_neurons.toFixed(1)} · ${stats.totalProcessedEmails} emails`
					: `${stats.totalProcessedEmails} emails scanned · 10k free/day cap`
			}</div>
		</div>
	</section>

	${reviewSection}

	<section class="panel">
		<div class="panel-header">
			<div>
				<h2 id="apps-heading" class="panel-title">Applications (${applications.length})</h2>
				<p class="panel-desc" id="visible-count">${applications.length} of ${applications.length} shown</p>
			</div>
			<button id="open-add-app-btn" class="btn btn-primary btn-sm" type="button">
				${ICON_PLUS}
				<span>Add Application</span>
			</button>
		</div>

		<search class="filter-toolbar">
			<div class="pill-group">${statusPills}</div>
			<div class="search-box">
				<label for="app-search" class="visually-hidden">Search applications</label>
				<input
					id="app-search"
					class="search-input"
					type="search"
					autocorrect="off"
					autocapitalize="none"
					spellcheck="false"
					placeholder="Search company, role, notes, location..."
				/>
				<kbd class="kbd-hint" aria-hidden="true">/</kbd>
			</div>
		</search>

		<p id="table-status" role="status" class="visually-hidden"></p>

		<div class="table-wrap" tabindex="0" role="region" aria-labelledby="apps-heading">
			<table id="apps-table">
				<caption class="visually-hidden">Tracked job applications</caption>
				<thead>
					<tr>
						<th scope="col" data-sort="company" data-type="text">
							<button type="button" class="sort-btn" commandfor="apps-table" command="--sort" aria-description="Sortable">
								<span>Company</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col">Role &amp; Summary</th>
						<th scope="col" data-sort="status" data-type="text">
							<button type="button" class="sort-btn" commandfor="apps-table" command="--sort" aria-description="Sortable">
								<span>Status</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col" data-sort="applied" data-type="date" aria-sort="descending">
							<button type="button" class="sort-btn" commandfor="apps-table" command="--sort" aria-description="Sortable">
								<span>Applied</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col" data-sort="updated" data-type="date">
							<button type="button" class="sort-btn" commandfor="apps-table" command="--sort" aria-description="Sortable">
								<span>Updated</span>
								${ICON_SORT}
							</button>
						</th>
						<th scope="col">Source</th>
						<th scope="col">Actions</th>
					</tr>
				</thead>
				<tbody id="apps-tbody">
					${appRowsHtml}
					${emptyFilterRowHtml}
				</tbody>
			</table>
		</div>
	</section>

	<section id="settings-section" class="panel">
		<div class="panel-header">
			<div>
				<h2 id="settings-heading" class="panel-title">Google Sheet, Customization &amp; Backfill</h2>
				<p class="panel-desc">Manage spreadsheet sync, Gmail account links, AI confidence thresholds, and sender exclusions.</p>
			</div>
			${
				safeSpreadsheetUrl
					? `<a class="btn btn-sm" href="${escapeHtml(safeSpreadsheetUrl)}" target="_blank" rel="noopener noreferrer"><span>Open Connected Sheet</span>${ICON_EXTERNAL}</a>`
					: `<span class="field-hint">A formatted Google Sheet is auto-created on your first Sync.</span>`
			}
		</div>

		<form method="post" action="/settings" aria-labelledby="settings-heading">
			<div class="settings-grid">
				<fieldset class="settings-fieldset">
					<legend>Target Google Sheet</legend>
					<div class="field">
						<label for="spreadsheet_input">Google Sheet URL or ID</label>
						<p id="sheet-help" class="field-hint">Leave blank to keep your current sheet, or paste an existing URL/ID. Manual edits in <code class="nowrap">User Notes</code> are preserved.</p>
						<div class="settings-actions">
							<input
								id="spreadsheet_input"
								class="input-grow"
								type="text"
								name="spreadsheet_input"
								aria-describedby="sheet-help"
								autocorrect="off"
								autocapitalize="none"
								spellcheck="false"
								placeholder="Sheet URL or ID (optional)"
							/>
							<button class="btn btn-sm" type="submit" name="action" value="create_sheet">Create New Sheet</button>
						</div>
					</div>
				</fieldset>

				<fieldset class="settings-fieldset">
					<legend>Gmail Backfill Window</legend>
					<div class="field">
						<label for="backfill_days">Lookback days</label>
						<p id="backfill-help" class="field-hint">How many past days of Inbox + Sent emails to scan on setup or re-run.</p>
						<div class="settings-actions">
							<input
								id="backfill_days"
								class="input-days"
								type="number"
								inputmode="numeric"
								name="backfill_days"
								min="1"
								max="3650"
								value="${settings.backfill_days}"
								aria-describedby="backfill-help"
							/>
							<button class="btn btn-primary btn-sm" type="submit" name="action" value="save">Save Settings</button>
							<button class="btn btn-sm" type="submit" name="action" value="rerun_backfill">Re-run Backfill</button>
						</div>
					</div>
				</fieldset>
			</div>
		</form>

		<form method="post" action="/settings" class="cf-analytics-form" aria-labelledby="cf-analytics-legend">
			<fieldset class="settings-fieldset">
				<legend id="cf-analytics-legend">Cloudflare Actual Neurons (GraphQL Analytics)</legend>
				<div class="settings-head-row">
					<span class="field-hint">${
						cfTokenSource === "env"
							? 'Using Worker secret <code class="nowrap">CLOUDFLARE_API_TOKEN</code>.'
							: cfTokenSource === "settings"
								? "Connected with an AES-256-GCM encrypted token."
								: "Optional: connect a read-only token to track actual Cloudflare billing Neurons instead of local estimates."
					}</span>
					${
						cfTokenSource
							? `<span class="badge badge-offer">${ICON_CHECK_CIRCLE} Connected</span>`
							: `<span class="badge badge-closed">${ICON_MINUS_CIRCLE} Not connected</span>`
					}
				</div>
				<div class="settings-grid">
					<div class="field">
						<label for="cf_account_id">Cloudflare Account ID</label>
						<p id="cf-account-help" class="field-hint">32-character Account ID from your Cloudflare Dashboard URL or Workers &amp; Pages overview.</p>
						<input
							id="cf_account_id"
							type="text"
							name="cf_account_id"
							aria-describedby="cf-account-help"
							autocomplete="off"
							autocorrect="off"
							autocapitalize="none"
							spellcheck="false"
							placeholder="32-character Cloudflare Account ID"
							value="${escapeHtml(cfAccountId)}"
						/>
					</div>
					<div class="field">
						<label for="cf_api_token">Cloudflare API Token (read-only)</label>
						<p id="cf-token-help" class="field-hint">Create a custom token in Cloudflare Dashboard with <code class="nowrap">Account &rarr; Account Analytics &rarr; Read</code>${cfAccountId ? ` for account <code class="nowrap">${escapeHtml(cfAccountId)}</code>` : ""}.</p>
						<div class="settings-actions">
							<input
								id="cf_api_token"
								class="input-grow"
								type="password"
								name="cf_api_token"
								aria-describedby="cf-token-help"
								autocomplete="off"
								autocorrect="off"
								autocapitalize="none"
								spellcheck="false"
								enterkeyhint="done"
								placeholder="${cfTokenSource ? "Paste new token to replace stored token" : "Paste Cloudflare Account Analytics API token"}"
							/>
							<button class="btn btn-primary btn-sm" type="submit" name="action" value="save_cf_token">Connect Token</button>
							${
								cfTokenSource
									? `<button class="btn btn-sm" type="submit" name="action" value="refresh_cf_neurons">Refresh Actual</button>`
									: ""
							}
							${
								cfTokenSource === "settings"
									? `<button class="btn btn-sm btn-danger" type="submit" name="action" value="clear_cf_token">Remove Token</button>`
									: ""
							}
						</div>
					</div>
				</div>
			</fieldset>
		</form>

		<form method="post" action="/settings" class="cf-analytics-form" aria-labelledby="customization-legend">
			<fieldset class="settings-fieldset">
				<legend id="customization-legend">Inbox &amp; AI Customization</legend>
				<div class="settings-grid">
					<div class="field">
						<label for="confidence_threshold">Auto-log AI confidence threshold</label>
						<p id="conf-help" class="field-hint">Detections below this threshold are held in <strong>Needs Review</strong> (default <code>0.70</code>).</p>
						<input
							id="confidence_threshold"
							class="input-days"
							type="number"
							name="confidence_threshold"
							min="0.50"
							max="0.95"
							step="0.05"
							value="${(settings.confidence_threshold ?? 0.7).toFixed(2)}"
							aria-describedby="conf-help"
						/>
					</div>
					<div class="field">
						<label for="gmail_account_index">Gmail browser account slot (u/0 &ndash; u/9)</label>
						<p id="gmail-slot-help" class="field-hint">Choose which signed-in Chrome/Gmail slot <strong>Thread</strong> links open (<code>0</code> for primary).</p>
						<input
							id="gmail_account_index"
							class="input-days"
							type="number"
							inputmode="numeric"
							name="gmail_account_index"
							min="0"
							max="9"
							value="${settings.gmail_account_index ?? 0}"
							aria-describedby="gmail-slot-help"
						/>
					</div>
				</div>
				<div class="field">
					<label for="ignored_senders">Custom ignored senders or domains (0 Neurons)</label>
					<p id="ignore-help" class="field-hint">Comma or newline-separated addresses or domains skipped deterministically before calling Workers AI.</p>
					<textarea
						id="ignored_senders"
						name="ignored_senders"
						rows="2"
						aria-describedby="ignore-help"
						placeholder="alerts@example.com, noisyboard.io"
					>${escapeHtml(settings.ignored_senders ?? "")}</textarea>
				</div>
				<div class="settings-actions">
					<button class="btn btn-primary btn-sm" type="submit" name="action" value="save_customization">Save Customization</button>
				</div>
			</fieldset>
		</form>

		<form method="post" action="/settings" class="cf-analytics-form" aria-labelledby="ai-provider-legend">
			<fieldset class="settings-fieldset">
				<legend id="ai-provider-legend">AI Provider &amp; Model Routing</legend>
				<div class="settings-head-row">
					<span class="field-hint">${
						aiProvider === "workers-ai"
							? 'Active: <code class="nowrap">workers-ai</code> (uses built-in Cloudflare Neurons binding).'
							: aiKeySource === "env"
								? `Active: <code class="nowrap">${escapeHtml(aiProvider)}</code> using Worker secret API key.`
								: aiKeySource === "settings"
									? `Active: <code class="nowrap">${escapeHtml(aiProvider)}</code> using AES-256-GCM encrypted key.`
									: `Active: <code class="nowrap">${escapeHtml(aiProvider)}</code> (no stored key configured).`
					}</span>
					<span class="badge ${aiProvider === "workers-ai" || aiKeySource !== "none" ? "badge-offer" : "badge-closed"}">${escapeHtml(aiProvider)}</span>
				</div>
				<div class="settings-grid">
					<div class="field">
						<label for="ai_provider">AI Provider</label>
						<select id="ai_provider" name="ai_provider">
							${BUILTIN_AI_PROVIDERS.map(
								(p) =>
									`<option value="${escapeHtml(p)}"${aiProvider === p ? " selected" : ""}>${escapeHtml(p)}</option>`,
							).join("")}
						</select>
					</div>
					<div class="field">
						<label for="ai_base_url">Custom Base URL (optional)</label>
						<input
							id="ai_base_url"
							type="url"
							name="ai_base_url"
							autocorrect="off"
							autocapitalize="none"
							spellcheck="false"
							value="${escapeHtml(aiBaseUrl)}"
							placeholder="Required for openai-compatible (e.g. https://openrouter.ai/api/v1)"
						/>
					</div>
					<div class="field">
						<label for="ai_primary_model">Primary Model (supports provider:model)</label>
						<input
							id="ai_primary_model"
							type="text"
							name="ai_primary_model"
							autocorrect="off"
							autocapitalize="none"
							spellcheck="false"
							value="${escapeHtml(settings.ai_primary_model ?? "")}"
							placeholder="${escapeHtml(aiPrimaryModel || "Default for provider")}"
						/>
					</div>
					<div class="field">
						<label for="ai_fallback_model">Fallback / Escalation Model</label>
						<input
							id="ai_fallback_model"
							type="text"
							name="ai_fallback_model"
							autocorrect="off"
							autocapitalize="none"
							spellcheck="false"
							value="${escapeHtml(settings.ai_fallback_model ?? "")}"
							placeholder="${escapeHtml(aiFallbackModel || "Default for provider")}"
						/>
					</div>
				</div>
				<div class="field">
					<label for="ai_api_key">Provider API Key (encrypted at rest for BYOK providers)</label>
					<div class="settings-actions">
						<input
							id="ai_api_key"
							class="input-grow"
							type="password"
							name="ai_api_key"
							autocomplete="off"
							autocorrect="off"
							autocapitalize="none"
							spellcheck="false"
							placeholder="${aiKeySource !== "none" ? "Paste new key to replace stored/env key" : "Paste Gemini, OpenAI, Anthropic, or compatible API key"}"
						/>
						<button class="btn btn-primary btn-sm" type="submit" name="action" value="save_ai_provider">Save AI Provider</button>
						${
							aiKeySource === "settings"
								? `<button class="btn btn-sm btn-danger" type="submit" name="action" value="clear_ai_api_key">Clear Key</button>`
								: ""
						}
					</div>
				</div>
			</fieldset>
		</form>
	</section>

	<dialog id="add-app-dialog" class="dialog-wide" closedby="any" aria-labelledby="add-app-title">
		<h2 id="add-app-title" class="dialog-title">Add Job Application</h2>
		<p class="dialog-body">Log a portal, referral, or offline application directly to D1 and Google Sheets.</p>
		<form method="post" action="/applications" class="dialog-form">
			<div class="settings-grid">
				<div class="field">
					<label for="add-company">Company</label>
					<input id="add-company" type="text" name="company" required placeholder="Stripe" />
				</div>
				<div class="field">
					<label for="add-role">Role</label>
					<input id="add-role" type="text" name="role" required placeholder="Backend Engineer" />
				</div>
				<div class="field">
					<label for="add-status">Status</label>
					<select id="add-status" name="status">
						${APPLICATION_STATUSES.map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join("")}
					</select>
				</div>
				<div class="field">
					<label for="add-date">Applied Date</label>
					<input id="add-date" type="date" name="applied_date" value="${new Date().toISOString().slice(0, 10)}" />
				</div>
				<div class="field">
					<label for="add-source">Source / ATS</label>
					<input id="add-source" type="text" name="source_ats" placeholder="Company Portal, Referral, LinkedIn..." />
				</div>
				<div class="field">
					<label for="add-location">Location</label>
					<input id="add-location" type="text" name="location" placeholder="Bengaluru / Remote" />
				</div>
			</div>
			<div class="field">
				<label for="add-notes">User Notes (synced to Sheet &amp; .xlsx)</label>
				<textarea id="add-notes" name="user_notes" rows="2" placeholder="Recruiter contact, referral link, or interview prep notes..."></textarea>
			</div>
			<div class="dialog-actions">
				<button class="btn" type="button" data-close-dialog="add-app-dialog">Cancel</button>
				<button class="btn btn-primary" type="submit">Add Application</button>
			</div>
		</form>
	</dialog>

	<dialog id="edit-app-dialog" class="dialog-wide" closedby="any" aria-labelledby="edit-app-title">
		<h2 id="edit-app-title" class="dialog-title">Edit Application</h2>
		<p class="dialog-body">Update stage, role details, or notes — synced with D1, Google Sheets, and .xlsx export.</p>
		<form id="edit-app-form" method="post" action="/applications/placeholder/update" class="dialog-form">
			<div class="settings-grid">
				<div class="field">
					<label for="edit-company">Company</label>
					<input id="edit-company" type="text" name="company" required />
				</div>
				<div class="field">
					<label for="edit-role">Role</label>
					<input id="edit-role" type="text" name="role" required />
				</div>
				<div class="field">
					<label for="edit-status">Status</label>
					<select id="edit-status" name="status">
						${APPLICATION_STATUSES.map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join("")}
					</select>
				</div>
				<div class="field">
					<label for="edit-location">Location</label>
					<input id="edit-location" type="text" name="location" placeholder="Remote / Hybrid" />
				</div>
				<div class="field">
					<label for="edit-source">Source / ATS</label>
					<input id="edit-source" type="text" name="source_ats" placeholder="Greenhouse, Referral..." />
				</div>
			</div>
			<div class="field">
				<label for="edit-notes">User Notes</label>
				<textarea id="edit-notes" name="user_notes" rows="3" placeholder="Add interview dates, compensation range, or follow-up notes..."></textarea>
			</div>
			<div class="dialog-actions">
				<button class="btn" type="button" data-close-dialog="edit-app-dialog">Cancel</button>
				<button class="btn btn-primary" type="submit">Save Changes</button>
			</div>
		</form>
	</dialog>

	<dialog id="confirm-dialog" closedby="any" aria-labelledby="confirm-title" aria-describedby="confirm-desc">
		<h2 id="confirm-title" class="dialog-title">Confirm removal</h2>
		<p id="confirm-desc" class="dialog-body">Remove this application from your tracker?</p>
		<form method="dialog" class="dialog-actions">
			<button class="btn" value="cancel" autofocus>Keep</button>
			<button id="confirm-submit-btn" class="btn btn-danger" value="confirm">Remove application</button>
		</form>
	</dialog>
</main>`;

	return renderDocument({
		title: "Job Tracker | EmailAi",
		topbar,
		body,
		includePopoverPolyfill: true,
	});
}
