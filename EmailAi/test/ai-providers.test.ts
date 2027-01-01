import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { extractJobEmailWithAi } from "../src/ai/extractor.ts";
import {
	AiProviderRegistry,
	createAnthropicAdapter,
	createGeminiAdapter,
	createOpenAiAdapter,
	resolveEmailAiRuntime,
	resolveStageModel,
} from "../src/ai/providers.ts";
import { decryptSecretValue, signPayload } from "../src/auth/crypto.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/googleOAuth.ts";
import { getOrCreateSettings } from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { runEmailSync } from "../src/sync/engine.ts";
import type { ParsedGmailMessage } from "../src/types.ts";

type FetchMock = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function toBase64Url(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

const SAMPLE_EMAIL: ParsedGmailMessage = {
	id: "gm_ext_1",
	threadId: "thr_ext_1",
	historyId: "100",
	labelIds: ["INBOX"],
	direction: "inbox",
	emailDateIso: "2026-12-20T10:00:00.000Z",
	from: "jobs@greenhouse.io",
	to: "applicant@gmail.com",
	subject: "Application received for Software Engineer at Linear",
	listUnsubscribe: null,
	attachmentNames: [],
	snippet: "Thanks for applying to Linear.",
	bodyText: "Thank you for applying to Software Engineer at Linear via Greenhouse.",
	gmailLink: "https://mail.google.com/mail/u/0/#all/thr_ext_1",
};

describe("Extensible AI Provider Registry and Adapters (EmailAi)", () => {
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
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("parses provider:model specs without breaking OpenRouter/Ollama colon tags", () => {
		const registry = new AiProviderRegistry("openai-compatible");
		expect(registry.parseModelSpec("gemini:gemini-4-hydrogen")).toEqual({
			providerId: "gemini",
			model: "gemini-4-hydrogen",
		});
		expect(registry.parseModelSpec("meta-llama/llama-3.3-70b:free")).toEqual({
			providerId: "openai-compatible",
			model: "meta-llama/llama-3.3-70b:free",
		});

		registry.register({
			id: "cohere",
			consumesNeurons: false,
			async generateJson() {
				return { rawOutput: "{}", promptTokens: 1, completionTokens: 1 };
			},
		});
		expect(registry.parseModelSpec("cohere:command-r-plus")).toEqual({
			providerId: "cohere",
			model: "command-r-plus",
		});
	});

	it("ignores uncustomized @cf/ worker bindings when switching active provider", () => {
		const m1 = resolveStageModel(
			null,
			"@cf/meta/llama-4-scout-17b-16e-instruct",
			"gemini",
			"gemini-3.5-flash-lite",
		);
		expect(m1).toBe("gemini-3.5-flash-lite");

		const m2 = resolveStageModel(
			"workers-ai:@cf/meta/llama-4-scout-17b-16e-instruct",
			undefined,
			"gemini",
			"gemini-3.5-flash-lite",
		);
		expect(m2).toBe("workers-ai:@cf/meta/llama-4-scout-17b-16e-instruct");

		const m3 = resolveStageModel(
			null,
			"@cf/meta/llama-4-scout-17b-16e-instruct",
			"workers-ai",
			"@cf/meta/llama-4-scout-17b-16e-instruct",
		);
		expect(m3).toBe("@cf/meta/llama-4-scout-17b-16e-instruct");
	});

	it("supports custom registered AiProviderAdapter implementations", async () => {
		const registry = new AiProviderRegistry("custom-llm").register({
			id: "custom-llm",
			consumesNeurons: false,
			async generateJson() {
				return {
					rawOutput: {
						response: {
							category: "application_confirmation",
							confidence: 0.96,
							company: "Linear",
							role: "Software Engineer",
							status: "Applied",
							source_ats: "Greenhouse",
							location: "Remote",
							contact: null,
							summary: "Linear confirmed application receipt.",
							evidence_quote: "Thank you for applying to Software Engineer at Linear",
							uncertainty_reason: null,
						},
					},
					promptTokens: 180,
					completionTokens: 60,
				};
			},
		});

		const res = await extractJobEmailWithAi(registry, SAMPLE_EMAIL, {
			primaryModel: "custom-llm:linear-extractor-v1",
			fallbackModel: "custom-llm:linear-extractor-v1",
		});

		expect(res.modelUsed).toBe("custom-llm:linear-extractor-v1");
		expect(res.estimatedNeurons).toBe(0);
		expect(res.extraction.company).toBe("Linear");
		expect(res.extraction.status).toBe("Applied");
	});

	it("invokes Gemini Interactions API and auto-upgrades legacy model IDs", async () => {
		let capturedUrl = "";
		let capturedHeaders: Record<string, string> = {};
		let capturedBody: Record<string, unknown> = {};

		const handleFetch: FetchMock = async (input, init) => {
			capturedUrl =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
			capturedBody =
				typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
			return Response.json({
				id: "int_123",
				status: "completed",
				steps: [
					{
						type: "model_output",
						content: [
							{
								type: "text",
								text: JSON.stringify({
									category: "application_confirmation",
									confidence: 0.94,
									company: "Linear",
									role: "Software Engineer",
									status: "Applied",
									source_ats: "Greenhouse",
									location: "Remote",
									contact: null,
									summary: "Application received via Greenhouse.",
									evidence_quote: "Thank you for applying",
									uncertainty_reason: null,
								}),
							},
						],
					},
				],
				usage: { total_input_tokens: 210, total_output_tokens: 65, total_thought_tokens: 12 },
			});
		};
		vi.spyOn(globalThis, "fetch").mockImplementation(handleFetch);

		const registry = new AiProviderRegistry("gemini").register(
			createGeminiAdapter({ apiKey: "gem_test_key" }),
		);

		const res = await extractJobEmailWithAi(registry, SAMPLE_EMAIL, {
			primaryModel: "gemini-2.5-flash",
			fallbackModel: "gemini-4-hydrogen",
		});

		expect(capturedUrl).toBe("https://generativelanguage.googleapis.com/v1/interactions");
		expect(capturedHeaders["x-goog-api-key"]).toBe("gem_test_key");
		expect(capturedHeaders["Api-Revision"]).toBe("2026-05-20");
		expect(capturedBody.model).toBe("gemini-4-hydrogen");
		expect(res.modelUsed).toBe("gemini:gemini-2.5-flash");
		expect(res.estimatedNeurons).toBe(0);
		expect(res.promptTokens).toBe(210);
		expect(res.completionTokens).toBe(77);
	});

	it("invokes OpenAI-compatible and Anthropic Messages endpoints with 0 Neurons", async () => {
		const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

		const handleFetch: FetchMock = async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const body =
				typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
			calls.push({ url, body });

			if (url === "https://openrouter.ai/api/v1/chat/completions") {
				return Response.json({
					choices: [
						{
							message: {
								content: JSON.stringify({
									category: "application_confirmation",
									confidence: 0.91,
									company: "Linear",
									role: "Software Engineer",
									status: "Applied",
									source_ats: "Greenhouse",
									location: null,
									contact: null,
									summary: "Linear received application.",
									evidence_quote: "Thank you for applying",
									uncertainty_reason: null,
								}),
							},
						},
					],
					usage: { prompt_tokens: 250, completion_tokens: 55 },
				});
			}

			if (url === "https://api.anthropic.com/v1/messages") {
				return Response.json({
					content: [
						{
							type: "tool_use",
							id: "toolu_1",
							name: "email_job_extraction",
							input: {
								category: "interview",
								confidence: 0.95,
								company: "Linear",
								role: "Software Engineer",
								status: "Interviewing",
								source_ats: "Greenhouse",
								location: "Remote",
								contact: "talent@linear.app",
								summary: "Recruiter invited candidate to technical screen.",
								evidence_quote: "schedule a technical screen",
								uncertainty_reason: null,
							},
						},
					],
					usage: { input_tokens: 260, output_tokens: 70 },
				});
			}

			throw new Error(`Unexpected URL: ${url}`);
		};
		vi.spyOn(globalThis, "fetch").mockImplementation(handleFetch);

		const compatRegistry = new AiProviderRegistry("openai-compatible").register(
			createOpenAiAdapter({
				apiKey: "or_key",
				baseUrl: "https://openrouter.ai/api/v1",
				providerId: "openai-compatible",
				isCompatibleEndpoint: true,
			}),
		);
		const compatRes = await extractJobEmailWithAi(compatRegistry, SAMPLE_EMAIL, {
			primaryModel: "meta-llama/llama-3.3-70b:free",
			fallbackModel: "meta-llama/llama-3.3-70b:free",
		});
		expect(compatRes.modelUsed).toBe("openai-compatible:meta-llama/llama-3.3-70b:free");
		expect(compatRes.estimatedNeurons).toBe(0);
		expect(compatRes.extraction.company).toBe("Linear");

		const anthropicRegistry = new AiProviderRegistry("anthropic").register(
			createAnthropicAdapter({ apiKey: "ant_key" }),
		);
		const anthropicRes = await extractJobEmailWithAi(anthropicRegistry, SAMPLE_EMAIL, {
			primaryModel: "claude-haiku-4-5",
			fallbackModel: "claude-sonnet-4-5",
		});
		expect(anthropicRes.modelUsed).toBe("anthropic:claude-haiku-4-5");
		expect(anthropicRes.estimatedNeurons).toBe(0);
		expect(anthropicRes.extraction.status).toBe("Interviewing");
		expect(calls).toHaveLength(2);
	});

	it("persists encrypted BYOK AI settings and bypasses Neuron soft limit", async () => {
		const validSession = await signPayload(
			{ email: "applicant@gmail.com", exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validSession)}`,
			Origin: "https://example.com",
		};

		const badForm = new FormData();
		badForm.set("action", "save_ai_provider");
		badForm.set("ai_provider", "openai");
		const badRes = await exports.default.fetch("https://example.com/settings", {
			method: "POST",
			redirect: "manual",
			headers: authHeaders,
			body: badForm,
		});
		expect(badRes.status).toBe(303);
		const badRedirect = new URL(badRes.headers.get("Location") || "");
		expect(badRedirect.searchParams.get("noticeType")).toBe("err");

		const saveForm = new FormData();
		saveForm.set("action", "save_ai_provider");
		saveForm.set("ai_provider", "openai");
		saveForm.set("ai_api_key", "sk-proj-secret-openai-key");
		saveForm.set("ai_primary_model", "gpt-4.1-mini");
		saveForm.set("ai_fallback_model", "gpt-4.1");

		const saveRes = await exports.default.fetch("https://example.com/settings", {
			method: "POST",
			redirect: "manual",
			headers: authHeaders,
			body: saveForm,
		});
		expect(saveRes.status).toBe(303);
		const saveRedirect = new URL(saveRes.headers.get("Location") || "");
		expect(saveRedirect.searchParams.get("noticeType")).toBe("ok");

		const settings = await getOrCreateSettings(env.DB);
		expect(settings.ai_provider).toBe("openai");
		expect(settings.encrypted_ai_api_key).toBeTruthy();
		expect(settings.encrypted_ai_api_key).not.toContain("sk-proj-secret-openai-key");
		const decryptedKey = await decryptSecretValue(
			settings.encrypted_ai_api_key ?? "",
			env.SESSION_SECRET,
		);
		expect(decryptedKey).toBe("sk-proj-secret-openai-key");

		const runtime = await resolveEmailAiRuntime(env, settings);
		expect(runtime.usesWorkersAi).toBe(false);
		expect(runtime.configured).toBe(true);
		expect(runtime.primaryModel).toBe("gpt-4.1-mini");

		const today = new Date().toISOString().slice(0, 10);
		await env.DB.prepare(
			"INSERT INTO daily_neuron_usage (utc_date, prompt_tokens, completion_tokens, estimated_neurons, ai_calls, updated_at) VALUES (?, 5000, 1000, 9999, 80, ?)",
		)
			.bind(today, new Date().toISOString())
			.run();
		await env.DB.prepare(
			`UPDATE app_settings
			 SET owner_email = ?, encrypted_refresh_token = ?, encrypted_access_token = ?, access_token_expires_at = ?, spreadsheet_id = ?, spreadsheet_url = ?, backfill_completed = 1, gmail_history_id = '9000'
			 WHERE id = 1`,
		)
			.bind(
				"applicant@gmail.com",
				settings.encrypted_ai_api_key,
				settings.encrypted_ai_api_key,
				Date.now() + 3_600_000,
				"sheet_byok_1234567890",
				"https://docs.google.com/spreadsheets/d/sheet_byok_1234567890",
			)
			.run();

		const handleSyncFetch: FetchMock = async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/gmail/v1/users/me/history?")) {
				return Response.json({
					historyId: "9010",
					history: [
						{
							id: "9010",
							messagesAdded: [
								{
									message: {
										id: "gm_ext_run",
										threadId: "thr_ext_run",
										labelIds: ["INBOX"],
									},
								},
							],
						},
					],
				});
			}
			if (url.endsWith("/gmail/v1/users/me/messages/gm_ext_run?format=full")) {
				return Response.json({
					id: "gm_ext_run",
					threadId: "thr_ext_run",
					labelIds: ["INBOX"],
					internalDate: String(Date.UTC(2026, 11, 20, 12, 0, 0)),
					snippet: "Thank you for applying to Figma",
					payload: {
						headers: [
							{ name: "From", value: "no-reply@greenhouse.io" },
							{ name: "To", value: "applicant@gmail.com" },
							{ name: "Subject", value: "Application received at Figma" },
						],
						mimeType: "text/plain",
						body: { data: toBase64Url("Thank you for applying for Product Engineer at Figma.") },
					},
				});
			}
			if (url === "https://api.openai.com/v1/chat/completions") {
				return Response.json({
					choices: [
						{
							message: {
								content: JSON.stringify({
									category: "application_confirmation",
									confidence: 0.96,
									company: "Figma",
									role: "Product Engineer",
									status: "Applied",
									source_ats: "Greenhouse",
									location: "San Francisco, CA",
									contact: null,
									summary: "Application confirmed via Greenhouse.",
									evidence_quote: "Thank you for applying for Product Engineer at Figma",
									uncertainty_reason: null,
								}),
							},
						},
					],
					usage: { prompt_tokens: 200, completion_tokens: 55 },
				});
			}
			if (url.includes("sheets.googleapis.com/v4/spreadsheets/sheet_byok_1234567890?")) {
				return Response.json({
					spreadsheetId: "sheet_byok_1234567890",
					spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet_byok_1234567890",
					sheets: [
						{ properties: { sheetId: 0, title: "Applications" } },
						{ properties: { sheetId: 1, title: "Needs Review" } },
					],
				});
			}
			if (url.includes("values:batchGet")) {
				return Response.json({
					valueRanges: [
						{ values: [["ID", "Company"]] },
						{ values: [["Review ID", "Email Date"]] },
					],
				});
			}
			if (url.includes("A2%3AL") || url.includes("A2:L")) {
				return Response.json({ values: [] });
			}
			if (
				url.includes(":append") ||
				url.includes(":clear") ||
				url.includes("values:batchUpdate") ||
				url.includes("Needs%20Review")
			) {
				return Response.json({ updates: { updatedRows: 1 } });
			}
			throw new Error(`Unexpected fetch in BYOK sync test: ${url}`);
		};
		vi.spyOn(globalThis, "fetch").mockImplementation(handleSyncFetch);

		const syncSummary = await runEmailSync(env, "manual");
		expect(syncSummary.status).toBe("ok");
		expect(syncSummary.aiProcessed).toBe(1);
		expect(syncSummary.applicationsLogged).toBe(1);
		expect(syncSummary.neuronsUsedRun).toBe(0);

		const clearForm = new FormData();
		clearForm.set("action", "clear_ai_api_key");
		const clearRes = await exports.default.fetch("https://example.com/settings", {
			method: "POST",
			redirect: "manual",
			headers: authHeaders,
			body: clearForm,
		});
		expect(clearRes.status).toBe(303);
		const afterClear = await getOrCreateSettings(env.DB);
		expect(afterClear.encrypted_ai_api_key).toBeNull();
		expect(afterClear.ai_provider).toBe("workers-ai");
	});
});
