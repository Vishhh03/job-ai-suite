import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { runDecisionGate, runSmartExtraction } from "../src/ai/decisionPipeline.ts";
import {
	AiProviderRegistry,
	createAnthropicAdapter,
	createGeminiAdapter,
	createOpenAiAdapter,
	resolveJobsAiRuntime,
	resolveStageModel,
} from "../src/ai/providers.ts";
import { decryptSecretValue, signPayload } from "../src/auth/crypto.ts";
import { SESSION_COOKIE_NAME } from "../src/auth/googleOAuth.ts";
import {
	getOrCreateSettings,
	listJobs,
	listSources,
	toggleSourceEnabled,
} from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { runScrapeDirect } from "../src/sync/orchestrator.ts";
import type { ScrapeCandidateRow } from "../src/types.ts";

type FetchMock = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const SAMPLE_CANDIDATE: ScrapeCandidateRow = {
	id: "cand_provider_1",
	source_id: "src_netgear_ashby",
	external_id: "ext_provider_1",
	content_hash: "hash_p1",
	dedup_fingerprint: "netgear::backend engineer::india",
	company: "NETGEAR",
	raw_title: "Backend Engineer",
	raw_location: "Bengaluru, India",
	job_url: "https://jobs.ashbyhq.com/netgear/ext_provider_1",
	apply_url: "https://jobs.ashbyhq.com/netgear/ext_provider_1/application",
	published_at: "2026-12-20T00:00:00Z",
	salary_raw: null,
	compressed_text:
		"Title: Backend Engineer\nLocation: Bengaluru, India\nRequirements: 1-2 years Go and Kubernetes.",
	regex_exp_hint: "1-2y",
	stage: "pending_decision",
	attempts: 0,
	created_at: "2026-12-20T00:00:00Z",
	updated_at: "2026-12-20T00:00:00Z",
};

describe("Extensible AI Provider Registry and Adapters (JobsAi)", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.batch([
			env.DB.prepare("DELETE FROM scrape_runs"),
			env.DB.prepare("DELETE FROM jobs"),
			env.DB.prepare("DELETE FROM scrape_candidates"),
			env.DB.prepare("DELETE FROM seen_postings"),
			env.DB.prepare("DELETE FROM daily_usage"),
			env.DB.prepare("DELETE FROM app_settings"),
		]);
		await ensureSchema(env.DB);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("supports custom registered adapters across two-tier decision and extraction", async () => {
		const registry = new AiProviderRegistry("custom-bedrock").register({
			id: "custom-bedrock",
			consumesNeurons: false,
			async generateJson(req) {
				if (req.schemaName === "job_decision_gate") {
					return {
						rawOutput: {
							response: {
								verdict: "accept",
								is_target_role: true,
								exp_min_years: 1,
								exp_max_years: 2,
								exp_clarity: "explicit",
								confidence: 0.94,
								exp_evidence: "1-2 years Go",
								reason: "Matches early-career backend role",
							},
						},
						promptTokens: 200,
						completionTokens: 50,
					};
				}
				return {
					rawOutput: {
						response: {
							final_keep: true,
							clean_role: "Backend Engineer",
							role_category: "Backend",
							experience_label: "1-2 years",
							exp_min_years: 1,
							exp_max_years: 2,
							exp_clarity: "explicit",
							is_stretch: false,
							location_clean: "Bengaluru, India",
							region_tag: "India",
							is_india_or_remote: true,
							work_mode: "Hybrid",
							tech_stack: ["Go", "Kubernetes"],
							salary_text: null,
							ai_summary: "Builds distributed Go cloud APIs.",
							evidence_quote: "1-2 years Go and Kubernetes",
							confidence: 0.95,
							rejection_reason: null,
						},
					},
					promptTokens: 260,
					completionTokens: 90,
				};
			},
		});

		const dec = await runDecisionGate(
			registry,
			SAMPLE_CANDIDATE,
			"custom-bedrock:claude-haiku",
			"custom-bedrock:claude-haiku",
		);
		expect(dec.modelUsed).toBe("custom-bedrock:claude-haiku");
		expect(dec.estimatedNeurons).toBe(0);
		expect(dec.decision.verdict).toBe("accept");

		const ext = await runSmartExtraction(registry, SAMPLE_CANDIDATE, dec.decision, {
			extractModel: "custom-bedrock:claude-sonnet",
			fallbackModel: "custom-bedrock:claude-haiku",
		});
		expect(ext.modelUsed).toBe("custom-bedrock:claude-sonnet");
		expect(ext.estimatedNeurons).toBe(0);
		expect(ext.extraction.final_keep).toBe(true);
		expect(ext.extraction.role_category).toBe("Backend");
	});

	it("routes Gemini Interactions API and Anthropic Messages API cleanly", async () => {
		const handleFetch: FetchMock = async (input) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url.endsWith("/v1/interactions")) {
				return Response.json({
					steps: [
						{
							type: "model_output",
							content: [
								{
									type: "text",
									text: JSON.stringify({
										verdict: "accept",
										is_target_role: true,
										exp_min_years: 1,
										exp_max_years: 2,
										exp_clarity: "explicit",
										confidence: 0.93,
										exp_evidence: "1-2 years",
										reason: "Early-career backend role",
									}),
								},
							],
						},
					],
					usage: { total_input_tokens: 180, total_output_tokens: 55 },
				});
			}

			if (url.endsWith("/v1/messages")) {
				return Response.json({
					content: [
						{
							type: "tool_use",
							name: "job_smart_extraction",
							input: {
								final_keep: true,
								clean_role: "Backend Engineer",
								role_category: "Backend",
								experience_label: "1-2 years",
								exp_min_years: 1,
								exp_max_years: 2,
								exp_clarity: "explicit",
								is_stretch: false,
								location_clean: "Bengaluru, India",
								region_tag: "India",
								is_india_or_remote: true,
								work_mode: "Hybrid",
								tech_stack: ["Go", "Kubernetes"],
								salary_text: null,
								ai_summary: "Builds Go backend services.",
								evidence_quote: "1-2 years Go",
								confidence: 0.94,
								rejection_reason: null,
							},
						},
					],
					usage: { input_tokens: 240, output_tokens: 100 },
				});
			}

			throw new Error(`Unexpected URL: ${url}`);
		};
		vi.spyOn(globalThis, "fetch").mockImplementation(handleFetch);

		const hybridRegistry = new AiProviderRegistry("gemini")
			.register(createGeminiAdapter({ apiKey: "gem_key" }))
			.register(createAnthropicAdapter({ apiKey: "ant_key" }))
			.register(
				createOpenAiAdapter({
					apiKey: "oai_key",
					baseUrl: "https://api.openai.com/v1",
					providerId: "openai",
					isCompatibleEndpoint: false,
				}),
			);

		const dec = await runDecisionGate(
			hybridRegistry,
			SAMPLE_CANDIDATE,
			"gemini-3.5-flash-lite",
			"gemini-3.5-flash-lite",
		);
		expect(dec.modelUsed).toBe("gemini:gemini-3.5-flash-lite");

		const ext = await runSmartExtraction(hybridRegistry, SAMPLE_CANDIDATE, dec.decision, {
			extractModel: "anthropic:claude-sonnet-4-5",
			fallbackModel: "gemini-4-hydrogen",
		});
		expect(ext.modelUsed).toBe("anthropic:claude-sonnet-4-5");
		expect(ext.extraction.clean_role).toBe("Backend Engineer");
		const resolved = resolveStageModel(
			null,
			"@cf/meta/llama-4-scout-17b-16e-instruct",
			"anthropic",
			"claude-sonnet-4-5",
		);
		expect(resolved).toBe("claude-sonnet-4-5");
	});

	it("persists admin AI provider settings, bypasses Neuron cap, and runs BYOK scrape", async () => {
		const adminSession = await signPayload(
			{ email: env.ALLOWED_EMAIL, exp: Date.now() + 60_000 },
			env.SESSION_SECRET,
		);
		const authHeaders = {
			Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminSession)}`,
			Origin: "https://example.com",
		};

		const saveForm = new FormData();
		saveForm.set("action", "save_ai_provider");
		saveForm.set("ai_provider", "openai-compatible");
		saveForm.set("ai_base_url", "https://openrouter.ai/api/v1");
		saveForm.set("ai_api_key", "or_secret_key_123");
		saveForm.set("ai_decision_model", "meta-llama/llama-3.2-3b-instruct:free");
		saveForm.set("ai_extract_model", "meta-llama/llama-3.3-70b:free");
		saveForm.set("ai_fallback_model", "meta-llama/llama-3.2-3b-instruct:free");

		const saveRes = await exports.default.fetch("https://example.com/admin/settings", {
			method: "POST",
			redirect: "manual",
			headers: authHeaders,
			body: saveForm,
		});
		expect(saveRes.status).toBe(303);
		const saveRedirect = new URL(saveRes.headers.get("Location") || "");
		expect(saveRedirect.searchParams.get("noticeType")).toBe("ok");

		const settings = await getOrCreateSettings(env.DB);
		expect(settings.ai_provider).toBe("openai-compatible");
		expect(settings.ai_base_url).toBe("https://openrouter.ai/api/v1");
		const decryptedKey = await decryptSecretValue(
			settings.encrypted_ai_api_key ?? "",
			env.SESSION_SECRET,
		);
		expect(decryptedKey).toBe("or_secret_key_123");

		const runtime = await resolveJobsAiRuntime(env, settings);
		expect(runtime.usesWorkersAi).toBe(false);
		expect(runtime.configured).toBe(true);

		const allSources = await listSources(env.DB, false);
		for (const src of allSources) {
			if (src.id !== "src_netgear_ashby" && src.enabled === 1) {
				await toggleSourceEnabled(env.DB, src.id);
			}
			if (src.id === "src_netgear_ashby" && src.enabled === 0) {
				await toggleSourceEnabled(env.DB, src.id);
			}
		}

		const today = new Date().toISOString().slice(0, 10);
		await env.DB.prepare(
			`INSERT INTO daily_usage (utc_date, decision_calls, extract_calls, prompt_tokens, completion_tokens, estimated_neurons, browser_ms_used, updated_at)
			 VALUES (?, 50, 20, 40000, 10000, 6000, 0, ?)`,
		)
			.bind(today, new Date().toISOString())
			.run();

		const handleFetch: FetchMock = async (input, init) => {
			const url =
				typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

			if (url.includes("api.ashbyhq.com")) {
				return Response.json({
					jobs: [
						{
							id: "ng-byok-1",
							title: "Software Engineer - Cloud",
							location: "Bengaluru, India",
							employmentType: "FullTime",
							isListed: true,
							jobUrl: "https://jobs.ashbyhq.com/netgear/ng-byok-1",
							applyUrl: "https://jobs.ashbyhq.com/netgear/ng-byok-1/application",
							publishedAt: "2026-12-20T09:00:00Z",
							descriptionPlain:
								"Build Go microservices.\nRequirements:\n• 1-2 years Go experience.",
						},
					],
				});
			}

			if (url === "https://openrouter.ai/api/v1/chat/completions") {
				const parsedBody =
					typeof init?.body === "string" ? (JSON.parse(init.body) as { model?: string }) : {};
				if (parsedBody.model?.includes("3.2-3b")) {
					return Response.json({
						choices: [
							{
								message: {
									content: JSON.stringify({
										verdict: "accept",
										is_target_role: true,
										exp_min_years: 1,
										exp_max_years: 2,
										exp_clarity: "explicit",
										confidence: 0.94,
										exp_evidence: "1-2 years Go experience",
										reason: "Early-career backend role",
									}),
								},
							},
						],
						usage: { prompt_tokens: 210, completion_tokens: 55 },
					});
				}
				return Response.json({
					choices: [
						{
							message: {
								content: JSON.stringify({
									final_keep: true,
									clean_role: "Software Engineer - Cloud",
									role_category: "Backend",
									experience_label: "1-2 years",
									exp_min_years: 1,
									exp_max_years: 2,
									exp_clarity: "explicit",
									is_stretch: false,
									location_clean: "Bengaluru, India",
									region_tag: "India",
									is_india_or_remote: true,
									work_mode: "Hybrid",
									tech_stack: ["Go"],
									salary_text: null,
									ai_summary: "Builds distributed Go cloud microservices.",
									evidence_quote: "1-2 years Go experience",
									confidence: 0.95,
									rejection_reason: null,
								}),
							},
						},
					],
					usage: { prompt_tokens: 260, completion_tokens: 95 },
				});
			}

			throw new Error(`Unexpected fetch in BYOK JobsAi scrape test: ${url}`);
		};
		vi.spyOn(globalThis, "fetch").mockImplementation(handleFetch);

		const runRes = await runScrapeDirect(env, { trigger: "test", forceAll: true });
		expect(runRes.status).toBe("ok");
		expect(runRes.aiDecided).toBe(1);
		expect(runRes.jobsUpserted).toBe(1);
		expect(runRes.neuronsEstimated).toBe(0);

		const jobs = await listJobs(env.DB);
		expect(jobs).toHaveLength(1);
		expect(jobs[0]?.decision_model).toBe("openai-compatible:meta-llama/llama-3.2-3b-instruct:free");
		expect(jobs[0]?.extract_model).toBe("openai-compatible:meta-llama/llama-3.3-70b:free");

		const statusRes = await exports.default.fetch("https://example.com/api/admin/status", {
			headers: { Cookie: authHeaders.Cookie },
		});
		expect(statusRes.status).toBe(200);
		const statusJson = (await statusRes.json()) as { aiProvider: string; aiKeySource: string };
		expect(statusJson.aiProvider).toBe("openai-compatible");
		expect(statusJson.aiKeySource).toBe("settings");
	});
});
