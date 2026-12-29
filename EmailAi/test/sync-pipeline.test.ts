import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fetchActualCloudflareNeurons } from "../src/ai/cloudflareAnalytics.ts";
import { extractJobEmailWithAi } from "../src/ai/extractor.ts";
import { encryptSecretValue } from "../src/auth/crypto.ts";
import {
	getDailyNeuronUsage,
	getOrCreateSettings,
	insertApplication,
	listApplications,
	updateSettings,
	upsertProcessedEmail,
} from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { syncD1ToGoogleSheets } from "../src/sheets/googleSheets.ts";
import { runEmailSync } from "../src/sync/engine.ts";

function toBase64Url(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

describe("End-to-end sync engine (Gmail -> Pre-filter -> Workers AI -> D1 -> Google Sheets)", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.batch([
			env.DB.prepare("DELETE FROM needs_review"),
			env.DB.prepare("DELETE FROM applications"),
			env.DB.prepare("DELETE FROM processed_emails"),
			env.DB.prepare("DELETE FROM daily_neuron_usage"),
			env.DB.prepare("DELETE FROM app_settings"),
		]);
		await getOrCreateSettings(env.DB, 60);
		await updateSettings(env.DB, {
			owner_email: "applicant@gmail.com",
			encrypted_refresh_token: await encryptSecretValue("fake-refresh", env.SESSION_SECRET),
			encrypted_access_token: await encryptSecretValue("fake-access", env.SESSION_SECRET),
			access_token_expires_at: Date.now() + 3_600_000,
			spreadsheet_id: "sheet_12345678901234567890",
			spreadsheet_url: "https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("processes backfill, skips non-job emails, invokes Workers AI, and updates Google Sheets without touching User Notes", async () => {
		const sheetUpdateRequests: Array<{ url: string; body: unknown }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url.includes("/gmail/v1/users/me/profile")) {
				return Response.json({ emailAddress: "applicant@gmail.com", historyId: "5000" });
			}
			if (url.includes("/gmail/v1/users/me/messages?")) {
				return Response.json({
					messages: [
						{ id: "gm_apply", threadId: "thr_apply" },
						{ id: "gm_noise", threadId: "thr_noise" },
					],
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_apply?format=full")) {
				return Response.json({
					id: "gm_apply",
					threadId: "thr_apply",
					labelIds: ["INBOX"],
					internalDate: String(Date.UTC(2026, 11, 10, 12, 0, 0)),
					snippet: "Thank you for applying to Anthropic",
					payload: {
						headers: [
							{ name: "From", value: "no-reply@greenhouse.io" },
							{ name: "To", value: "applicant@gmail.com" },
							{ name: "Subject", value: "Application received: Research Engineer at Anthropic" },
						],
						mimeType: "text/plain",
						body: {
							data: toBase64Url("Thank you for applying to Research Engineer at Anthropic."),
						},
					},
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_noise?format=full")) {
				return Response.json({
					id: "gm_noise",
					threadId: "thr_noise",
					labelIds: ["INBOX", "CATEGORY_PROMOTIONS"],
					internalDate: String(Date.UTC(2026, 11, 10, 13, 0, 0)),
					snippet: "50% off winter sale",
					payload: {
						headers: [
							{ name: "From", value: "deals@shop.example" },
							{ name: "Subject", value: "Weekend Flash Sale" },
						],
						mimeType: "text/plain",
						body: { data: toBase64Url("Save 50% today only.") },
					},
				});
			}
			if (url.includes("sheets.googleapis.com/v4/spreadsheets/sheet_12345678901234567890?")) {
				return Response.json({
					spreadsheetId: "sheet_12345678901234567890",
					spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
					sheets: [
						{ properties: { sheetId: 0, title: "Applications" } },
						{ properties: { sheetId: 1, title: "Needs Review" } },
					],
				});
			}
			if (url.includes("values:batchGet")) {
				return Response.json({
					valueRanges: [{ values: [["ID", "Company"]] }, { values: [["Review ID", "Email Date"]] }],
				});
			}
			if (url.includes("values/'Applications'!A2%3AL") || url.includes("A2:L")) {
				return Response.json({ values: [] });
			}
			if (url.includes(":append")) {
				sheetUpdateRequests.push({
					url,
					body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
				});
				return Response.json({ updates: { updatedRows: 1 } });
			}
			if (
				url.includes(":clear") ||
				url.includes("values:batchUpdate") ||
				url.includes("Needs%20Review")
			) {
				return Response.json({});
			}

			throw new Error(`Unexpected fetch in test: ${url}`);
		});

		const aiRunMock = vi.fn(async () => ({
			response: JSON.stringify({
				category: "application_confirmation",
				confidence: 0.94,
				company: "Anthropic",
				role: "Research Engineer",
				status: "Applied",
				source_ats: "Greenhouse",
				location: "San Francisco, CA",
				contact: null,
				summary: "Application received via Greenhouse.",
				uncertainty_reason: null,
			}),
			usage: { prompt_tokens: 220, completion_tokens: 75, total_tokens: 295 },
		}));

		const testEnv: Env = {
			...env,
			AI: { run: aiRunMock } as unknown as Ai,
		};

		const summary = await runEmailSync(testEnv, "manual");
		expect(summary.skipped).toBe(false);
		expect(summary.status).toBe("ok");
		expect(summary.discoveredMessages).toBe(2);
		expect(summary.prefilterSkipped).toBe(1);
		expect(summary.aiProcessed).toBe(1);
		expect(summary.applicationsLogged).toBe(1);
		expect(summary.backfillCompleted).toBe(true);
		expect(aiRunMock).toHaveBeenCalledTimes(1);

		const apps = await listApplications(env.DB);
		expect(apps).toHaveLength(1);
		expect(apps[0].company).toBe("Anthropic");
		expect(apps[0].role).toBe("Research Engineer");
		expect(apps[0].sheet_row_dirty).toBe(0);
		expect(sheetUpdateRequests).toHaveLength(1);
	});

	it("pauses AI processing cleanly when daily Neuron soft limit is already reached", async () => {
		const today = new Date().toISOString().slice(0, 10);
		await env.DB.prepare(
			"INSERT INTO daily_neuron_usage (utc_date, prompt_tokens, completion_tokens, estimated_neurons, ai_calls, updated_at) VALUES (?, 1000, 500, 8600, 50, ?)",
		)
			.bind(today, new Date().toISOString())
			.run();

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/gmail/v1/users/me/profile")) {
				return Response.json({ emailAddress: "applicant@gmail.com", historyId: "5001" });
			}
			if (url.includes("/gmail/v1/users/me/messages?")) {
				return Response.json({ messages: [{ id: "gm_1", threadId: "thr_1" }] });
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_1?format=full")) {
				return Response.json({
					id: "gm_1",
					threadId: "thr_1",
					labelIds: ["INBOX"],
					payload: {
						headers: [
							{ name: "From", value: "no-reply@lever.co" },
							{ name: "Subject", value: "Application confirmation" },
						],
						mimeType: "text/plain",
						body: { data: toBase64Url("Thanks for applying to Example Corp.") },
					},
				});
			}
			throw new Error(`Unexpected fetch: ${url}`);
		});

		const aiRunMock = vi.fn();
		const testEnv: Env = {
			...env,
			AI: { run: aiRunMock } as unknown as Ai,
		};

		const summary = await runEmailSync(testEnv, "cron");
		expect(summary.status).toBe("partial_budget");
		expect(summary.aiProcessed).toBe(0);
		expect(summary.hasMorePendingAi).toBe(true);
		expect(aiRunMock).not.toHaveBeenCalled();
	});

	it("falls back to secondary Workers AI model when primary JSON Mode fails", async () => {
		const aiRunMock = vi
			.fn()
			.mockRejectedValueOnce(new Error("JSON Mode couldn't be met"))
			.mockResolvedValueOnce({
				response: JSON.stringify({
					category: "interview",
					confidence: 0.91,
					company: "Datadog",
					role: "Distributed Systems Engineer",
					status: "Interviewing",
					source_ats: "Greenhouse",
					location: "New York, NY",
					contact: "talent@datadoghq.com",
					summary: "Recruiter invited candidate to phone screen.",
					uncertainty_reason: null,
				}),
				usage: { prompt_tokens: 300, completion_tokens: 80, total_tokens: 380 },
			});

		const result = await extractJobEmailWithAi(
			{ run: aiRunMock } as unknown as Ai,
			{
				id: "gm_fb",
				threadId: "thr_fb",
				historyId: "1",
				labelIds: ["INBOX"],
				direction: "inbox",
				emailDateIso: "2026-12-10T10:00:00.000Z",
				from: "talent@datadoghq.com",
				to: "applicant@gmail.com",
				subject: "Interview invitation - Datadog",
				listUnsubscribe: null,
				attachmentNames: [],
				snippet: "Phone screen",
				bodyText: "We would love to schedule a phone screen for Distributed Systems Engineer.",
				gmailLink: "https://mail.google.com/mail/u/0/#all/thr_fb",
			},
			{
				primaryModel: "@cf/ibm-granite/granite-4.0-h-micro",
				fallbackModel: "@cf/meta/llama-4-scout-17b-16e-instruct",
			},
		);

		expect(aiRunMock).toHaveBeenCalledTimes(2);
		expect(result.modelUsed).toBe("@cf/meta/llama-4-scout-17b-16e-instruct");
		expect(result.extraction.company).toBe("Datadog");
		expect(result.extraction.status).toBe("Interviewing");
	});

	it("updates existing Google Sheet rows across A:J and L without overwriting User Notes (column K)", async () => {
		await insertApplication(env.DB, {
			id: "app_existing_1",
			company: "Stripe",
			normalized_company: "stripe",
			role: "Backend Engineer",
			normalized_role: "backend engineer",
			status: "Interviewing",
			applied_date: "2026-12-01",
			last_updated: "2026-12-06",
			last_email_at: "2026-12-06T12:00:00.000Z",
			source_ats: "Greenhouse",
			location: "Remote",
			contact: "recruiter@stripe.com",
			ai_summary: "Technical interview scheduled.",
			gmail_thread_id: "thr_stripe",
			gmail_link: "https://mail.google.com/mail/u/0/#all/thr_stripe",
			confidence: 0.95,
		});

		const batchUpdatePayloads: Array<{
			data: Array<{ range: string; values: string[][] }>;
		}> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("spreadsheets/sheet_12345678901234567890?")) {
				return Response.json({
					spreadsheetId: "sheet_12345678901234567890",
					spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
					sheets: [
						{ properties: { sheetId: 0, title: "Applications" } },
						{ properties: { sheetId: 1, title: "Needs Review" } },
					],
				});
			}
			if (url.includes("values:batchGet")) {
				return Response.json({
					valueRanges: [{ values: [["ID", "Company"]] }, { values: [["Review ID", "Email Date"]] }],
				});
			}
			if (url.includes("A2%3AL") || url.includes("A2:L")) {
				return Response.json({
					values: [["app_existing_1"]],
				});
			}
			if (url.includes("values:batchUpdate")) {
				const parsed =
					typeof init?.body === "string"
						? (JSON.parse(init.body) as { data: Array<{ range: string; values: string[][] }> })
						: { data: [] };
				batchUpdatePayloads.push(parsed);
				return Response.json({});
			}
			if (url.includes(":clear")) {
				return Response.json({});
			}
			throw new Error(`Unexpected fetch in hybrid sheet test: ${url}`);
		});

		const syncRes = await syncD1ToGoogleSheets(
			env.DB,
			"fake-token",
			"sheet_12345678901234567890",
			"https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
		);

		expect(syncRes.updatedRows).toBe(1);
		expect(syncRes.appendedRows).toBe(0);
		expect(batchUpdatePayloads).toHaveLength(1);
		const ranges = batchUpdatePayloads[0].data.map((d) => d.range);
		expect(ranges).toEqual(["'Applications'!A2:J2", "'Applications'!L2:L2"]);
	});

	it("removes stale deleted rows from Google Sheets while preserving User Notes on remaining rows", async () => {
		await insertApplication(env.DB, {
			id: "app_keep_1",
			company: "Purr",
			normalized_company: "purr",
			role: "Founding Engineer",
			normalized_role: "founding engineer",
			status: "Applied",
			applied_date: "2026-12-10",
			last_updated: "2026-12-10",
			last_email_at: "2026-12-10T12:00:00.000Z",
			source_ats: "Wellfound",
			location: "Bengaluru",
			contact: null,
			ai_summary: "Application submitted.",
			gmail_thread_id: "thr_purr",
			gmail_link: "https://mail.google.com/mail/u/0/#all/thr_purr",
			confidence: 0.95,
		});

		let writtenRows: string[][] = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("spreadsheets/sheet_12345678901234567890?")) {
				return Response.json({
					spreadsheetId: "sheet_12345678901234567890",
					spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
					sheets: [
						{ properties: { sheetId: 0, title: "Applications" } },
						{ properties: { sheetId: 1, title: "Needs Review" } },
					],
				});
			}
			if (url.includes("values:batchGet")) {
				return Response.json({
					valueRanges: [{ values: [["ID", "Company"]] }, { values: [["Review ID", "Email Date"]] }],
				});
			}
			if (url.includes("A2%3AL") || url.includes("A2:L")) {
				if (init?.method === "PUT") {
					const parsed =
						typeof init.body === "string"
							? (JSON.parse(init.body) as { values: string[][] })
							: null;
					writtenRows = parsed?.values ?? [];
					return Response.json({});
				}
				return Response.json({
					values: [
						["app_deleted_fp", "Coding Ninjas", "Bootcamp"],
						[
							"app_keep_1",
							"Purr",
							"Founding Engineer",
							"Applied",
							"2026-12-10",
							"2026-12-10",
							"Wellfound",
							"Bengaluru",
							"",
							"Old summary",
							"My personal note to keep!",
							"https://mail.google.com/mail/u/0/#all/thr_purr",
						],
					],
				});
			}
			if (url.includes(":clear")) {
				return Response.json({});
			}
			throw new Error(`Unexpected fetch in stale cleanup test: ${url}`);
		});

		const syncRes = await syncD1ToGoogleSheets(
			env.DB,
			"fake-token",
			"sheet_12345678901234567890",
			"https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
		);

		expect(syncRes.updatedRows).toBe(1);
		expect(writtenRows).toHaveLength(1);
		expect(writtenRows[0][0]).toBe("app_keep_1");
		expect(writtenRows[0][10]).toBe("My personal note to keep!");
	});

	it("fetches and logs newly arrived Wellfound applications via Gmail history even while backfill is incomplete", async () => {
		await updateSettings(env.DB, {
			backfill_completed: 0,
			gmail_history_id: "5000",
			backfill_page_token: "page_2",
		});

		let historyRequested = false;
		let backfillListUrl = "";

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url.includes("/gmail/v1/users/me/history?")) {
				historyRequested = true;
				return Response.json({
					historyId: "5050",
					history: [
						{
							id: "5050",
							messagesAdded: [
								{
									message: {
										id: "gm_new_wf",
										threadId: "thr_new_wf",
										labelIds: ["INBOX"],
									},
								},
							],
						},
					],
				});
			}
			if (url.includes("/gmail/v1/users/me/messages?")) {
				backfillListUrl = url;
				return Response.json({
					messages: [{ id: "gm_old_promo", threadId: "thr_old_promo" }],
					nextPageToken: "page_3",
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_new_wf?format=full")) {
				return Response.json({
					id: "gm_new_wf",
					threadId: "thr_new_wf",
					labelIds: ["INBOX"],
					internalDate: String(Date.UTC(2026, 11, 15, 2, 10, 0)),
					snippet: "Your application to AcmeAI was submitted via Wellfound.",
					payload: {
						headers: [
							{ name: "From", value: "Wellfound <team@hi.wellfound.com>" },
							{ name: "To", value: "applicant@gmail.com" },
							{ name: "Subject", value: "Application to AcmeAI successfully submitted" },
						],
						mimeType: "text/plain",
						body: {
							data: toBase64Url(
								"Your application for Backend Engineer at AcmeAI was successfully submitted through Wellfound.",
							),
						},
					},
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_old_promo?format=full")) {
				return Response.json({
					id: "gm_old_promo",
					threadId: "thr_old_promo",
					labelIds: ["INBOX", "CATEGORY_PROMOTIONS"],
					internalDate: String(Date.UTC(2026, 10, 20, 9, 0, 0)),
					snippet: "Black Friday deal",
					payload: {
						headers: [
							{ name: "From", value: "deals@shop.example" },
							{ name: "Subject", value: "Black Friday Flash Sale" },
						],
						mimeType: "text/plain",
						body: { data: toBase64Url("Save 70% today.") },
					},
				});
			}
			if (url.includes("sheets.googleapis.com/v4/spreadsheets/sheet_12345678901234567890?")) {
				return Response.json({
					spreadsheetId: "sheet_12345678901234567890",
					spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
					sheets: [
						{ properties: { sheetId: 0, title: "Applications" } },
						{ properties: { sheetId: 1, title: "Needs Review" } },
					],
				});
			}
			if (url.includes("values:batchGet")) {
				return Response.json({
					valueRanges: [{ values: [["ID", "Company"]] }, { values: [["Review ID", "Email Date"]] }],
				});
			}
			if (url.includes("A2%3AL") || url.includes("A2:L")) {
				return init?.method === "PUT" ? Response.json({}) : Response.json({ values: [] });
			}
			if (
				url.includes(":append") ||
				url.includes(":clear") ||
				url.includes("values:batchUpdate") ||
				url.includes("Needs%20Review")
			) {
				return Response.json({ updates: { updatedRows: 1 } });
			}

			throw new Error(`Unexpected fetch in live-history backfill test: ${url}`);
		});

		const aiRunMock = vi.fn(async () => ({
			response: JSON.stringify({
				category: "application_confirmation",
				confidence: 0.96,
				company: "AcmeAI",
				role: "Backend Engineer",
				status: "Applied",
				source_ats: "Wellfound",
				location: null,
				contact: null,
				summary: "Application to AcmeAI for Backend Engineer submitted via Wellfound.",
				uncertainty_reason: null,
			}),
			usage: { prompt_tokens: 240, completion_tokens: 65, total_tokens: 305 },
		}));

		const testEnv = {
			...env,
			AI: { run: aiRunMock } as unknown as Ai,
		};

		const summary = await runEmailSync(testEnv, "cron");
		expect(historyRequested).toBe(true);
		expect(backfillListUrl).toContain("pageToken=page_2");
		expect(backfillListUrl).toContain("maxResults=19");
		expect(summary.aiProcessed).toBe(1);
		expect(summary.applicationsLogged).toBe(1);

		const settings = await getOrCreateSettings(env.DB);
		expect(settings.backfill_completed).toBe(0);
		expect(settings.backfill_page_token).toBe("page_3");
		expect(settings.gmail_history_id).toBe("5050");

		const apps = await listApplications(env.DB);
		expect(apps.some((app) => app.company === "AcmeAI" && app.source_ats === "Wellfound")).toBe(
			true,
		);
	});

	it("reconciles actual Cloudflare Neurons from GraphQL and enforces soft limit against account actuals", async () => {
		await updateSettings(env.DB, {
			backfill_completed: 1,
			gmail_history_id: "5000",
			encrypted_cf_api_token: await encryptSecretValue("cf_test_token", env.SESSION_SECRET),
		});

		let graphQlCalled = 0;

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url === "https://api.cloudflare.com/client/v4/graphql") {
				graphQlCalled++;
				return Response.json({
					data: {
						viewer: {
							accounts: [
								{
									aiInferenceAdaptiveGroups: [
										{
											count: 120,
											dimensions: { modelId: "@cf/meta/llama-4-scout-17b-16e-instruct" },
											sum: {
												totalNeurons: 8620.4,
												totalInputTokens: 90000,
												totalOutputTokens: 12000,
											},
										},
									],
								},
							],
						},
					},
					errors: null,
				});
			}
			if (url.includes("/gmail/v1/users/me/history?")) {
				return Response.json({
					historyId: "5010",
					history: [
						{
							id: "5010",
							messagesAdded: [
								{
									message: { id: "gm_actual_cap", threadId: "thr_actual_cap", labelIds: ["INBOX"] },
								},
							],
						},
					],
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_actual_cap?format=full")) {
				return Response.json({
					id: "gm_actual_cap",
					threadId: "thr_actual_cap",
					labelIds: ["INBOX"],
					internalDate: String(Date.UTC(2026, 11, 15, 3, 0, 0)),
					snippet: "Thank you for applying to Stripe.",
					payload: {
						headers: [
							{ name: "From", value: "jobs@greenhouse.io" },
							{ name: "To", value: "applicant@gmail.com" },
							{ name: "Subject", value: "Application received at Stripe" },
						],
						mimeType: "text/plain",
						body: { data: toBase64Url("Thank you for applying to Software Engineer at Stripe.") },
					},
				});
			}
			if (url.includes("sheets.googleapis.com")) {
				return Response.json({
					spreadsheetId: "sheet_12345678901234567890",
					spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_12345678901234567890",
					sheets: [
						{ properties: { sheetId: 0, title: "Applications" } },
						{ properties: { sheetId: 1, title: "Needs Review" } },
					],
					valueRanges: [{ values: [["ID"]] }, { values: [["Review ID"]] }],
					values: [],
				});
			}

			throw new Error(`Unexpected fetch in actual neuron budget test: ${url}`);
		});

		const aiRunMock = vi.fn();
		const testEnv = {
			...env,
			AI: { run: aiRunMock } as unknown as Ai,
		};

		expect(env.CLOUDFLARE_ACCOUNT_ID).toBeTruthy();
		const snapshot = await fetchActualCloudflareNeurons(
			env.CLOUDFLARE_ACCOUNT_ID ?? "",
			"cf_test_token",
			new Date().toISOString().slice(0, 10),
		);
		expect(snapshot.totalNeurons).toBe(8620.4);
		expect(snapshot.models).toHaveLength(1);

		const summary = await runEmailSync(testEnv, "cron");
		expect(graphQlCalled).toBe(2);
		expect(summary.status).toBe("partial_budget");
		expect(summary.aiProcessed).toBe(0);
		expect(summary.hasMorePendingAi).toBe(true);
		expect(aiRunMock).not.toHaveBeenCalled();

		const usage = await getDailyNeuronUsage(env.DB, new Date().toISOString().slice(0, 10));
		expect(usage.actual_neurons).toBe(8620.4);
		expect(usage.estimated_neurons).toBe(0);
	});

	it("skips permanently deleted Gmail messages (404) during history sync and still advances historyId", async () => {
		await updateSettings(env.DB, {
			backfill_completed: 1,
			gmail_history_id: "7000",
		});

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url.includes("/gmail/v1/users/me/history?")) {
				return Response.json({
					historyId: "7025",
					history: [
						{
							id: "7010",
							messagesAdded: [
								{
									message: {
										id: "1a283aaab2b93a5d",
										threadId: "1a283aaab2b93a5d",
										labelIds: ["INBOX"],
									},
								},
							],
						},
					],
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/1a283aaab2b93a5d?format=full")) {
				return Response.json(
					{
						error: {
							code: 404,
							message: "Requested entity was not found.",
							status: "NOT_FOUND",
						},
					},
					{ status: 404 },
				);
			}
			throw new Error(`Unexpected fetch in 404 history test: ${url}`);
		});

		const aiRunMock = vi.fn();
		const summary = await runEmailSync({ ...env, AI: { run: aiRunMock } as unknown as Ai }, "cron");
		expect(summary.skipped).toBe(false);
		expect(summary.status).toBe("ok");
		expect(summary.prefilterSkipped).toBe(1);
		expect(aiRunMock).not.toHaveBeenCalled();

		const settings = await getOrCreateSettings(env.DB);
		expect(settings.gmail_history_id).toBe("7025");
		expect(settings.last_sync_status).toBe("ok");
		expect(settings.last_sync_error).toBeNull();

		const recorded = await env.DB.prepare(
			"SELECT disposition FROM processed_emails WHERE gmail_message_id = ?",
		)
			.bind("1a283aaab2b93a5d")
			.first<{ disposition: string }>();
		expect(recorded?.disposition).toBe("prefilter_skipped");
	});

	it("marks deleted pending_ai messages as skipped when Gmail returns 404 during deferred processing", async () => {
		await updateSettings(env.DB, {
			backfill_completed: 1,
			gmail_history_id: "8000",
		});
		await upsertProcessedEmail(env.DB, {
			gmail_message_id: "gm_deleted_pending",
			gmail_thread_id: "thr_deleted_pending",
			direction: "inbox",
			email_date: "2026-12-16T10:00:00.000Z",
			sender: "jobs@example.com",
			subject: "Your application",
			disposition: "pending_ai",
			raw_snippet: "Thanks for applying",
			neurons_estimated: 0,
		});

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url.includes("/gmail/v1/users/me/history?")) {
				return Response.json({ historyId: "8000" });
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_deleted_pending?format=full")) {
				return Response.json(
					{ error: { code: 404, message: "Requested entity was not found." } },
					{ status: 404 },
				);
			}
			throw new Error(`Unexpected fetch in deferred 404 test: ${url}`);
		});

		const aiRunMock = vi.fn();
		const summary = await runEmailSync({ ...env, AI: { run: aiRunMock } as unknown as Ai }, "cron");
		expect(summary.status).toBe("ok");
		expect(summary.hasMorePendingAi).toBe(false);
		expect(aiRunMock).not.toHaveBeenCalled();

		const recorded = await env.DB.prepare(
			"SELECT disposition FROM processed_emails WHERE gmail_message_id = ?",
		)
			.bind("gm_deleted_pending")
			.first<{ disposition: string }>();
		expect(recorded?.disposition).toBe("prefilter_skipped");
	});
});
