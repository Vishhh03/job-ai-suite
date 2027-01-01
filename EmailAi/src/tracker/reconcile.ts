import {
	findApplicationByCompanyAndRole,
	findApplicationByThread,
	findApplicationsByCompany,
	getNeedsReviewById,
	insertApplication,
	insertNeedsReview,
	resolveNeedsReview,
	updateApplication,
} from "../db/repository.ts";
import {
	STATUS_STAGE_RANK,
	type AiEmailCategory,
	type AiExtraction,
	type ApplicationRow,
	type ApplicationStatus,
	type EmailDisposition,
	type ParsedGmailMessage,
} from "../types.ts";

const CONFIDENCE_THRESHOLD = 0.7;

const GENERIC_ROLES = new Set([
	"unknown",
	"general",
	"general application",
	"your application",
	"application",
	"role",
	"position",
	"n/a",
	"n a",
	"na",
	"not specified",
	"not mentioned",
	"unspecified",
	"none",
	"null",
	"tbd",
]);

const GENERIC_COMPANIES = new Set([
	"unknown",
	"n/a",
	"n a",
	"na",
	"not specified",
	"not mentioned",
	"unspecified",
	"none",
	"null",
	"tbd",
	"various",
	"multiple",
]);

export function normalizeCompany(name: string): string {
	let cleaned = name
		.toLowerCase()
		.replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const suffixPattern = /\s+\b(incorporated|inc|llc|ltd|limited|corp|corporation|plc|gmbh|co)\b$/i;
	while (suffixPattern.test(cleaned)) {
		cleaned = cleaned.replace(suffixPattern, "").trim();
	}
	return cleaned;
}

export function normalizeRole(role: string): string {
	return role
		.toLowerCase()
		.replace(/\bsr\.?\b/g, "senior")
		.replace(/\bjr\.?\b/g, "junior")
		.replace(/\bswe\b/g, "software engineer")
		.replace(/\beng\b/g, "engineer")
		.replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function categoryToDefaultStatus(category: AiEmailCategory): ApplicationStatus | null {
	switch (category) {
		case "application_confirmation":
		case "direct_application_sent":
			return "Applied";
		case "assessment":
			return "Assessment";
		case "interview":
			return "Interviewing";
		case "offer":
			return "Offer";
		case "rejection":
			return "Rejected";
		case "withdrawn":
			return "Withdrawn";
		default:
			return null;
	}
}

function toYmd(isoDate: string): string {
	return isoDate.slice(0, 10);
}

function generateShortId(prefix: string): string {
	return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

function shouldAdvanceStatus(
	currentStatus: ApplicationStatus,
	incomingStatus: ApplicationStatus,
	currentLastEmailAt: string,
	incomingEmailAt: string,
): boolean {
	if (currentStatus === incomingStatus) {
		return false;
	}

	const currentRank = STATUS_STAGE_RANK[currentStatus];
	const incomingRank = STATUS_STAGE_RANK[incomingStatus];

	// Terminal outcomes (Rejected / Withdrawn) apply if the email is at least as recent,
	// unless an Offer was already explicitly logged later.
	if (incomingStatus === "Rejected" || incomingStatus === "Withdrawn") {
		if (currentStatus === "Offer" && incomingEmailAt < currentLastEmailAt) {
			return false;
		}
		return incomingEmailAt >= currentLastEmailAt || currentRank < 4;
	}

	// Don't move out of a terminal status backwards from an older email.
	if (
		(currentStatus === "Rejected" || currentStatus === "Withdrawn") &&
		incomingEmailAt < currentLastEmailAt
	) {
		return false;
	}

	// Never downgrade (e.g. delayed ATS confirmation after interview invite).
	return incomingRank > currentRank;
}

function rolesLooselyMatch(normRoleA: string, normRoleB: string): boolean {
	if (!normRoleA || !normRoleB) {
		return false;
	}
	if (normRoleA === normRoleB) {
		return true;
	}
	if (normRoleA.includes(normRoleB) || normRoleB.includes(normRoleA)) {
		return true;
	}
	const tokensA = new Set(normRoleA.split(" ").filter((t) => t.length > 2));
	const tokensB = new Set(normRoleB.split(" ").filter((t) => t.length > 2));
	if (tokensA.size === 0 || tokensB.size === 0) {
		return false;
	}
	let overlap = 0;
	for (const token of tokensA) {
		if (tokensB.has(token)) overlap++;
	}
	return overlap / Math.max(tokensA.size, tokensB.size) >= 0.75;
}

function isGenericOrMissingCompany(company: string | null): boolean {
	if (!company) return true;
	const rawLower = company.trim().toLowerCase();
	const norm = normalizeCompany(company);
	return !norm || GENERIC_COMPANIES.has(rawLower) || GENERIC_COMPANIES.has(norm);
}

function isGenericOrMissingRole(role: string | null): boolean {
	if (!role) return true;
	const rawLower = role.trim().toLowerCase();
	const norm = normalizeRole(role);
	return !norm || GENERIC_ROLES.has(rawLower) || GENERIC_ROLES.has(norm);
}

export interface ReconcileOutcome {
	disposition: EmailDisposition;
	applicationId: string | null;
	reviewId: string | null;
}

async function createNeedsReview(
	db: D1Database,
	msg: ParsedGmailMessage,
	extraction: AiExtraction,
	reason: string,
	suggestedStatus: ApplicationStatus | null,
): Promise<ReconcileOutcome> {
	const reviewId = generateShortId("rev");
	await insertNeedsReview(db, {
		id: reviewId,
		gmail_message_id: msg.id,
		gmail_thread_id: msg.threadId,
		direction: msg.direction,
		email_date: msg.emailDateIso,
		sender: msg.from,
		subject: msg.subject,
		reason,
		suggested_company: extraction.company,
		suggested_role: extraction.role,
		suggested_status: suggestedStatus,
		ai_summary: extraction.summary || msg.snippet,
		confidence: extraction.confidence,
		gmail_link: msg.gmailLink,
	});
	return {
		disposition: "needs_review",
		applicationId: null,
		reviewId,
	};
}

export interface ReconcileOptions {
	confidenceThreshold?: number;
}

export async function applyExtractionToTracker(
	db: D1Database,
	msg: ParsedGmailMessage,
	extraction: AiExtraction,
	options?: ReconcileOptions,
): Promise<ReconcileOutcome> {
	if (extraction.category === "not_job_related") {
		return { disposition: "not_job", applicationId: null, reviewId: null };
	}
	if (extraction.category === "job_alert_digest") {
		return { disposition: "job_alert", applicationId: null, reviewId: null };
	}
	if (extraction.category === "cold_recruiter_outreach") {
		return { disposition: "cold_outreach", applicationId: null, reviewId: null };
	}

	const targetStatus = extraction.status ?? categoryToDefaultStatus(extraction.category);
	if (!targetStatus) {
		return { disposition: "not_job", applicationId: null, reviewId: null };
	}

	const rawThreshold = options?.confidenceThreshold ?? CONFIDENCE_THRESHOLD;
	const threshold = Number.isFinite(rawThreshold)
		? Math.max(0.5, Math.min(0.98, rawThreshold))
		: CONFIDENCE_THRESHOLD;

	if (extraction.confidence < threshold) {
		return createNeedsReview(
			db,
			msg,
			extraction,
			extraction.uncertainty_reason ||
				`Low AI confidence (${Math.round(extraction.confidence * 100)}% < ${Math.round(threshold * 100)}%)`,
			targetStatus,
		);
	}

	if (isGenericOrMissingCompany(extraction.company)) {
		return createNeedsReview(
			db,
			msg,
			extraction,
			extraction.uncertainty_reason || "Missing or placeholder company name",
			targetStatus,
		);
	}

	const company = extraction.company!.trim();
	const normCompany = normalizeCompany(company);
	const hasSpecificRole = !isGenericOrMissingRole(extraction.role);
	const role = hasSpecificRole ? extraction.role!.trim() : "";
	const normRole = hasSpecificRole ? normalizeRole(role) : "";

	// 1. Match by Gmail thread first (strongest signal).
	let matched: ApplicationRow | null = await findApplicationByThread(db, msg.threadId);

	// 2. Match by normalized company + role (or loose role match within the same company).
	if (!matched && hasSpecificRole) {
		matched = await findApplicationByCompanyAndRole(db, normCompany, normRole);
		if (!matched) {
			const sameCompanyApps = await findApplicationsByCompany(db, normCompany);
			matched =
				sameCompanyApps.find((candidate) =>
					rolesLooselyMatch(candidate.normalized_role, normRole),
				) ?? null;
		}
	}

	// 3. Follow-up updates with missing/generic role: only match unambiguously if 1 active role exists.
	if (!matched && !hasSpecificRole) {
		const isFollowUp =
			extraction.category !== "application_confirmation" &&
			extraction.category !== "direct_application_sent";

		if (!isFollowUp) {
			return createNeedsReview(
				db,
				msg,
				extraction,
				extraction.uncertainty_reason || "Application email missing specific job title",
				targetStatus,
			);
		}

		const sameCompanyApps = await findApplicationsByCompany(db, normCompany);
		const activeApps = sameCompanyApps.filter(
			(a) => a.status !== "Rejected" && a.status !== "Withdrawn",
		);
		if (activeApps.length === 1) {
			matched = activeApps[0];
		} else if (activeApps.length === 0 && sameCompanyApps.length === 1) {
			matched = sameCompanyApps[0];
		} else {
			const reason =
				activeApps.length > 1
					? `Multiple active applications at ${company}; unclear which role this update applies to`
					: `Update from ${company} without a matching prior application or role title`;
			return createNeedsReview(db, msg, extraction, reason, targetStatus);
		}
	}

	const emailYmd = toYmd(msg.emailDateIso);

	if (!matched) {
		const appId = generateShortId("app");
		await insertApplication(db, {
			id: appId,
			company,
			normalized_company: normCompany,
			role,
			normalized_role: normRole,
			status: targetStatus,
			applied_date: emailYmd,
			last_updated: emailYmd,
			last_email_at: msg.emailDateIso,
			source_ats: extraction.source_ats ?? (msg.direction === "sent" ? "Direct Email" : null),
			location: extraction.location,
			contact: extraction.contact,
			ai_summary: extraction.summary || msg.subject,
			gmail_thread_id: msg.threadId,
			gmail_link: msg.gmailLink,
			confidence: extraction.confidence,
		});
		return { disposition: "applied_logged", applicationId: appId, reviewId: null };
	}

	const isNewerEmail = msg.emailDateIso >= matched.last_email_at;
	const nextStatus = shouldAdvanceStatus(
		matched.status,
		targetStatus,
		matched.last_email_at,
		msg.emailDateIso,
	)
		? targetStatus
		: matched.status;

	const earliestApplied = emailYmd < matched.applied_date ? emailYmd : matched.applied_date;

	await updateApplication(db, matched.id, {
		status: nextStatus,
		applied_date: earliestApplied,
		last_updated: isNewerEmail ? emailYmd : matched.last_updated,
		last_email_at: isNewerEmail ? msg.emailDateIso : matched.last_email_at,
		source_ats: matched.source_ats ?? extraction.source_ats,
		location: matched.location ?? extraction.location,
		contact: extraction.contact ?? matched.contact,
		ai_summary: isNewerEmail && extraction.summary ? extraction.summary : matched.ai_summary,
		gmail_thread_id: matched.gmail_thread_id ?? msg.threadId,
		gmail_link: isNewerEmail ? msg.gmailLink : matched.gmail_link,
		confidence: Math.max(matched.confidence, extraction.confidence),
	});

	return { disposition: "applied_logged", applicationId: matched.id, reviewId: null };
}

export async function approveNeedsReviewItem(
	db: D1Database,
	reviewId: string,
	input: {
		company: string;
		role: string;
		status: ApplicationStatus;
		summary?: string;
	},
): Promise<{ applicationId: string } | null> {
	const item = await getNeedsReviewById(db, reviewId);
	if (!item || item.resolution !== "pending") {
		return null;
	}

	const company = input.company.trim();
	const role = input.role.trim();
	const normCompany = normalizeCompany(company);
	const normRole = normalizeRole(role);
	const emailYmd = toYmd(item.email_date);

	let existing = await findApplicationByThread(db, item.gmail_thread_id);
	if (!existing) {
		existing = await findApplicationByCompanyAndRole(db, normCompany, normRole);
	}

	let applicationId: string;
	if (existing) {
		applicationId = existing.id;
		const isNewer = item.email_date >= existing.last_email_at;
		await updateApplication(db, existing.id, {
			status: input.status,
			applied_date: emailYmd < existing.applied_date ? emailYmd : existing.applied_date,
			last_updated: isNewer ? emailYmd : existing.last_updated,
			last_email_at: isNewer ? item.email_date : existing.last_email_at,
			ai_summary: input.summary?.trim() || existing.ai_summary,
			gmail_link: isNewer ? item.gmail_link : existing.gmail_link,
			confidence: 1.0,
		});
	} else {
		applicationId = generateShortId("app");
		await insertApplication(db, {
			id: applicationId,
			company,
			normalized_company: normCompany,
			role,
			normalized_role: normRole,
			status: input.status,
			applied_date: emailYmd,
			last_updated: emailYmd,
			last_email_at: item.email_date,
			source_ats: item.direction === "sent" ? "Direct Email" : null,
			location: null,
			contact: item.sender,
			ai_summary: input.summary?.trim() || item.ai_summary || item.subject,
			gmail_thread_id: item.gmail_thread_id,
			gmail_link: item.gmail_link,
			confidence: 1.0,
		});
	}

	await resolveNeedsReview(db, reviewId, "approved", applicationId);
	return { applicationId };
}

export async function createOrUpdateManualApplication(
	db: D1Database,
	input: {
		company: string;
		role: string;
		status: ApplicationStatus;
		appliedDate?: string | null;
		sourceAts?: string | null;
		location?: string | null;
		contact?: string | null;
		summary?: string | null;
		userNotes?: string | null;
	},
): Promise<{ applicationId: string; updatedExisting: boolean }> {
	const company = input.company.trim();
	const role = input.role.trim();
	const normCompany = normalizeCompany(company);
	const normRole = normalizeRole(role);
	const nowIso = new Date().toISOString();
	const todayYmd = nowIso.slice(0, 10);
	const appliedYmd =
		input.appliedDate && /^\d{4}-\d{2}-\d{2}$/.test(input.appliedDate.trim())
			? input.appliedDate.trim()
			: todayYmd;

	const existing = await findApplicationByCompanyAndRole(db, normCompany, normRole);
	if (existing) {
		await updateApplication(db, existing.id, {
			company,
			normalized_company: normCompany,
			role,
			normalized_role: normRole,
			status: input.status,
			applied_date: appliedYmd < existing.applied_date ? appliedYmd : existing.applied_date,
			last_updated: todayYmd,
			last_email_at: nowIso,
			source_ats: input.sourceAts?.trim() || existing.source_ats,
			location: input.location?.trim() || existing.location,
			contact: input.contact?.trim() || existing.contact,
			ai_summary: input.summary?.trim() || existing.ai_summary,
			user_notes:
				input.userNotes !== undefined ? input.userNotes?.trim() || null : existing.user_notes,
			confidence: 1.0,
		});
		return { applicationId: existing.id, updatedExisting: true };
	}

	const appId = generateShortId("app");
	await insertApplication(db, {
		id: appId,
		company,
		normalized_company: normCompany,
		role,
		normalized_role: normRole,
		status: input.status,
		applied_date: appliedYmd,
		last_updated: todayYmd,
		last_email_at: nowIso,
		source_ats: input.sourceAts?.trim() || "Manual Entry",
		location: input.location?.trim() || null,
		contact: input.contact?.trim() || null,
		ai_summary: input.summary?.trim() || null,
		user_notes: input.userNotes?.trim() || null,
		gmail_thread_id: null,
		gmail_link: null,
		confidence: 1.0,
	});
	return { applicationId: appId, updatedExisting: false };
}
