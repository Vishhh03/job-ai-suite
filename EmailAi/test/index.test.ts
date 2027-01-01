import { env, exports } from "cloudflare:workers";
import { unzipSync, strFromU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
	decryptSecretValue,
	encryptSecretValue,
	signPayload,
	timingSafeStringEqual,
} from "../src/auth/crypto.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/googleOAuth.ts";
import {
	getDailyNeuronUsage,
	getOrCreateSettings,
	insertApplication,
	insertNeedsReview,
} from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { buildJobTrackerXlsx } from "../src/export/xlsx.ts";

describe("Crypto, Auth, Routes, and .xlsx export", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.batch([
			env.DB.prepare("DELETE FROM needs_review"),
			env.DB.prepare("DELETE FROM applications"),
			env.DB.prepare("DELETE FROM processed_emails"),
			env.DB.prepare("DELETE FROM daily_neuron_usage"),
			env.DB.prepare("DELETE FROM app_settings"),
		]);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("encrypts/decrypts secrets with AES-GCM and compares strings in constant time", async () => {
		const secret = env.SESSION_SECRET;
		const ciphertext = await encryptSecretValue("refresh_token_abc_123", secret);
		expect(ciphertext).not.toContain("refresh_token_abc_123");
		expect(await decryptSecretValue(ciphertext, secret)).toBe("refresh_token_abc_123");
		expect(await timingSafeStringEqual("applicant@gmail.com", "applicant@gmail.com")).toBe(true);
		expect(await timingSafeStringEqual("applicant@gmail.com", "other@gmail.com")).toBe(false);
	});

	it("protects private endpoints and allows authenticated owner access including .xlsx download", async () => {
		const headHealthRes = await exports.default.fetch("https://example.com/health", {
			method: "HEAD",
		});
		expect(headHealthRes.status).toBe(200);

		const healthRes = await exports.default.fetch("https://example.com/health");
		expect(healthRes.status).toBe(200);
		expect(await healthRes.json()).toEqual({ ok: true });

		const loginRes = await exports.default.fetch("https://example.com/");
		expect(loginRes.status).toBe(200);
		const loginHtml = await loginRes.text();
		expect(loginHtml).toContain("Sign in with Google");
		expect(loginHtml).toContain("Zero-Neuron Pre-filter");

		const unauthApi = await exports.default.fetch("https://example.com/api/status");
		expect(unauthApi.status).toBe(401);

		const wrongSession = await signPayload(
			{ email: "attacker@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const wrongRes = await exports.default.fetch("https://example.com/api/status", {
			headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(wrongSession)}` },
		});
		expect(wrongRes.status).toBe(401);

		await insertApplication(env.DB, {
			id: "app_test1",
			company: "Acme & Co <Tech>",
			normalized_company: "acme co tech",
			role: "Software Engineer",
			normalized_role: "software engineer",
			status: "Interviewing",
			applied_date: "2026-12-01",
			last_updated: "2026-12-05",
			last_email_at: "2026-12-05T10:00:00.000Z",
			source_ats: "Greenhouse",
			location: "Remote",
			contact: "hr@acme.dev",
			ai_summary: "Technical round scheduled",
			gmail_thread_id: "thr_1",
			gmail_link: "https://mail.google.com/mail/u/0/#all/thr_1",
			confidence: 0.96,
		});

		const validSession = await signPayload(
			{ email: "applicant@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validSession)}`,
		};

		const statusRes = await exports.default.fetch("https://example.com/api/status", {
			headers: authHeaders,
		});
		expect(statusRes.status).toBe(200);
		const statusJson = (await statusRes.json()) as { stats: { totalApplications: number } };
		expect(statusJson.stats.totalApplications).toBe(1);

		const pageRes = await exports.default.fetch("https://example.com/", { headers: authHeaders });
		expect(pageRes.status).toBe(200);
		const pageHtml = await pageRes.text();
		expect(pageHtml).toContain("Acme &amp; Co &lt;Tech&gt;");
		expect(pageHtml).toContain('id="app-search"');
		expect(pageHtml).toContain("data-status-filter=");
		expect(pageHtml).toContain('id="theme-toggle"');

		const xlsxRes = await exports.default.fetch("https://example.com/export.xlsx", {
			headers: authHeaders,
		});
		expect(xlsxRes.status).toBe(200);
		expect(xlsxRes.headers.get("Content-Type")).toBe(
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		);
		const bytes = new Uint8Array(await xlsxRes.arrayBuffer());
		const unzipped = unzipSync(bytes);
		expect(Object.keys(unzipped)).toContain("xl/workbook.xml");
		expect(Object.keys(unzipped)).toContain("xl/worksheets/sheet1.xml");
		expect(Object.keys(unzipped)).toContain("xl/worksheets/sheet2.xml");

		const sheet1Xml = strFromU8(unzipped["xl/worksheets/sheet1.xml"]);
		expect(sheet1Xml).toContain("Acme &amp; Co &lt;Tech&gt;");
		expect(sheet1Xml).toContain("Interviewing");
	});

	it("generates Needs Review worksheet in .xlsx when pending items exist", async () => {
		await insertNeedsReview(env.DB, {
			id: "rev_1",
			gmail_message_id: "gm_1",
			gmail_thread_id: "gt_1",
			direction: "inbox",
			email_date: "2026-12-03T11:00:00.000Z",
			sender: "recruiter@example.com",
			subject: "Your application",
			reason: "Missing company name",
			suggested_company: null,
			suggested_role: "Engineer",
			suggested_status: "Applied",
			ai_summary: "Needs manual check",
			confidence: 0.52,
			gmail_link: "https://mail.google.com/mail/u/0/#all/gt_1",
		});

		const bytes = buildJobTrackerXlsx(
			[],
			[
				{
					id: "rev_1",
					gmail_message_id: "gm_1",
					gmail_thread_id: "gt_1",
					direction: "inbox",
					email_date: "2026-12-03T11:00:00.000Z",
					sender: "recruiter@example.com",
					subject: "Your application",
					reason: "Missing company name",
					suggested_company: null,
					suggested_role: "Engineer",
					suggested_status: "Applied",
					ai_summary: "Needs manual check",
					confidence: 0.52,
					gmail_link: "https://mail.google.com/mail/u/0/#all/gt_1",
					resolution: "pending",
					resolved_application_id: null,
					created_at: "2026-12-03T11:00:00.000Z",
				},
			],
		);

		const unzipped = unzipSync(bytes);
		const sheet2Xml = strFromU8(unzipped["xl/worksheets/sheet2.xml"]);
		expect(sheet2Xml).toContain("Missing company name");
	});

	it("validates, encrypts, displays, and clears a Cloudflare Analytics token via /settings", async () => {
		const validSession = await signPayload(
			{ email: "applicant@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(validSession)}`;

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url === "https://api.cloudflare.com/client/v4/graphql") {
				return Response.json({
					data: {
						viewer: {
							accounts: [
								{
									aiInferenceAdaptiveGroups: [
										{
											count: 4,
											dimensions: { modelId: "@cf/meta/llama-4-scout-17b-16e-instruct" },
											sum: { totalNeurons: 142.5, totalInputTokens: 4000, totalOutputTokens: 400 },
										},
										{
											count: 1,
											dimensions: { modelId: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
											sum: { totalNeurons: 58.25, totalInputTokens: 1200, totalOutputTokens: 120 },
										},
									],
								},
							],
						},
					},
					errors: null,
				});
			}
			throw new Error(`Unexpected fetch in index CF settings test: ${url}`);
		});

		const saveBody = new FormData();
		saveBody.set("action", "save_cf_token");
		saveBody.set("cf_api_token", "cf_analytics_readonly_token_secret");

		const saveRes = await exports.default.fetch("https://example.com/settings", {
			method: "POST",
			redirect: "manual",
			headers: {
				Cookie: cookieHeader,
				Origin: "https://example.com",
			},
			body: saveBody,
		});
		expect(saveRes.status).toBe(303);
		const redirectUrl = new URL(saveRes.headers.get("Location") || "");
		expect(redirectUrl.searchParams.get("noticeType")).toBe("ok");
		expect(redirectUrl.searchParams.get("notice")).toContain("Actual usage today: 200.8 Neurons");

		const settings = await getOrCreateSettings(env.DB);
		expect(settings.encrypted_cf_api_token).toBeTruthy();
		expect(settings.encrypted_cf_api_token).not.toContain("cf_analytics_readonly_token_secret");
		expect(
			await decryptSecretValue(settings.encrypted_cf_api_token ?? "", env.SESSION_SECRET),
		).toBe("cf_analytics_readonly_token_secret");

		const todayUtc = new Date().toISOString().slice(0, 10);
		const usage = await getDailyNeuronUsage(env.DB, todayUtc);
		expect(usage.actual_neurons).toBe(200.75);
		expect(usage.actual_synced_at).toBeTruthy();

		const pageRes = await exports.default.fetch("https://example.com/", {
			headers: { Cookie: cookieHeader },
		});
		expect(pageRes.status).toBe(200);
		const html = await pageRes.text();
		expect(html).toContain("200.8");
		expect(html).toContain("Actual");
		expect(html).toContain("Connected with an AES-256-GCM encrypted token.");

		const clearBody = new FormData();
		clearBody.set("action", "clear_cf_token");
		const clearRes = await exports.default.fetch("https://example.com/settings", {
			method: "POST",
			redirect: "manual",
			headers: {
				Cookie: cookieHeader,
				Origin: "https://example.com",
			},
			body: clearBody,
		});
		expect(clearRes.status).toBe(303);

		const afterClear = await getOrCreateSettings(env.DB);
		expect(afterClear.encrypted_cf_api_token).toBeNull();
		expect(afterClear.cf_account_id).toBeNull();
	});

	it("renders dynamic OAuth callback URLs and persists UI-provided Cloudflare Account ID", async () => {
		const loginErrRes = await exports.default.fetch(
			"https://custom-host.workers.dev/?noticeType=err&notice=OAuth+failed",
		);
		expect(loginErrRes.status).toBe(200);
		const loginErrHtml = await loginErrRes.text();
		expect(loginErrHtml).toContain("https://custom-host.workers.dev/auth/callback");

		const validSession = await signPayload(
			{ email: "applicant@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(validSession)}`;
		const observedAccountTags: string[] = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url === "https://api.cloudflare.com/client/v4/graphql") {
				const parsed =
					typeof init?.body === "string"
						? (JSON.parse(init.body) as { variables?: { accountTag?: string } })
						: null;
				if (parsed?.variables?.accountTag) {
					observedAccountTags.push(parsed.variables.accountTag);
				}
				return Response.json({
					data: {
						viewer: {
							accounts: [{ aiInferenceAdaptiveGroups: [] }],
						},
					},
					errors: null,
				});
			}
			throw new Error(`Unexpected fetch in UI account ID test: ${url}`);
		});

		const form = new FormData();
		form.set("action", "save_cf_token");
		form.set("cf_account_id", "0123456789abcdef0123456789abcdef");
		form.set("cf_api_token", "cf_user_token");

		const res = await exports.default.fetch("https://custom-host.workers.dev/settings", {
			method: "POST",
			redirect: "manual",
			headers: {
				Cookie: cookieHeader,
				Origin: "https://custom-host.workers.dev",
			},
			body: form,
		});
		expect(res.status).toBe(303);
		expect(observedAccountTags).toEqual(["0123456789abcdef0123456789abcdef"]);

		const settings = await getOrCreateSettings(env.DB);
		expect(settings.cf_account_id).toBe("0123456789abcdef0123456789abcdef");
	});

	it("supports manual application add, inline status/notes edits, customization settings, and filtered .xlsx export", async () => {
		const validSession = await signPayload(
			{ email: "applicant@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validSession)}`,
			Origin: "https://example.com",
		};

		const addForm = new FormData();
		addForm.set("company", "Linear");
		addForm.set("role", "Product Engineer");
		addForm.set("status", "Applied");
		addForm.set("applied_date", "2026-12-20");
		addForm.set("source_ats", "Referral");
		addForm.set("location", "Remote");
		addForm.set("user_notes", "Referred by Alex — follow up Friday");

		const addRes = await exports.default.fetch("https://example.com/applications", {
			method: "POST",
			redirect: "manual",
			headers: authHeaders,
			body: addForm,
		});
		expect(addRes.status).toBe(303);

		const dashboardRes = await exports.default.fetch("https://example.com/", {
			headers: { Cookie: authHeaders.Cookie },
		});
		const dashboardHtml = await dashboardRes.text();
		expect(dashboardHtml).toContain("Linear");
		expect(dashboardHtml).toContain("Referred by Alex");

		const appIdMatch = /data-app-id="(app_[a-z0-9]+)"/.exec(dashboardHtml);
		expect(appIdMatch?.[1]).toBeTruthy();
		const appId = appIdMatch![1];

		const editForm = new FormData();
		editForm.set("company", "Linear");
		editForm.set("role", "Product Engineer");
		editForm.set("status", "Interviewing");
		editForm.set("location", "Remote");
		editForm.set("source_ats", "Referral");
		editForm.set("user_notes", "System design round scheduled Tuesday");

		const editRes = await exports.default.fetch(
			`https://example.com/applications/${appId}/update`,
			{
				method: "POST",
				redirect: "manual",
				headers: authHeaders,
				body: editForm,
			},
		);
		expect(editRes.status).toBe(303);

		const xlsxRes = await exports.default.fetch(
			"https://example.com/export.xlsx?status=Interviewing&q=linear",
			{ headers: { Cookie: authHeaders.Cookie } },
		);
		expect(xlsxRes.status).toBe(200);
		const unzipped = unzipSync(new Uint8Array(await xlsxRes.arrayBuffer()));
		const sheet1Xml = strFromU8(unzipped["xl/worksheets/sheet1.xml"]);
		expect(sheet1Xml).toContain("Linear");
		expect(sheet1Xml).toContain("System design round scheduled Tuesday");

		const customForm = new FormData();
		customForm.set("action", "save_customization");
		customForm.set("gmail_account_index", "2");
		customForm.set("confidence_threshold", "0.80");
		customForm.set("ignored_senders", "spam@noisyjobs.example, digest.example.org");

		const customRes = await exports.default.fetch("https://example.com/settings", {
			method: "POST",
			redirect: "manual",
			headers: authHeaders,
			body: customForm,
		});
		expect(customRes.status).toBe(303);

		const updatedSettings = await getOrCreateSettings(env.DB);
		expect(updatedSettings.gmail_account_index).toBe(2);
		expect(updatedSettings.confidence_threshold).toBe(0.8);
		expect(updatedSettings.ignored_senders).toContain("noisyjobs.example");
	});
});
