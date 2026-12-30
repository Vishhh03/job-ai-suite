import { env, exports } from "cloudflare:workers";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { signPayload } from "../src/auth/crypto.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/googleOAuth.ts";
import { listSources, upsertJob } from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { doesEmailAppMatchJob } from "../src/sync/emailAiSync.ts";

describe("Public job board, API filters, .xlsx export, and admin OAuth gates", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.batch([
			env.DB.prepare("DELETE FROM scrape_runs"),
			env.DB.prepare("DELETE FROM jobs"),
			env.DB.prepare("DELETE FROM scrape_candidates"),
			env.DB.prepare("DELETE FROM seen_postings"),
			env.DB.prepare("DELETE FROM daily_usage"),
		]);

		await upsertJob(env.DB, {
			id: "job_ng_india",
			source_id: "src_netgear_ashby",
			external_id: "ext_1",
			dedup_fingerprint: "netgear::software engineer::india",
			company: "NETGEAR",
			title: "Software Engineer - Insight",
			role_category: "Backend",
			experience_label: "1-2 years",
			exp_min_years: 1,
			exp_max_years: 2,
			exp_clarity: "explicit",
			is_stretch: false,
			location: "Chennai, India",
			region_tag: "India",
			is_india_or_remote: true,
			work_mode: "Hybrid",
			tech_stack: ["Go", "Docker", "Kubernetes"],
			salary_text: null,
			ai_summary: "Builds Insight cloud microservices in Go.",
			evidence_quote: "1-2 years of backend development experience",
			job_url: "https://jobs.ashbyhq.com/netgear/1",
			apply_url: "https://jobs.ashbyhq.com/netgear/1/application",
			source_name: "NETGEAR Careers",
			confidence: 0.94,
			decision_model: "@cf/ibm-granite/granite-4.0-h-micro",
			extract_model: "@cf/zai-org/glm-4.7-flash",
			posted_at: "2026-12-16T00:00:00.000Z",
		});

		await upsertJob(env.DB, {
			id: "job_us_stretch",
			source_id: "src_cloudflare_gh",
			external_id: "ext_2",
			dedup_fingerprint: "cloudflare::devops engineer::us",
			company: "Cloudflare",
			title: "Systems / DevOps Engineer",
			role_category: "DevOps / SRE",
			experience_label: "1-3 years",
			exp_min_years: 1,
			exp_max_years: 3,
			exp_clarity: "explicit",
			is_stretch: true,
			location: "Austin, TX",
			region_tag: "US",
			is_india_or_remote: false,
			work_mode: "Hybrid",
			tech_stack: ["Linux", "Terraform"],
			salary_text: "$125k - $150k",
			ai_summary: "Maintains edge automation pipelines.",
			evidence_quote: "1-3 years systems or DevOps experience",
			job_url: "https://boards.greenhouse.io/cloudflare/jobs/2",
			apply_url: "https://boards.greenhouse.io/cloudflare/jobs/2",
			source_name: "Cloudflare Careers",
			confidence: 0.89,
			decision_model: "@cf/ibm-granite/granite-4.0-h-micro",
			extract_model: "@cf/zai-org/glm-4.7-flash",
			posted_at: "2026-12-15T00:00:00.000Z",
		});

		await upsertJob(env.DB, {
			id: "job_eu_stretch",
			source_id: "src_grafana_gh",
			external_id: "ext_3",
			dedup_fingerprint: "grafana::platform engineer::europe",
			company: "Grafana Labs",
			title: "Platform Engineer",
			role_category: "Cloud / Platform",
			experience_label: "1-3 years",
			exp_min_years: 1,
			exp_max_years: 3,
			exp_clarity: "explicit",
			is_stretch: true,
			location: "Remote (EMEA / UK)",
			region_tag: "Europe",
			is_india_or_remote: false,
			work_mode: "Remote",
			tech_stack: ["Kubernetes", "Go"],
			salary_text: null,
			ai_summary: "Builds Grafana Cloud Kubernetes clusters.",
			evidence_quote: "1-3 years platform engineering experience",
			job_url: "https://boards.greenhouse.io/grafanalabs/jobs/3",
			apply_url: "https://boards.greenhouse.io/grafanalabs/jobs/3",
			source_name: "Grafana Labs Careers",
			confidence: 0.9,
			decision_model: "@cf/ibm-granite/granite-4.0-h-micro",
			extract_model: "@cf/meta/llama-4-scout-17b-16e-instruct",
			posted_at: "2026-12-15T00:00:00.000Z",
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("serves public job board HTML, JSON API filters, and valid .xlsx export without auth", async () => {
		const htmlRes = await exports.default.fetch("https://example.com/");
		expect(htmlRes.status).toBe(200);
		const html = await htmlRes.text();
		expect(html).toContain("NETGEAR");
		expect(html).toContain("Software Engineer - Insight");
		expect(html).not.toContain("Austin, TX");
		expect(html).toContain("Admin Sign In");
		expect(html).not.toContain('id="admin-section"');
		expect(html).not.toContain("NETGEAR only");
		expect(html).not.toContain("NETGEAR Roles");
		expect(html).not.toContain("NETGEAR &amp;");
		expect(html).toContain('id="tab-openings"');
		expect(html).toContain('id="tab-sources"');
		expect(html).toContain("Companies &amp; Sources");
		expect(html).toContain('id="panel-sources"');
		expect(html).toContain('hidden="until-found"');
		expect(html).toContain("https://www.netgear.com/about/careers/");
		expect(html).toContain("https://www.cloudflare.com/careers/jobs/");
		expect(html).toContain("https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs");

		const indiaRemoteRes = await exports.default.fetch(
			"https://example.com/api/jobs?region=INDIA_REMOTE",
		);
		expect(indiaRemoteRes.status).toBe(200);
		const indiaJson = (await indiaRemoteRes.json()) as {
			count: number;
			jobs: Array<{ company: string }>;
		};
		expect(indiaJson.count).toBe(1);
		expect(indiaJson.jobs[0]?.company).toBe("NETGEAR");

		const allEligibleRes = await exports.default.fetch("https://example.com/api/jobs?region=ALL");
		const allEligibleJson = (await allEligibleRes.json()) as {
			count: number;
			jobs: Array<{ regionTag: string }>;
		};
		expect(allEligibleJson.count).toBe(2);
		expect(allEligibleJson.jobs.some((j) => j.regionTag === "US")).toBe(false);

		const strictOnlyRes = await exports.default.fetch(
			"https://example.com/api/jobs?region=ALL&includeStretch=0",
		);
		const strictJson = (await strictOnlyRes.json()) as { count: number };
		expect(strictJson.count).toBe(1);

		const xlsxRes = await exports.default.fetch("https://example.com/export.xlsx");
		expect(xlsxRes.status).toBe(200);
		const entries = unzipSync(new Uint8Array(await xlsxRes.arrayBuffer()));
		const contentTypesXml = strFromU8(entries["[Content_Types].xml"]!);
		expect(contentTypesXml).toContain(
			'ContentType="application/vnd.openxmlformats-package.relationships+xml"',
		);
		const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
		expect(sheetXml).toContain("Software Engineer - Insight");
		expect(sheetXml).toContain("Stretch (1-3y)");
		expect(sheetXml).not.toContain("Austin, TX");

		const filteredXlsxRes = await exports.default.fetch(
			"https://example.com/export.xlsx?region=INDIA_REMOTE",
		);
		const filteredEntries = unzipSync(new Uint8Array(await filteredXlsxRes.arrayBuffer()));
		const filteredSheetXml = strFromU8(filteredEntries["xl/worksheets/sheet1.xml"]!);
		expect(filteredSheetXml).toContain("Software Engineer - Insight");
		expect(filteredSheetXml).not.toContain("Grafana Labs");
	});

	it("blocks unauthenticated admin actions and allows authenticated ALLOWED_EMAIL source CRUD", async () => {
		const unauthStatus = await exports.default.fetch("https://example.com/api/admin/status");
		expect(unauthStatus.status).toBe(401);

		const wrongSession = await signPayload(
			{ email: "intruder@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const wrongRes = await exports.default.fetch("https://example.com/api/admin/status", {
			headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(wrongSession)}` },
		});
		expect(wrongRes.status).toBe(401);

		const adminSession = await signPayload(
			{ email: env.ALLOWED_EMAIL, exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminSession)}`,
			Origin: "https://example.com",
		};

		const adminHtmlRes = await exports.default.fetch("https://example.com/", {
			headers: authHeaders,
		});
		expect(adminHtmlRes.status).toBe(200);
		const adminHtml = await adminHtmlRes.text();
		expect(adminHtml).toContain('id="admin-section"');

		// Reject cross-origin POSTs even with valid cookie.
		const csrfRes = await exports.default.fetch("https://example.com/admin/sources", {
			method: "POST",
			headers: {
				Cookie: authHeaders.Cookie,
				Origin: "https://evil.example",
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: "name=Bad&adapter_type=ashby&source_url=https://api.ashbyhq.com/x",
		});
		expect(csrfRes.status).toBe(403);

		const form = new URLSearchParams({
			name: "Custom Ashby Board",
			company: "CustomCo",
			adapter_type: "ashby",
			source_url: "https://api.ashbyhq.com/posting-api/job-board/customco",
		});
		const addRes = await exports.default.fetch("https://example.com/admin/sources", {
			method: "POST",
			headers: {
				...authHeaders,
				"Content-Type": "application/x-www-form-urlencoded",
			},
			body: form.toString(),
			redirect: "manual",
		});
		expect(addRes.status).toBe(303);

		const sources = await listSources(env.DB, false);
		expect(sources.some((s) => s.name === "Custom Ashby Board")).toBe(true);
	});

	it("supports manual Applied/Unmark actions, Show Applied toggle, and automatic EmailAi sync", async () => {
		expect(
			doesEmailAppMatchJob(
				{ company: "Stripe", title: "Software Engineer, New Grad" },
				{
					company: "Stripe",
					normalized_company: "stripe",
					role: "Software Engineer, New Grad",
					normalized_role: "software engineer new grad",
				},
			),
		).toBe(true);
		expect(
			doesEmailAppMatchJob(
				{ company: "Stripe", title: "Software Engineer, Payments" },
				{
					company: "Stripe",
					normalized_company: "stripe",
					role: "Software Engineer, New Grad",
					normalized_role: "software engineer new grad",
				},
			),
		).toBe(false);

		const adminSession = await signPayload(
			{ email: env.ALLOWED_EMAIL, exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminSession)}`,
			Origin: "https://example.com",
		};

		// 1. Mark NETGEAR job as Applied via form endpoint
		const markApplied = await exports.default.fetch(
			"https://example.com/admin/jobs/job_ng_india/status",
			{
				method: "POST",
				headers: { ...authHeaders, "Content-Type": "application/x-www-form-urlencoded" },
				body: "status=applied",
				redirect: "manual",
			},
		);
		expect(markApplied.status).toBe(303);

		// Default /api/jobs hides applied jobs, while ?includeApplied=1 returns them with status="applied".
		const openOnlyRes = await exports.default.fetch("https://example.com/api/jobs?region=ALL");
		const openOnlyJson = (await openOnlyRes.json()) as {
			count: number;
			jobs: Array<{ id: string; status: string }>;
		};
		expect(openOnlyJson.count).toBe(1);
		expect(openOnlyJson.jobs[0]?.id).toBe("job_eu_stretch");

		const withAppliedRes = await exports.default.fetch(
			"https://example.com/api/jobs?region=ALL&includeApplied=1",
		);
		const withAppliedJson = (await withAppliedRes.json()) as {
			count: number;
			jobs: Array<{ id: string; status: string }>;
		};
		expect(withAppliedJson.count).toBe(2);
		expect(withAppliedJson.jobs.find((j) => j.id === "job_ng_india")?.status).toBe("applied");

		const pageRes = await exports.default.fetch("https://example.com/", { headers: authHeaders });
		const pageHtml = await pageRes.text();
		expect(pageHtml).toContain("Show Applied (1)");
		expect(pageHtml).toContain("Sync Applied (EmailAi)");
		expect(pageHtml).toContain("Unmark");

		// 2. Seed EmailAi D1 applications and trigger /admin/sync-applied to auto-mark Grafana job
		await env.EMAILAI_DB.prepare(
			"CREATE TABLE IF NOT EXISTS applications (id TEXT PRIMARY KEY, company TEXT NOT NULL, normalized_company TEXT NOT NULL, role TEXT NOT NULL, normalized_role TEXT NOT NULL, status TEXT NOT NULL, applied_date TEXT NOT NULL)",
		).run();
		await env.EMAILAI_DB.prepare(
			`INSERT OR REPLACE INTO applications (id, company, normalized_company, role, normalized_role, status, applied_date)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
			.bind(
				"app_grafana_1",
				"Grafana Labs",
				"grafana",
				"Platform Engineer",
				"platform engineer",
				"Applied",
				"2026-12-20",
			)
			.run();

		const syncRes = await exports.default.fetch("https://example.com/admin/sync-applied", {
			method: "POST",
			headers: authHeaders,
			redirect: "manual",
		});
		expect(syncRes.status).toBe(303);
		expect(syncRes.headers.get("Location")).toContain("marked+1+matching");

		const afterSyncOpen = await exports.default.fetch("https://example.com/api/jobs?region=ALL");
		const afterSyncJson = (await afterSyncOpen.json()) as { count: number };
		expect(afterSyncJson.count).toBe(0);
	});

	it("handles invalid Cloudflare tokens gracefully and persists candidate profile customization", async () => {
		const adminSession = await signPayload(
			{ email: env.ALLOWED_EMAIL, exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminSession)}`,
			Origin: "https://example.com",
		};

		vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
			new Response("Invalid token", { status: 403 }),
		);

		const badTokenForm = new FormData();
		badTokenForm.set("action", "save_cf_token");
		badTokenForm.set("cf_account_id", "0123456789abcdef0123456789abcdef");
		badTokenForm.set("cf_api_token", "bad_token");

		const badTokenRes = await exports.default.fetch("https://example.com/admin/settings", {
			method: "POST",
			headers: authHeaders,
			body: badTokenForm,
			redirect: "manual",
		});
		expect(badTokenRes.status).toBe(303);
		const badRedirect = new URL(badTokenRes.headers.get("Location") || "");
		expect(badRedirect.searchParams.get("noticeType")).toBe("err");
		expect(badRedirect.searchParams.get("notice")).toContain("Cloudflare token check failed");

		const prefForm = new FormData();
		prefForm.set("action", "save_preferences");
		prefForm.set("max_exp_years", "5");
		prefForm.set("strict_india_eligibility", "0");
		prefForm.set("default_region_filter", "ALL");
		prefForm.set("include_stretch_by_default", "0");

		const prefRes = await exports.default.fetch("https://example.com/admin/settings", {
			method: "POST",
			headers: authHeaders,
			body: prefForm,
			redirect: "manual",
		});
		expect(prefRes.status).toBe(303);

		const globalJobsRes = await exports.default.fetch("https://example.com/api/jobs?region=ALL");
		const globalJobsJson = (await globalJobsRes.json()) as {
			count: number;
			jobs: Array<{ regionTag: string }>;
		};
		expect(globalJobsJson.jobs.some((j) => j.regionTag === "US")).toBe(true);
	});
});
