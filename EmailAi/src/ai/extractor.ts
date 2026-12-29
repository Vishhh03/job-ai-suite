import {
	AI_EMAIL_CATEGORIES,
	APPLICATION_STATUSES,
	AiExtractionSchema,
	type AiExtraction,
	type ParsedGmailMessage,
} from "../types.ts";
import { logWarn } from "../utils/logger.ts";

const SYSTEM_PROMPT = `You are a strict, skeptical job-application email parser.
Your job is to inspect one email (either received in Inbox or sent from Sent) and determine whether it is GENUINE proof that THIS USER personally applied to a specific employer, or a direct update on a submitted job application.

CRITICAL FALSE-POSITIVE EXCLUSIONS (classify as "not_job_related" or "job_alert_digest"):
- Promotional / clickbait marketing emails selling courses, bootcamps, or certifications (e.g., "Update: Confirm your application to explore Data Science...", "20% off", "Claim your seat", Coding Ninjas, ASCE, Coursera).
- Hackathons, coding challenges, or prize contests (e.g., "$3,000 in prizes", DEV Community challenges).
- Newsletters, Substack posts, LinkedIn post reactions ("X reacted to this post"), LinkedIn newsletters, Quora Digests ("I got a job offer with a CTC of..."), or Glassdoor employee review digests.
- Job board postings or alerts ("A new job matching your skills has been posted", "decide if you should apply", "check out jobs applied by other...", TeacherOn, Naukri alerts).
- Platform onboarding / welcome emails ("Welcome to Wellfound!", "Your guide to getting started") that do NOT confirm a specific company application.
- Cold inbound recruiter outreach pitching an opportunity the user has not applied to yet -> classify as "cold_recruiter_outreach".

TRACKABLE CATEGORIES (ONLY when the user actually applied or received a real application update):
1. Direction = "sent":
   - "direct_application_sent": User is emailing a company/recruiter to apply for a role or following up on their application.
   - Otherwise "not_job_related".
2. Direction = "inbox":
   - "application_confirmation": Genuine confirmation that THIS USER's application to a specific company & role was submitted/received (e.g., Greenhouse, Lever, Workday, Ashby, Wellfound "Application to <Company> successfully submitted", LinkedIn "Your application was sent to <Company>"). Status = "Applied".
   - "assessment": Real coding test, OA, take-home assignment for an applied job (HackerRank, CodeSignal, Karat, HireVue). Status = "Assessment".
   - "interview": Direct recruiter/hiring manager scheduling or confirming an interview for an applied role. Status = "Interviewing".
   - "offer": Official job offer for an applied role. Status = "Offer".
   - "rejection": Rejection / "not moving forward" on an applied role. Status = "Rejected".
   - "withdrawn": Confirmation the user withdrew an application. Status = "Withdrawn".

FIELD RULES:
- Never use placeholder text like "N/A", "Not specified", or "Unknown" for company or role; return null if missing.
- Set evidence_quote to a short verbatim quote from the email proving the user applied or has an interview/status update (or null if not an application).
- Only set confidence >= 0.80 when there is clear, unambiguous proof of a real personal job application at a real employer. If unsure, keep confidence < 0.70 and explain in uncertainty_reason.`;

const EXTRACTION_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: [
		"category",
		"confidence",
		"company",
		"role",
		"status",
		"source_ats",
		"location",
		"contact",
		"summary",
		"evidence_quote",
		"uncertainty_reason",
	],
	properties: {
		category: { type: "string", enum: [...AI_EMAIL_CATEGORIES] },
		confidence: { type: "number", minimum: 0, maximum: 1 },
		company: { type: ["string", "null"] },
		role: { type: ["string", "null"] },
		status: { type: ["string", "null"], enum: [...APPLICATION_STATUSES, null] },
		source_ats: { type: ["string", "null"] },
		location: { type: ["string", "null"] },
		contact: { type: ["string", "null"] },
		summary: { type: "string" },
		evidence_quote: { type: ["string", "null"] },
		uncertainty_reason: { type: ["string", "null"] },
	},
} as const;

export interface ExtractionResult {
	extraction: AiExtraction;
	modelUsed: string;
	promptTokens: number;
	completionTokens: number;
	estimatedNeurons: number;
}

/**
 * Conservative Neuron estimator per model based on published Cloudflare Workers AI token rates
 * converted at $0.011 per 1,000 Neurons with a 1.25x safety margin so free-tier budgeting stays safe.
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
		// $0.017/M input (~1,545 Neurons/M), $0.112/M output (~10,182 Neurons/M)
		inputNeuronsPer1M = 1_546;
		outputNeuronsPer1M = 10_182;
	} else if (model.includes("llama-4-scout")) {
		// $0.27/M input (~24,545 Neurons/M), $0.85/M output (~77,273 Neurons/M)
		inputNeuronsPer1M = 24_546;
		outputNeuronsPer1M = 77_273;
	} else if (model.includes("llama-3.3-70b")) {
		// $0.293/M input (~26,636 Neurons/M), $2.253/M output (~204,818 Neurons/M)
		inputNeuronsPer1M = 26_637;
		outputNeuronsPer1M = 204_819;
	} else if (model.includes("glm-4.7-flash")) {
		// $0.0605/M input (~5,500 Neurons/M), $0.40/M output (~36,364 Neurons/M)
		inputNeuronsPer1M = 5_500;
		outputNeuronsPer1M = 36_364;
	}

	const raw =
		(promptTokens / 1_000_000) * inputNeuronsPer1M +
		(completionTokens / 1_000_000) * outputNeuronsPer1M;

	return Math.max(0.5, Number((raw * safetyFactor).toFixed(2)));
}

function buildUserPrompt(msg: ParsedGmailMessage): string {
	return [
		`Direction: ${msg.direction}`,
		`Date: ${msg.emailDateIso}`,
		`From: ${msg.from}`,
		`To: ${msg.to}`,
		`Subject: ${msg.subject}`,
		msg.listUnsubscribe ? "Has-List-Unsubscribe: yes" : "Has-List-Unsubscribe: no",
		msg.attachmentNames.length > 0 ? `Attachments: ${msg.attachmentNames.join(", ")}` : null,
		"",
		"Email Body:",
		msg.bodyText || msg.snippet,
	]
		.filter((line) => line !== null)
		.join("\n");
}

function extractRawJsonCandidate(rawOutput: unknown): unknown {
	if (rawOutput && typeof rawOutput === "object") {
		const record = rawOutput as Record<string, unknown>;
		if ("response" in record && record.response !== undefined) {
			if (typeof record.response === "object" && record.response !== null) {
				return record.response;
			}
			if (typeof record.response === "string") {
				return parseJsonText(record.response);
			}
		}
		if (Array.isArray(record.choices) && record.choices.length > 0) {
			const first = record.choices[0] as { message?: { content?: unknown } };
			const content = first?.message?.content;
			if (typeof content === "string") {
				return parseJsonText(content);
			}
			if (content && typeof content === "object") {
				return content;
			}
		}
	}
	if (typeof rawOutput === "string") {
		return parseJsonText(rawOutput);
	}
	throw new Error("Unrecognized Workers AI output payload");
}

function parseJsonText(text: string): unknown {
	const trimmed = text.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
	const jsonCandidate = fenced ? fenced[1].trim() : trimmed;
	try {
		return JSON.parse(jsonCandidate);
	} catch {
		const start = jsonCandidate.indexOf("{");
		const end = jsonCandidate.lastIndexOf("}");
		if (start >= 0 && end > start) {
			return JSON.parse(jsonCandidate.slice(start, end + 1));
		}
		throw new Error(`Invalid JSON from Workers AI: ${trimmed.slice(0, 160)}`);
	}
}

function extractTokenUsage(
	rawOutput: unknown,
	promptChars: number,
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
		completionTokens: 150,
	};
}

async function runSingleInference(
	ai: Ai,
	model: string,
	userPrompt: string,
	useJsonSchema: boolean,
): Promise<{ extraction: AiExtraction; promptTokens: number; completionTokens: number }> {
	const messages = [
		{ role: "system", content: SYSTEM_PROMPT },
		{ role: "user", content: userPrompt },
	];

	const responseFormat = useJsonSchema
		? { type: "json_schema", json_schema: EXTRACTION_JSON_SCHEMA }
		: { type: "json_object" };

	const raw = await ai.run(
		model as keyof AiModels,
		{
			messages,
			temperature: 0,
			max_tokens: 500,
			response_format: responseFormat,
		} as BaseAiTextGeneration["inputs"],
	);

	const parsedJson = extractRawJsonCandidate(raw);
	const validated = AiExtractionSchema.safeParse(parsedJson);
	if (!validated.success) {
		throw new Error(`Schema validation failed: ${validated.error.issues[0]?.message ?? "invalid"}`);
	}

	const usage = extractTokenUsage(raw, SYSTEM_PROMPT.length + userPrompt.length);
	return {
		extraction: validated.data,
		...usage,
	};
}

export async function extractJobEmailWithAi(
	ai: Ai,
	msg: ParsedGmailMessage,
	options: {
		primaryModel: string;
		fallbackModel: string;
		allowEscalation?: boolean;
	},
): Promise<ExtractionResult> {
	const userPrompt = buildUserPrompt(msg);
	let totalNeurons = 0;
	let totalPromptTokens = 0;
	let totalCompletionTokens = 0;

	try {
		const primary = await runSingleInference(ai, options.primaryModel, userPrompt, true);
		totalPromptTokens += primary.promptTokens;
		totalCompletionTokens += primary.completionTokens;
		totalNeurons += estimateNeurons(
			options.primaryModel,
			primary.promptTokens,
			primary.completionTokens,
		);

		const needsSecondPass =
			options.allowEscalation !== false &&
			options.fallbackModel &&
			options.fallbackModel !== options.primaryModel &&
			primary.extraction.category !== "not_job_related" &&
			primary.extraction.category !== "job_alert_digest" &&
			primary.extraction.confidence >= 0.4 &&
			primary.extraction.confidence < 0.78;

		if (!needsSecondPass) {
			return {
				extraction: primary.extraction,
				modelUsed: options.primaryModel,
				promptTokens: totalPromptTokens,
				completionTokens: totalCompletionTokens,
				estimatedNeurons: totalNeurons,
			};
		}

		try {
			const escalated = await runSingleInference(ai, options.fallbackModel, userPrompt, true);
			totalPromptTokens += escalated.promptTokens;
			totalCompletionTokens += escalated.completionTokens;
			totalNeurons += estimateNeurons(
				options.fallbackModel,
				escalated.promptTokens,
				escalated.completionTokens,
			);
			return {
				extraction: escalated.extraction,
				modelUsed: options.fallbackModel,
				promptTokens: totalPromptTokens,
				completionTokens: totalCompletionTokens,
				estimatedNeurons: Number(totalNeurons.toFixed(2)),
			};
		} catch (escalationErr) {
			logWarn("Fallback escalation failed, keeping primary extraction", {
				messageId: msg.id,
				error: escalationErr instanceof Error ? escalationErr.message : String(escalationErr),
			});
			return {
				extraction: primary.extraction,
				modelUsed: options.primaryModel,
				promptTokens: totalPromptTokens,
				completionTokens: totalCompletionTokens,
				estimatedNeurons: totalNeurons,
			};
		}
	} catch (primaryErr) {
		logWarn("Primary Workers AI extraction failed, trying fallback model", {
			messageId: msg.id,
			primaryModel: options.primaryModel,
			error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
		});
	}

	try {
		const fallback = await runSingleInference(ai, options.fallbackModel, userPrompt, true);
		const neurons = estimateNeurons(
			options.fallbackModel,
			fallback.promptTokens,
			fallback.completionTokens,
		);
		return {
			extraction: fallback.extraction,
			modelUsed: options.fallbackModel,
			promptTokens: fallback.promptTokens,
			completionTokens: fallback.completionTokens,
			estimatedNeurons: neurons,
		};
	} catch {
		const relaxed = await runSingleInference(ai, options.fallbackModel, userPrompt, false);
		const neurons = estimateNeurons(
			options.fallbackModel,
			relaxed.promptTokens,
			relaxed.completionTokens,
		);
		return {
			extraction: relaxed.extraction,
			modelUsed: options.fallbackModel,
			promptTokens: relaxed.promptTokens,
			completionTokens: relaxed.completionTokens,
			estimatedNeurons: neurons,
		};
	}
}
