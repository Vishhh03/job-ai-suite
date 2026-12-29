import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { runDecisionGate, runSmartExtraction } from "../src/ai/decisionPipeline.ts";
import {
	getDailyUsage,
	listJobs,
	listSources,
	recordAiUsage,
	toggleSourceEnabled,
} from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { runScrapeDirect } from "../src/sync/orchestrator.ts";
import { normalizeWorkflowParams } from "../src/workflow.ts";

describe("Two-tier AI decision and extraction pipeline", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.batch([
			env.DB.prepare("DELETE FROM scrape_runs"),
			env.DB.prepare("DELETE FROM jobs"),
			env.DB.prepare("DELETE FROM scrape_candidates"),
			env.DB.prepare("DELETE FROM seen_postings"),
			env.DB.prepare("DELETE FROM daily_usage"),
		]);

		// Keep only Netgear enabled for isolated end-to-end test runs.
		const all = await listSources(env.DB, false);
		for (const src of all) {
			if (src.id !== "src_netgear_ashby" && src.enabled === 1) {
				await toggleSourceEnabled(env.DB, src.id);
			}
			if (src.id === "src_netgear_ashby" && src.enabled === 0) {
				await toggleSourceEnabled(env.DB, src.id);
			}
		}
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("runs Stage 0/1 prefilters, uses Decision Model first, extracts accepted/stretch roles, and skips unchanged hashes", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Response.json({
				jobs: [
					{
						id: "ng-accept",
						title: "Software Engineer - Cloud",
						location: "Bengaluru, India",
						employmentType: "FullTime",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-accept",
						applyUrl: "https://jobs.ashbyhq.com/netgear/ng-accept/application",
						publishedAt: "2026-12-16T09:00:00Z",
						descriptionPlain:
							"Build Go and Kubernetes services.\nRequirements:\n• 1-2 years experience in Go and Docker.",
					},
					{
						id: "ng-stretch",
						title: "DevOps Engineer",
						location: "Chennai, India",
						employmentType: "FullTime",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-stretch",
						applyUrl: "https://jobs.ashbyhq.com/netgear/ng-stretch/application",
						publishedAt: "2026-12-16T09:00:00Z",
						descriptionPlain:
							"Maintain AWS and Terraform pipelines.\nRequirements:\n• 1-3 years experience in DevOps and CI/CD.",
					},
					{
						id: "ng-senior-hidden",
						title: "SW Engineer",
						location: "Taipei, Taiwan",
						employmentType: "FullTime",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-senior-hidden",
						descriptionPlain: "Qualifications:\n• 10+ years of embedded C++ experience.",
					},
					{
						id: "ng-ai-reject",
						title: "Systems Support Specialist",
						location: "Remote (Worldwide)",
						employmentType: "FullTime",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-ai-reject",
						descriptionPlain:
							"Provide L2 phone support and ticket escalation for Linux routers. 2 years support.",
					},
				],
			}),
		);

		let decisionCalls = 0;
		let extractCalls = 0;

		const mockAi = {
			run: vi.fn(async (model: string, input: { messages?: Array<{ content: string }> }) => {
				const prompt = input.messages?.[1]?.content ?? "";
				if (model.includes("granite-4.0-h-micro")) {
					decisionCalls++;
					if (prompt.includes("Systems Support Specialist")) {
						return {
							response: {
								verdict: "reject",
								is_target_role: false,
								exp_min_years: 2,
								exp_max_years: 2,
								exp_clarity: "explicit",
								confidence: 0.92,
								exp_evidence: "2 years support",
								reason: "Customer/IT support role, not Software/DevOps engineering",
							},
							usage: { prompt_tokens: 280, completion_tokens: 70 },
						};
					}
					if (prompt.includes("1-3 years")) {
						return {
							response: {
								verdict: "stretch",
								is_target_role: true,
								exp_min_years: 1,
								exp_max_years: 3,
								exp_clarity: "explicit",
								confidence: 0.9,
								exp_evidence: "1-3 years experience in DevOps",
								reason: "Matches DevOps with 1-3y stretch range",
							},
							usage: { prompt_tokens: 290, completion_tokens: 75 },
						};
					}
					return {
						response: {
							verdict: "accept",
							is_target_role: true,
							exp_min_years: 1,
							exp_max_years: 2,
							exp_clarity: "explicit",
							confidence: 0.94,
							exp_evidence: "1-2 years experience in Go",
							reason: "Software Engineer under 3 years",
						},
						usage: { prompt_tokens: 285, completion_tokens: 72 },
					};
				}

				extractCalls++;
				if (prompt.includes("DevOps Engineer")) {
					return {
						response: {
							final_keep: true,
							clean_role: "DevOps Engineer",
							role_category: "DevOps / SRE",
							experience_label: "1-3 years",
							exp_min_years: 1,
							exp_max_years: 3,
							exp_clarity: "explicit",
							is_stretch: true,
							location_clean: "Chennai, India",
							region_tag: "India",
							is_india_or_remote: true,
							work_mode: "Hybrid",
							tech_stack: ["AWS", "Terraform", "CI/CD"],
							salary_text: null,
							ai_summary: "Maintains AWS cloud and Terraform CI/CD automation.",
							evidence_quote: "1-3 years experience in DevOps and CI/CD",
							confidence: 0.91,
							rejection_reason: null,
						},
						usage: { prompt_tokens: 340, completion_tokens: 140 },
					};
				}
				return {
					response: {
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
						tech_stack: ["Go", "Kubernetes", "Docker"],
						salary_text: null,
						ai_summary: "Builds distributed Go and Kubernetes cloud services.",
						evidence_quote: "1-2 years experience in Go and Docker",
						confidence: 0.95,
						rejection_reason: null,
					},
					usage: { prompt_tokens: 330, completion_tokens: 145 },
				};
			}),
		} as unknown as Ai;

		const testEnv = { ...env, AI: mockAi } as Env;
		const run1 = await runScrapeDirect(testEnv, { trigger: "test", forceAll: true });

		expect(run1.status).toBe("ok");
		expect(run1.rawFetched).toBe(4);
		expect(run1.prefilterDropped).toBe(1); // ng-senior-hidden dropped at 0 Neurons!
		expect(decisionCalls).toBe(3); // 3 candidates went to cheap Granite Micro
		expect(extractCalls).toBe(2); // ng-ai-reject never reached expensive extractor!
		expect(run1.jobsUpserted).toBe(2);

		const savedJobs = await listJobs(env.DB);
		expect(savedJobs).toHaveLength(2);
		expect(savedJobs.find((j) => j.title === "DevOps Engineer")?.is_stretch).toBe(1);
		expect(savedJobs.find((j) => j.title === "Software Engineer - Cloud")?.is_stretch).toBe(0);

		// Second scrape with identical payload must spend 0 AI Neurons via SHA-256 hash dedup.
		vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
			Response.json({
				jobs: [
					{
						id: "ng-accept",
						title: "Software Engineer - Cloud",
						location: "Bengaluru, India",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-accept",
						descriptionPlain:
							"Build Go and Kubernetes services.\nRequirements:\n• 1-2 years experience in Go and Docker.",
					},
				],
			}),
		);
		const run2 = await runScrapeDirect(testEnv, { trigger: "test", forceAll: true });
		expect(run2.aiDecided).toBe(0);
		expect(decisionCalls).toBe(3);
	});

	it("pauses cleanly with partial_budget when daily Neuron soft cap is reached", async () => {
		const today = new Date().toISOString().slice(0, 10);
		await recordAiUsage(env.DB, today, {
			decisionCalls: 100,
			extractCalls: 20,
			promptTokens: 50_000,
			completionTokens: 10_000,
			estimatedNeurons: 5500,
		});

		vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
			Response.json({
				jobs: [
					{
						id: "ng-cap",
						title: "Junior Backend Engineer",
						location: "Remote",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-cap",
						descriptionPlain: "1-2 years Go experience.",
					},
				],
			}),
		);

		const run = await runScrapeDirect(env, { trigger: "test", forceAll: true });
		expect(run.status).toBe("partial_budget");
		expect(run.aiDecided).toBe(0);
		const usage = await getDailyUsage(env.DB, today);
		expect(usage.estimated_neurons).toBe(5500);
	});

	it("normalizes empty or stringified Workflow payloads without undefined values", () => {
		const empty = normalizeWorkflowParams(undefined, "cf_abc123def456");
		expect(empty).toEqual({
			runId: "run_cf_abc123def",
			trigger: "manual",
			forceAll: false,
			sourceId: null,
			continuationDepth: 0,
		});

		const str = normalizeWorkflowParams(
			'{"runId":"run_1","trigger":"cron","forceAll":true,"sourceId":"src_netgear_ashby","continuationDepth":2}',
			"cf_x",
		);
		expect(str).toEqual({
			runId: "run_1",
			trigger: "cron",
			forceAll: true,
			sourceId: "src_netgear_ashby",
			continuationDepth: 2,
		});
	});

	it("normalizes non-standard granite decision payloads and falls back cleanly on invalid JSON", async () => {
		const sampleCandidate = {
			id: "cand_norm_1",
			source_id: "src_netgear_ashby",
			external_id: "ext_norm_1",
			content_hash: "hash_1",
			dedup_fingerprint: "fp_1",
			company: "NETGEAR",
			raw_title: "Software Engineer",
			raw_location: "Bengaluru, India",
			job_url: "https://jobs.ashbyhq.com/netgear/ext_norm_1",
			apply_url: "https://jobs.ashbyhq.com/netgear/ext_norm_1",
			published_at: null,
			salary_raw: null,
			compressed_text: "Title: Software Engineer\nRequires 2-3 years Go experience.",
			regex_exp_hint: "2-3y",
			stage: "pending_decision" as const,
			attempts: 0,
			created_at: "2026-12-17T00:00:00Z",
			updated_at: "2026-12-17T00:00:00Z",
		};

		const noisyAi = {
			run: vi.fn(async () => ({
				response: {
					verdict: "Accepted",
					is_target_role: "true",
					exp_min_years: "2",
					exp_max_years: "3",
					exp_clarity: "Clear",
					confidence: "0.91",
					exp_evidence: "2-3 years Go experience",
					reason: "Matches target engineering profile",
				},
				usage: { prompt_tokens: 200, completion_tokens: 60 },
			})),
		} as unknown as Ai;

		const normResult = await runDecisionGate(
			noisyAi,
			sampleCandidate,
			"@cf/ibm-granite/granite-4.0-h-micro",
		);
		expect(normResult.modelUsed).toBe("@cf/ibm-granite/granite-4.0-h-micro");
		expect(normResult.decision).toMatchObject({
			verdict: "stretch",
			is_target_role: true,
			exp_min_years: 2,
			exp_max_years: 3,
			exp_clarity: "explicit",
			confidence: 0.91,
		});

		const fallbackRun = vi.fn(async (model: string) => {
			if (model.includes("granite")) {
				return { response: "Not JSON output at all" };
			}
			return {
				response: {
					verdict: "accept",
					is_target_role: true,
					exp_min_years: 1,
					exp_max_years: 2,
					exp_clarity: "explicit",
					confidence: 0.88,
					exp_evidence: "1-2 years experience",
					reason: "Recovered by fallback decision model",
				},
				usage: { prompt_tokens: 210, completion_tokens: 65 },
			};
		});
		const fallbackAi = { run: fallbackRun } as unknown as Ai;

		const fallbackResult = await runDecisionGate(
			fallbackAi,
			sampleCandidate,
			"@cf/ibm-granite/granite-4.0-h-micro",
		);
		expect(fallbackResult.modelUsed).toBe("@cf/meta/llama-3.2-3b-instruct");
		expect(fallbackResult.decision.verdict).toBe("accept");
		expect(fallbackResult.decision.exp_min_years).toBe(1);
		expect(fallbackRun).toHaveBeenCalledTimes(3);

		const sparseExtractAi = {
			run: vi.fn(async () => ({
				response: {
					final_keep: true,
					role_category: "backend",
					exp_min_years: 1,
					exp_max_years: 2,
					region_tag: "india",
					ai_summary: "Builds Go APIs.",
					confidence: 0.92,
				},
				usage: { prompt_tokens: 300, completion_tokens: 90 },
			})),
		} as unknown as Ai;

		const extResult = await runSmartExtraction(
			sparseExtractAi,
			sampleCandidate,
			fallbackResult.decision,
			{
				extractModel: "@cf/zai-org/glm-4.7-flash",
				fallbackModel: "@cf/meta/llama-4-scout-17b-16e-instruct",
			},
		);
		expect(extResult.extraction.clean_role).toBe("Software Engineer");
		expect(extResult.extraction.location_clean).toBe("Bengaluru, India");
		expect(extResult.extraction.role_category).toBe("Backend");
		expect(extResult.extraction.region_tag).toBe("India");
		expect(extResult.extraction.is_india_or_remote).toBe(true);
		expect(extResult.extraction.tech_stack).toEqual([]);

		const usExtractAi = {
			run: vi.fn(async () => ({
				response: {
					final_keep: true,
					clean_role: "Hardware Systems Engineer",
					role_category: "Systems / Firmware",
					experience_label: "0-2 years",
					exp_min_years: 0,
					exp_max_years: 2,
					exp_clarity: "explicit",
					is_stretch: false,
					location_clean: "Austin, TX",
					region_tag: "US",
					is_india_or_remote: false,
					work_mode: "Hybrid",
					tech_stack: ["Firmware"],
					ai_summary: "Builds hardware test automation.",
					confidence: 0.9,
				},
				usage: { prompt_tokens: 300, completion_tokens: 90 },
			})),
		} as unknown as Ai;

		const usVetoed = await runSmartExtraction(
			usExtractAi,
			{ ...sampleCandidate, raw_location: "Hybrid" },
			fallbackResult.decision,
			{
				extractModel: "@cf/meta/llama-4-scout-17b-16e-instruct",
				fallbackModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
			},
		);
		expect(usVetoed.extraction.final_keep).toBe(false);
		expect(usVetoed.extraction.region_tag).toBe("US");

		// Verifies no double-extraction on moderate confidence (0.65) and fast bailout on 4006 quota error.
		const singleExtractRun = vi.fn(async () => ({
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
				tech_stack: ["Go"],
				ai_summary: "Builds APIs.",
				confidence: 0.65,
			},
			usage: { prompt_tokens: 280, completion_tokens: 80 },
		}));
		await runSmartExtraction(
			{ run: singleExtractRun } as unknown as Ai,
			sampleCandidate,
			fallbackResult.decision,
			{
				extractModel: "@cf/meta/llama-4-scout-17b-16e-instruct",
				fallbackModel: "@cf/meta/llama-3.2-3b-instruct",
			},
		);
		expect(singleExtractRun).toHaveBeenCalledTimes(1);

		const quotaRun = vi.fn(async () => {
			throw new Error(
				"4006: you have used up your daily free allocation of 10,000 neurons, please upgrade",
			);
		});
		await expect(
			runDecisionGate(
				{ run: quotaRun } as unknown as Ai,
				sampleCandidate,
				"@cf/ibm-granite/granite-4.0-h-micro",
			),
		).rejects.toThrow("4006");
		expect(quotaRun).toHaveBeenCalledTimes(1);

		const canadaSimplifiedAi = {
			run: vi.fn(async () => ({
				response: {
					final_keep: true,
					clean_role: "Platform Engineer",
					role_category: "DevOps / SRE",
					experience_label: "1-2 years",
					exp_min_years: 1,
					exp_max_years: 2,
					exp_clarity: "explicit",
					is_stretch: false,
					location_clean: "Remote",
					region_tag: "Remote",
					is_india_or_remote: true,
					work_mode: "Remote",
					tech_stack: ["Kubernetes"],
					ai_summary: "Manages cloud platform.",
					confidence: 0.9,
				},
				usage: { prompt_tokens: 280, completion_tokens: 80 },
			})),
		} as unknown as Ai;

		const caVetoed = await runSmartExtraction(
			canadaSimplifiedAi,
			{
				...sampleCandidate,
				raw_location: "Remote (Canada)",
				compressed_text:
					"Title: Platform Engineer | Location: Remote (Canada) | Exp: 1-2 years Kubernetes",
			},
			fallbackResult.decision,
			{
				extractModel: "@cf/meta/llama-4-scout-17b-16e-instruct",
				fallbackModel: "@cf/meta/llama-3.2-3b-instruct",
			},
		);
		expect(caVetoed.extraction.location_clean).toBe("Remote (Canada)");
		expect(caVetoed.extraction.final_keep).toBe(false);
		expect(caVetoed.extraction.is_india_or_remote).toBe(false);

		const naGuessedRemote = await runSmartExtraction(
			canadaSimplifiedAi,
			{
				...sampleCandidate,
				raw_location: "N/A",
				compressed_text:
					"Title: Backend Engineer | Location: N/A | Exp: 1-2 years Go distributed systems",
			},
			fallbackResult.decision,
			{
				extractModel: "@cf/meta/llama-4-scout-17b-16e-instruct",
				fallbackModel: "@cf/meta/llama-3.2-3b-instruct",
			},
		);
		expect(naGuessedRemote.extraction.region_tag).toBe("Global");
		expect(naGuessedRemote.extraction.is_india_or_remote).toBe(false);
	});
});
