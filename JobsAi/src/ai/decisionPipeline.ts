import {
	isIneligibleLocationForIndia,
	type CandidateProfileOptions,
} from "../pipeline/prefilter.ts";
import {
	AiDecisionSchema,
	AiJobExtractionSchema,
	EXP_CLARITIES,
	REGION_TAGS,
	ROLE_CATEGORIES,
	WORK_MODES,
	type AiDecision,
	type AiJobExtraction,
	type ScrapeCandidateRow,
} from "../types.ts";
import { logWarn } from "../utils/logger.ts";

const DECISION_SYSTEM_PROMPT = `You are a fast, cost-efficient job screening decision model for an India-based applicant.
Determine whether a job posting matches THIS target profile:
1. Role domain: Software Engineering (Backend, Frontend, Fullstack, Mobile, Embedded/Firmware, Systems, Security Eng, QA Automation/SDET) OR DevOps / SRE / Cloud / Platform / Infrastructure / Release Engineering.
   - Reject non-engineering roles (Sales, Marketing, HR, L1/L2 Support, Customer/Solutions Engineering, Pure Manual QA, Product Manager).
2. Experience rule: Around 2 years and DEFINITELY LESS THAN 3 YEARS minimum experience.
   - "accept": Explicitly requires 0-2, 1-2, ~2, <3 years, or clearly entry-level/early-career (Engineer I/II, Junior, Associate, New Grad) with no >=3y requirement.
   - "stretch": Range starts under 3 and touches 3 (e.g., "1-3 years", "0-3 years", "2-3 years").
   - "reject": Minimum required experience is >= 3 years (e.g., "3+ years", "3-5 years", "4+ years", "5+ years", "10+ years", or clearly senior/staff/lead/principal duties).
   - If years are unspecified: infer from title/duties; mark exp_clarity="unspecified" and accept ONLY if duties clearly fit early career (<=2y), else reject if mid/senior.
3. Location & remote eligibility rule for an INDIA-BASED applicant (CRITICAL):
   - "reject" ANY US-only role OR any Remote role restricted to countries/regions excluding India (e.g., "Remote (Canada)", "Remote (UK)", "Home based - EMEA", "Remote - EMEA", "AMER or EMEA", "Remote, Poland", "Remote, Israel", "Remote (LATAM)", "NYC or Remote", or requiring residency/work authorization in US/Canada/UK/EU/Australia).
   - Accept India roles ("Bengaluru", "India"), Worldwide/Anywhere Remote roles, APAC/Asia Remote roles open to India, or unrestricted Remote roles.

Respond ONLY with a single JSON object using these exact enum values:
{"verdict":"accept|stretch|reject","is_target_role":true,"exp_min_years":1,"exp_max_years":2,"exp_clarity":"explicit|inferred|unspecified","confidence":0.9,"exp_evidence":"1-2 years experience","reason":"short reason"}`;

const EXTRACTION_SYSTEM_PROMPT = `You are an expert engineering job analyst extracting structured metadata for an India-based applicant seeking <3-year experience Software & DevOps roles.

Rules:
- Set final_keep=false if closer reading reveals this is NOT Software/DevOps/Cloud/Systems/Automation engineering, OR requires >= 3 years minimum experience (e.g., "3+ years", "3-5 years", "4+ years", "5+ years"), OR is US-only, OR is a Remote role restricted to non-India countries/regions (e.g., Canada, UK, Europe/EU, EMEA, Americas/AMER, LATAM, Israel, Poland, Australia).
- Preserve country/region qualifiers from Location in location_clean (e.g., keep "Remote (Canada)" or "Home based - EMEA"; NEVER strip a restriction down to "Remote").
- Set is_stretch=true ONLY when the requirement starts under 3 and reaches 3 (e.g. "1-3 years", "0-3 years", "2-3 years").
- Set region_tag carefully:
  - "India" if any listed location is in India (Bengaluru, Chennai, Hyderabad, Pune, Mumbai, Delhi/NCR, Noida, Gurgaon, India).
  - "Remote" ONLY if remote / worldwide / work-from-anywhere / APAC-remote open to someone living in India.
  - Otherwise "US", "Europe", "APAC", or "Global". Never tag Location="N/A" as Remote unless description explicitly says remote/worldwide.
- Set is_india_or_remote=true ONLY if location includes India OR is genuinely open to an India-based remote applicant. If Remote excludes India ("Remote (Canada)", "Home based - EMEA", "AMER or EMEA", etc.), set is_india_or_remote=false and final_keep=false.
- Extract up to 8 concise tech_stack tags (e.g. "Go", "Python", "Kubernetes", "AWS", "Terraform", "React", "TypeScript", "C++", "Linux").
- Set evidence_quote to a short verbatim snippet from the posting showing experience required (or early-career level).
- Keep ai_summary concise (1-2 sentences) describing what the engineer builds and why it fits.`;

const DECISION_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: [
		"verdict",
		"is_target_role",
		"exp_min_years",
		"exp_max_years",
		"exp_clarity",
		"confidence",
		"exp_evidence",
		"reason",
	],
	properties: {
		verdict: { type: "string", enum: ["accept", "stretch", "reject"] },
		is_target_role: { type: "boolean" },
		exp_min_years: { type: ["number", "null"] },
		exp_max_years: { type: ["number", "null"] },
		exp_clarity: { type: "string", enum: [...EXP_CLARITIES] },
		confidence: { type: "number", minimum: 0, maximum: 1 },
		exp_evidence: { type: ["string", "null"] },
		reason: { type: "string" },
	},
} as const;

const EXTRACTION_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: [
		"final_keep",
		"clean_role",
		"role_category",
		"experience_label",
		"exp_min_years",
		"exp_max_years",
		"exp_clarity",
		"is_stretch",
		"location_clean",
		"region_tag",
		"is_india_or_remote",
		"work_mode",
		"tech_stack",
		"salary_text",
		"ai_summary",
		"evidence_quote",
		"confidence",
		"rejection_reason",
	],
	properties: {
		final_keep: { type: "boolean" },
		clean_role: { type: "string" },
		role_category: { type: "string", enum: [...ROLE_CATEGORIES] },
		experience_label: { type: "string" },
		exp_min_years: { type: ["number", "null"] },
		exp_max_years: { type: ["number", "null"] },
		exp_clarity: { type: "string", enum: [...EXP_CLARITIES] },
		is_stretch: { type: "boolean" },
		location_clean: { type: "string" },
		region_tag: { type: "string", enum: [...REGION_TAGS] },
		is_india_or_remote: { type: "boolean" },
		work_mode: { type: "string", enum: [...WORK_MODES] },
		tech_stack: { type: "array", items: { type: "string" } },
		salary_text: { type: ["string", "null"] },
		ai_summary: { type: "string" },
		evidence_quote: { type: ["string", "null"] },
		confidence: { type: "number", minimum: 0, maximum: 1 },
		rejection_reason: { type: ["string", "null"] },
	},
} as const;

/**
 * Conservative Neuron estimator calibrated to Cloudflare Workers AI pricing
 * ($0.011 per 1,000 Neurons) with a 1.25x safety margin.
 */
export function estimateNeurons(
	model: string,
	promptTokens: number,
	completionTokens: number,
): number {
	const safetyFactor = 1.25;
	let inputNeuronsPer1M = 25_000;
	let outputNeuronsPer1M = 80_000;

	if (model.includes("granite-4.0-h-micro")) {
		// $0.017/M input (~1,542 Neurons/M), $0.112/M output (~10,158 Neurons/M)
		inputNeuronsPer1M = 1_542;
		outputNeuronsPer1M = 10_158;
	} else if (model.includes("llama-3.2-3b")) {
		// $0.051/M input (~4,625 Neurons/M), $0.335/M output (~30,450 Neurons/M)
		inputNeuronsPer1M = 4_625;
		outputNeuronsPer1M = 30_450;
	} else if (model.includes("glm-4.7-flash")) {
		// $0.060/M input (~5,500 Neurons/M), $0.400/M output (~36,400 Neurons/M)
		inputNeuronsPer1M = 5_500;
		outputNeuronsPer1M = 36_400;
	} else if (model.includes("llama-4-scout")) {
		// $0.270/M input (~24,545 Neurons/M), $0.850/M output (~77,273 Neurons/M)
		inputNeuronsPer1M = 24_545;
		outputNeuronsPer1M = 77_273;
	} else if (model.includes("llama-3.3-70b")) {
		// $0.293/M input (~26,637 Neurons/M), $2.253/M output (~204,819 Neurons/M)
		inputNeuronsPer1M = 26_637;
		outputNeuronsPer1M = 204_819;
	}

	const raw =
		(promptTokens / 1_000_000) * inputNeuronsPer1M +
		(completionTokens / 1_000_000) * outputNeuronsPer1M;

	return Math.max(0.25, Number((raw * safetyFactor).toFixed(2)));
}

function parseJsonText(text: string): unknown {
	const trimmed = text.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
	const candidate = fenced ? fenced[1].trim() : trimmed;
	try {
		return JSON.parse(candidate);
	} catch {
		const start = candidate.indexOf("{");
		const end = candidate.lastIndexOf("}");
		if (start >= 0 && end > start) {
			return JSON.parse(candidate.slice(start, end + 1));
		}
		throw new Error(`Invalid JSON from Workers AI: ${trimmed.slice(0, 140)}`);
	}
}

function extractRawJsonCandidate(rawOutput: unknown): unknown {
	if (rawOutput && typeof rawOutput === "object") {
		const rec = rawOutput as Record<string, unknown>;
		if ("response" in rec && rec.response !== undefined) {
			if (typeof rec.response === "object" && rec.response !== null) return rec.response;
			if (typeof rec.response === "string") return parseJsonText(rec.response);
		}
		if (Array.isArray(rec.choices) && rec.choices.length > 0) {
			const first = rec.choices[0] as { message?: { content?: unknown } };
			const content = first?.message?.content;
			if (typeof content === "string") return parseJsonText(content);
			if (content && typeof content === "object") return content;
		}
	}
	if (typeof rawOutput === "string") {
		return parseJsonText(rawOutput);
	}
	throw new Error("Unrecognized Workers AI response shape");
}

function extractTokenUsage(
	rawOutput: unknown,
	promptChars: number,
	defaultCompletionTokens: number,
): { promptTokens: number; completionTokens: number } {
	if (rawOutput && typeof rawOutput === "object") {
		const usage = (rawOutput as { usage?: Record<string, unknown> }).usage;
		if (
			usage &&
			typeof usage.prompt_tokens === "number" &&
			typeof usage.completion_tokens === "number"
		) {
			return {
				promptTokens: usage.prompt_tokens,
				completionTokens: usage.completion_tokens,
			};
		}
	}
	return {
		promptTokens: Math.ceil(promptChars / 4),
		completionTokens: defaultCompletionTokens,
	};
}

const AI_CALL_TIMEOUT_MS = 45_000;

export function isQuotaOrRateLimitError(err: unknown): boolean {
	const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
	return (
		msg.includes("quota") ||
		msg.includes("rate limit") ||
		msg.includes("429") ||
		msg.includes("4006") ||
		msg.includes("free allocation") ||
		msg.includes("neurons") ||
		msg.includes("daily limit")
	);
}

async function runStructuredModel<T>(
	ai: Ai,
	model: string,
	systemPrompt: string,
	userPrompt: string,
	schema: unknown,
	parseFn: (data: unknown) => T,
	maxTokens: number,
	useJsonSchema: boolean,
): Promise<{ data: T; promptTokens: number; completionTokens: number }> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const raw = await Promise.race([
		ai.run(
			model as keyof AiModels,
			{
				messages: [
					{ role: "system", content: systemPrompt },
					{ role: "user", content: userPrompt },
				],
				temperature: 0,
				max_tokens: maxTokens,
				response_format: useJsonSchema
					? { type: "json_schema", json_schema: schema }
					: { type: "json_object" },
			} as BaseAiTextGeneration["inputs"],
		),
		new Promise<never>((_, reject) => {
			timer = setTimeout(
				() => reject(new Error(`Workers AI call timed out (${AI_CALL_TIMEOUT_MS}ms) for ${model}`)),
				AI_CALL_TIMEOUT_MS,
			);
		}),
	]).finally(() => {
		if (timer !== undefined) clearTimeout(timer);
	});

	const jsonCandidate = extractRawJsonCandidate(raw);
	const data = parseFn(jsonCandidate);
	const usage = extractTokenUsage(
		raw,
		systemPrompt.length + userPrompt.length,
		Math.round(maxTokens * 0.45),
	);
	return { data, ...usage };
}

function buildDecisionPrompt(candidate: ScrapeCandidateRow): string {
	return [
		candidate.regex_exp_hint ? `Regex-Exp-Hint: ${candidate.regex_exp_hint}` : null,
		candidate.compressed_text,
	]
		.filter((x): x is string => Boolean(x))
		.join("\n");
}

export interface DecisionRunResult {
	decision: AiDecision;
	modelUsed: string;
	promptTokens: number;
	completionTokens: number;
	estimatedNeurons: number;
}

function toNullableNumber(value: unknown): number | null {
	if (value === null || value === undefined || value === "") return null;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string") {
		const n = Number.parseFloat(value.trim());
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

function toBoolean(value: unknown, fallback = false): boolean {
	if (typeof value === "boolean") return value;
	if (typeof value === "string") {
		const s = value.trim().toLowerCase();
		if (s === "true" || s === "yes" || s === "1") return true;
		if (s === "false" || s === "no" || s === "0") return false;
	}
	return fallback;
}

function normalizeEnum<T extends string>(
	value: unknown,
	allowed: readonly T[],
	synonyms: Record<string, T>,
	fallback: T,
): T {
	if (typeof value !== "string") return fallback;
	const lower = value.trim().toLowerCase();
	for (const item of allowed) {
		if (item.toLowerCase() === lower) return item;
	}
	for (const [k, mapped] of Object.entries(synonyms)) {
		if (lower === k || lower.includes(k)) return mapped;
	}
	return fallback;
}

function normalizeDecisionCandidate(raw: unknown): unknown {
	if (!raw || typeof raw !== "object") return raw;
	const rec = { ...(raw as Record<string, unknown>) };
	rec.verdict = normalizeEnum(
		rec.verdict,
		["accept", "stretch", "reject"] as const,
		{
			accepted: "accept",
			approve: "accept",
			keep: "accept",
			pass: "accept",
			yes: "accept",
			borderline: "stretch",
			maybe: "stretch",
			"1-3": "stretch",
			rejected: "reject",
			decline: "reject",
			skip: "reject",
			drop: "reject",
			no: "reject",
		},
		"reject",
	);
	rec.is_target_role = toBoolean(rec.is_target_role, rec.verdict !== "reject");
	rec.exp_min_years = toNullableNumber(rec.exp_min_years);
	rec.exp_max_years = toNullableNumber(rec.exp_max_years);
	rec.exp_clarity = normalizeEnum(
		rec.exp_clarity,
		EXP_CLARITIES,
		{ clear: "explicit", implied: "inferred", unknown: "unspecified", none: "unspecified" },
		"unspecified",
	);
	const conf = toNullableNumber(rec.confidence);
	rec.confidence = conf !== null ? Math.max(0, Math.min(1, conf)) : 0.7;
	if (typeof rec.exp_evidence === "string") {
		rec.exp_evidence = rec.exp_evidence.slice(0, 180);
	} else {
		rec.exp_evidence = null;
	}
	rec.reason =
		typeof rec.reason === "string" && rec.reason.trim()
			? rec.reason.slice(0, 220)
			: "Evaluated by decision gate";
	return rec;
}

function normalizeExtractionCandidate(raw: unknown, candidate: ScrapeCandidateRow): unknown {
	if (!raw || typeof raw !== "object") return raw;
	const rec = { ...(raw as Record<string, unknown>) };
	rec.final_keep = toBoolean(rec.final_keep, true);
	rec.clean_role =
		typeof rec.clean_role === "string" && rec.clean_role.trim()
			? rec.clean_role.trim().slice(0, 140)
			: candidate.raw_title;
	rec.role_category = normalizeEnum(
		rec.role_category,
		ROLE_CATEGORIES,
		{
			devops: "DevOps / SRE",
			sre: "DevOps / SRE",
			cloud: "Cloud / Platform",
			platform: "Cloud / Platform",
			infra: "Cloud / Platform",
			backend: "Backend",
			"back-end": "Backend",
			fullstack: "Fullstack",
			"full-stack": "Fullstack",
			frontend: "Frontend",
			"front-end": "Frontend",
			firmware: "Systems / Firmware",
			embedded: "Systems / Firmware",
			system: "Systems / Firmware",
			qa: "QA / SDET",
			sdet: "QA / SDET",
			automation: "QA / SDET",
		},
		"Software Engineering",
	);
	const expMin = toNullableNumber(rec.exp_min_years);
	rec.exp_min_years = expMin;
	rec.exp_max_years = toNullableNumber(rec.exp_max_years);
	rec.experience_label =
		typeof rec.experience_label === "string" && rec.experience_label.trim()
			? rec.experience_label.trim().slice(0, 48)
			: candidate.regex_exp_hint || (expMin !== null ? `${expMin}+ yrs` : "unspecified");
	rec.exp_clarity = normalizeEnum(
		rec.exp_clarity,
		EXP_CLARITIES,
		{ clear: "explicit", implied: "inferred", unknown: "unspecified" },
		"unspecified",
	);
	rec.is_stretch = toBoolean(rec.is_stretch, false);
	rec.location_clean =
		typeof rec.location_clean === "string" && rec.location_clean.trim()
			? rec.location_clean.trim().slice(0, 120)
			: candidate.raw_location || "Unspecified";
	rec.region_tag = normalizeEnum(
		rec.region_tag,
		REGION_TAGS,
		{ india: "India", remote: "Remote", usa: "US", "united states": "US", eu: "Europe" },
		"Global",
	);
	rec.is_india_or_remote = toBoolean(
		rec.is_india_or_remote,
		rec.region_tag === "India" || rec.region_tag === "Remote",
	);
	rec.work_mode = normalizeEnum(
		rec.work_mode,
		WORK_MODES,
		{ remote: "Remote", hybrid: "Hybrid", onsite: "Onsite", "on-site": "Onsite" },
		"Unspecified",
	);
	rec.tech_stack = Array.isArray(rec.tech_stack)
		? rec.tech_stack
				.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
				.slice(0, 8)
		: [];
	rec.salary_text =
		typeof rec.salary_text === "string" && rec.salary_text.trim()
			? rec.salary_text.trim().slice(0, 80)
			: null;
	const conf = toNullableNumber(rec.confidence);
	rec.confidence = conf !== null ? Math.max(0, Math.min(1, conf)) : 0.8;
	rec.ai_summary =
		typeof rec.ai_summary === "string" && rec.ai_summary.trim()
			? rec.ai_summary.slice(0, 320)
			: `${rec.clean_role as string} role at ${candidate.company}.`;
	rec.evidence_quote =
		typeof rec.evidence_quote === "string" && rec.evidence_quote.trim()
			? rec.evidence_quote.slice(0, 240)
			: null;
	rec.rejection_reason =
		typeof rec.rejection_reason === "string" && rec.rejection_reason.trim()
			? rec.rejection_reason.slice(0, 220)
			: null;
	return rec;
}

function buildDecisionSystemPrompt(maxExpYears: number, strictIndia: boolean): string {
	if (maxExpYears === 3 && strictIndia) {
		return DECISION_SYSTEM_PROMPT;
	}
	const locRule = strictIndia
		? `3. Location & remote eligibility rule for an INDIA-BASED applicant (CRITICAL):
   - "reject" ANY US-only role OR any Remote role restricted to countries/regions excluding India (e.g., "Remote (Canada)", "Remote (UK)", "Home based - EMEA", "AMER or EMEA", or requiring residency/work authorization in US/Canada/UK/EU/Australia).
   - Accept India roles, Worldwide/Anywhere Remote roles, APAC/Asia Remote roles open to India, or unrestricted Remote roles.`
		: `3. Location rule: Accept roles in any region (India, Remote, US, Europe, APAC, Global).`;
	return `You are a fast, cost-efficient job screening decision model.
Determine whether a job posting matches THIS target profile:
1. Role domain: Software Engineering (Backend, Frontend, Fullstack, Mobile, Embedded/Firmware, Systems, Security Eng, QA Automation/SDET) OR DevOps / SRE / Cloud / Platform / Infrastructure / Release Engineering.
   - Reject non-engineering roles (Sales, Marketing, HR, L1/L2 Support, Customer/Solutions Engineering, Pure Manual QA, Product Manager).
2. Experience rule: Strictly LESS THAN ${maxExpYears} YEARS minimum experience.
   - "accept": Explicitly requires < ${maxExpYears} years minimum experience with max < ${maxExpYears}, or fits the experience cap cleanly.
   - "stretch": Range starts under ${maxExpYears} and touches ${maxExpYears} (e.g., "${Math.max(0, maxExpYears - 2)}-${maxExpYears} years").
   - "reject": Minimum required experience is >= ${maxExpYears} years.
${locRule}

Respond ONLY with a single JSON object using these exact enum values:
{"verdict":"accept|stretch|reject","is_target_role":true,"exp_min_years":1,"exp_max_years":2,"exp_clarity":"explicit|inferred|unspecified","confidence":0.9,"exp_evidence":"1-2 years experience","reason":"short reason"}`;
}

function buildExtractionSystemPrompt(maxExpYears: number, strictIndia: boolean): string {
	if (maxExpYears === 3 && strictIndia) {
		return EXTRACTION_SYSTEM_PROMPT;
	}
	const locVeto = strictIndia
		? `, OR is US-only, OR is a Remote role restricted to non-India countries/regions`
		: "";
	return `You are an expert engineering job analyst extracting structured metadata for Software & DevOps roles (<${maxExpYears} years experience).

Rules:
- Set final_keep=false if closer reading reveals this is NOT Software/DevOps/Cloud/Systems/Automation engineering, OR requires >= ${maxExpYears} years minimum experience${locVeto}.
- Preserve country/region qualifiers from Location in location_clean.
- Set is_stretch=true ONLY when the requirement starts under ${maxExpYears} and reaches ${maxExpYears}.
- Set region_tag to "India", "Remote", "US", "Europe", "APAC", or "Global".
- Set is_india_or_remote=true ONLY if location includes India OR is genuinely open to an India-based remote applicant.
- Extract up to 8 concise tech_stack tags.
- Set evidence_quote to a short verbatim snippet from the posting showing experience required.
- Keep ai_summary concise (1-2 sentences) describing what the engineer builds.`;
}

export async function runDecisionGate(
	ai: Ai,
	candidate: ScrapeCandidateRow,
	decisionModel: string,
	fallbackDecisionModel = "@cf/meta/llama-3.2-3b-instruct",
	profile?: CandidateProfileOptions,
): Promise<DecisionRunResult> {
	const maxExpYears = profile?.maxExpYears ?? 3;
	const strictIndia = profile?.strictIndiaEligibility !== false;
	const systemPrompt = buildDecisionSystemPrompt(maxExpYears, strictIndia);
	const userPrompt = buildDecisionPrompt(candidate);
	const parseDecision = (val: unknown): AiDecision => {
		const normalized = normalizeDecisionCandidate(val);
		const parsed = AiDecisionSchema.safeParse(normalized);
		if (!parsed.success) {
			throw new Error(
				`Decision schema error: ${parsed.error.issues[0]?.message ?? "invalid"} | raw=${JSON.stringify(val).slice(0, 100)}`,
			);
		}
		return parsed.data;
	};

	let modelUsed = decisionModel;
	let res: { data: AiDecision; promptTokens: number; completionTokens: number };
	try {
		res = await runStructuredModel(
			ai,
			decisionModel,
			systemPrompt,
			userPrompt,
			DECISION_JSON_SCHEMA,
			parseDecision,
			220,
			true,
		);
	} catch (firstErr) {
		if (isQuotaOrRateLimitError(firstErr)) throw firstErr;
		logWarn("Primary decision model schema failed, trying json_object/fallback", {
			candidateId: candidate.id,
			model: decisionModel,
			error: firstErr instanceof Error ? firstErr.message : String(firstErr),
		});
		try {
			res = await runStructuredModel(
				ai,
				decisionModel,
				systemPrompt,
				userPrompt,
				DECISION_JSON_SCHEMA,
				parseDecision,
				220,
				false,
			);
		} catch (secondErr) {
			if (isQuotaOrRateLimitError(secondErr)) throw secondErr;
			modelUsed = fallbackDecisionModel;
			res = await runStructuredModel(
				ai,
				fallbackDecisionModel,
				systemPrompt,
				userPrompt,
				DECISION_JSON_SCHEMA,
				parseDecision,
				220,
				true,
			);
		}
	}

	const decision = { ...res.data };
	if (decision.exp_min_years !== null && decision.exp_min_years >= maxExpYears) {
		decision.verdict = "reject";
		decision.reason = decision.reason || `Minimum years >= ${maxExpYears}`;
	} else if (
		decision.verdict === "accept" &&
		decision.exp_max_years === maxExpYears &&
		(decision.exp_min_years ?? 0) < maxExpYears
	) {
		decision.verdict = "stretch";
	}

	const neurons = estimateNeurons(modelUsed, res.promptTokens, res.completionTokens);
	return {
		decision,
		modelUsed,
		promptTokens: res.promptTokens,
		completionTokens: res.completionTokens,
		estimatedNeurons: neurons,
	};
}

export interface ExtractionRunResult {
	extraction: AiJobExtraction;
	modelUsed: string;
	promptTokens: number;
	completionTokens: number;
	estimatedNeurons: number;
}

function enforcePostExtractionGuards(
	raw: AiJobExtraction,
	candidate: ScrapeCandidateRow,
	maxExpYears: number,
	strictIndia: boolean,
): AiJobExtraction {
	const out = { ...raw };
	if (out.exp_min_years !== null && out.exp_min_years >= maxExpYears) {
		out.final_keep = false;
		out.rejection_reason =
			out.rejection_reason || `Requires ${out.exp_min_years}+ years (>= ${maxExpYears})`;
	}
	if (out.exp_max_years === maxExpYears && (out.exp_min_years ?? 0) < maxExpYears) {
		out.is_stretch = true;
	}
	if (
		out.location_clean.trim().toLowerCase() === "remote" &&
		candidate.raw_location.trim() &&
		!/^(?:remote|n\/a)$/i.test(candidate.raw_location.trim())
	) {
		out.location_clean = candidate.raw_location.trim().slice(0, 120);
	}
	if (
		/\bindia\b|bengaluru|bangalore|chennai|hyderabad|pune|mumbai|noida|gurgaon|gurugram/i.test(
			out.location_clean,
		)
	) {
		out.region_tag = "India";
		out.is_india_or_remote = true;
	} else if (out.region_tag === "Remote") {
		const rawLoc = candidate.raw_location.trim();
		const textHasRemoteOrIndia = /\b(remote|worldwide|anywhere|india|apac)\b/i.test(
			`${rawLoc} ${candidate.compressed_text}`,
		);
		if (/^n\/a$/i.test(rawLoc) && !textHasRemoteOrIndia) {
			out.region_tag = "Global";
			out.is_india_or_remote = false;
		} else {
			out.is_india_or_remote = true;
		}
	}
	if (
		strictIndia &&
		(out.region_tag === "US" ||
			isIneligibleLocationForIndia(candidate.raw_location, candidate.compressed_text) ||
			isIneligibleLocationForIndia(out.location_clean, candidate.compressed_text))
	) {
		out.is_india_or_remote = false;
		out.final_keep = false;
		out.rejection_reason =
			out.rejection_reason || "Location or restricted remote excludes India applicant";
	} else if (
		!strictIndia &&
		isIneligibleLocationForIndia(out.location_clean, candidate.compressed_text)
	) {
		out.is_india_or_remote = false;
	}
	return out;
}

export async function runSmartExtraction(
	ai: Ai,
	candidate: ScrapeCandidateRow,
	decision: AiDecision,
	options: {
		extractModel: string;
		fallbackModel: string;
		maxExpYears?: number;
		strictIndiaEligibility?: boolean;
	},
): Promise<ExtractionRunResult> {
	const maxExpYears = options.maxExpYears ?? 3;
	const strictIndia = options.strictIndiaEligibility !== false;
	const systemPrompt = buildExtractionSystemPrompt(maxExpYears, strictIndia);
	const userPrompt = [
		`Decision-Verdict: ${decision.verdict} (conf ${decision.confidence.toFixed(2)})`,
		decision.exp_evidence ? `Decision-Evidence: ${decision.exp_evidence}` : null,
		candidate.salary_raw ? `Salary-Feed: ${candidate.salary_raw}` : null,
		"",
		candidate.compressed_text,
	]
		.filter((x): x is string => x !== null)
		.join("\n");

	const parseExtraction = (val: unknown): AiJobExtraction => {
		const normalized = normalizeExtractionCandidate(val, candidate);
		const parsed = AiJobExtractionSchema.safeParse(normalized);
		if (!parsed.success) {
			throw new Error(
				`Extraction schema error: ${parsed.error.issues[0]?.message ?? "invalid"} | raw=${JSON.stringify(val).slice(0, 100)}`,
			);
		}
		return enforcePostExtractionGuards(parsed.data, candidate, maxExpYears, strictIndia);
	};

	const primaryMaxTokens = options.extractModel.includes("glm") ? 1100 : 460;

	try {
		const primary = await runStructuredModel(
			ai,
			options.extractModel,
			systemPrompt,
			userPrompt,
			EXTRACTION_JSON_SCHEMA,
			parseExtraction,
			primaryMaxTokens,
			true,
		);
		const estimatedNeurons = estimateNeurons(
			options.extractModel,
			primary.promptTokens,
			primary.completionTokens,
		);
		return {
			extraction: primary.data,
			modelUsed: options.extractModel,
			promptTokens: primary.promptTokens,
			completionTokens: primary.completionTokens,
			estimatedNeurons,
		};
	} catch (primaryErr) {
		if (isQuotaOrRateLimitError(primaryErr)) throw primaryErr;
		logWarn("Primary extraction model failed, trying fallback model", {
			candidateId: candidate.id,
			primaryModel: options.extractModel,
			error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
		});
	}

	try {
		const fallback = await runStructuredModel(
			ai,
			options.fallbackModel,
			systemPrompt,
			userPrompt,
			EXTRACTION_JSON_SCHEMA,
			parseExtraction,
			460,
			true,
		);
		const neurons = estimateNeurons(
			options.fallbackModel,
			fallback.promptTokens,
			fallback.completionTokens,
		);
		return {
			extraction: fallback.data,
			modelUsed: options.fallbackModel,
			promptTokens: fallback.promptTokens,
			completionTokens: fallback.completionTokens,
			estimatedNeurons: neurons,
		};
	} catch (fallbackErr) {
		if (isQuotaOrRateLimitError(fallbackErr)) throw fallbackErr;
		const relaxed = await runStructuredModel(
			ai,
			options.fallbackModel,
			systemPrompt,
			userPrompt,
			EXTRACTION_JSON_SCHEMA,
			parseExtraction,
			460,
			false,
		);
		const neurons = estimateNeurons(
			options.fallbackModel,
			relaxed.promptTokens,
			relaxed.completionTokens,
		);
		return {
			extraction: relaxed.data,
			modelUsed: options.fallbackModel,
			promptTokens: relaxed.promptTokens,
			completionTokens: relaxed.completionTokens,
			estimatedNeurons: neurons,
		};
	}
}
