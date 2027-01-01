import {
	AI_EMAIL_CATEGORIES,
	APPLICATION_STATUSES,
	AiExtractionSchema,
	type AiExtraction,
	type ParsedGmailMessage,
} from "../types.ts";
import { logWarn } from "../utils/logger.ts";
import {
	ensureAiRegistry,
	estimateWorkersAiNeurons,
	isQuotaOrRateLimitError,
	type AiProviderRegistry,
	type AiSchemaMode,
} from "./providers.ts";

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

const EXTRACTION_JSON_SCHEMA: Record<string, unknown> = {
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
};

export interface ExtractionResult {
	extraction: AiExtraction;
	modelUsed: string;
	promptTokens: number;
	completionTokens: number;
	estimatedNeurons: number;
}

export function estimateNeurons(
	model: string,
	promptTokens: number,
	completionTokens: number,
): number {
	return estimateWorkersAiNeurons(model, promptTokens, completionTokens);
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

async function runSingleInference(
	registry: AiProviderRegistry,
	modelSpec: string,
	userPrompt: string,
	schemaMode: AiSchemaMode,
): Promise<{
	extraction: AiExtraction;
	modelUsed: string;
	promptTokens: number;
	completionTokens: number;
	estimatedNeurons: number;
}> {
	const res = await registry.runChatJson(modelSpec, {
		systemPrompt: SYSTEM_PROMPT,
		userPrompt,
		schemaName: "email_job_extraction",
		jsonSchema: EXTRACTION_JSON_SCHEMA,
		maxTokens: 500,
		schemaMode,
	});

	const validated = AiExtractionSchema.safeParse(res.parsedJson);
	if (!validated.success) {
		throw new Error(`Schema validation failed: ${validated.error.issues[0]?.message ?? "invalid"}`);
	}

	return {
		extraction: validated.data,
		modelUsed: res.modelUsedLabel,
		promptTokens: res.promptTokens,
		completionTokens: res.completionTokens,
		estimatedNeurons: res.estimatedNeurons,
	};
}

export async function extractJobEmailWithAi(
	aiOrRegistry: Ai | AiProviderRegistry,
	msg: ParsedGmailMessage,
	options: {
		primaryModel: string;
		fallbackModel: string;
		allowEscalation?: boolean;
	},
): Promise<ExtractionResult> {
	const registry = ensureAiRegistry(aiOrRegistry);
	const userPrompt = buildUserPrompt(msg);
	let totalNeurons = 0;
	let totalPromptTokens = 0;
	let totalCompletionTokens = 0;

	const primaryProvider = registry.parseModelSpec(options.primaryModel).providerId;
	const fallbackProvider = options.fallbackModel
		? registry.parseModelSpec(options.fallbackModel).providerId
		: primaryProvider;

	try {
		const primary = await runSingleInference(
			registry,
			options.primaryModel,
			userPrompt,
			"json_schema",
		);
		totalPromptTokens += primary.promptTokens;
		totalCompletionTokens += primary.completionTokens;
		totalNeurons += primary.estimatedNeurons;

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
				modelUsed: primary.modelUsed,
				promptTokens: totalPromptTokens,
				completionTokens: totalCompletionTokens,
				estimatedNeurons: totalNeurons,
			};
		}

		try {
			const escalated = await runSingleInference(
				registry,
				options.fallbackModel,
				userPrompt,
				"json_schema",
			);
			totalPromptTokens += escalated.promptTokens;
			totalCompletionTokens += escalated.completionTokens;
			totalNeurons += escalated.estimatedNeurons;
			return {
				extraction: escalated.extraction,
				modelUsed: escalated.modelUsed,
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
				modelUsed: primary.modelUsed,
				promptTokens: totalPromptTokens,
				completionTokens: totalCompletionTokens,
				estimatedNeurons: totalNeurons,
			};
		}
	} catch (primaryErr) {
		if (isQuotaOrRateLimitError(primaryErr) && primaryProvider === fallbackProvider) {
			throw primaryErr;
		}
		logWarn("Primary AI extraction failed, trying fallback model", {
			messageId: msg.id,
			primaryModel: options.primaryModel,
			error: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
		});
	}

	const fallbackModel = options.fallbackModel || options.primaryModel;
	try {
		const fallback = await runSingleInference(registry, fallbackModel, userPrompt, "json_schema");
		return {
			extraction: fallback.extraction,
			modelUsed: fallback.modelUsed,
			promptTokens: fallback.promptTokens,
			completionTokens: fallback.completionTokens,
			estimatedNeurons: fallback.estimatedNeurons,
		};
	} catch (fallbackErr) {
		if (isQuotaOrRateLimitError(fallbackErr)) {
			throw fallbackErr;
		}
		try {
			const jsonObj = await runSingleInference(registry, fallbackModel, userPrompt, "json_object");
			return {
				extraction: jsonObj.extraction,
				modelUsed: jsonObj.modelUsed,
				promptTokens: jsonObj.promptTokens,
				completionTokens: jsonObj.completionTokens,
				estimatedNeurons: jsonObj.estimatedNeurons,
			};
		} catch (jsonObjErr) {
			if (isQuotaOrRateLimitError(jsonObjErr)) {
				throw jsonObjErr;
			}
			const promptOnly = await runSingleInference(
				registry,
				fallbackModel,
				userPrompt,
				"prompt_only",
			);
			return {
				extraction: promptOnly.extraction,
				modelUsed: promptOnly.modelUsed,
				promptTokens: promptOnly.promptTokens,
				completionTokens: promptOnly.completionTokens,
				estimatedNeurons: promptOnly.estimatedNeurons,
			};
		}
	}
}
