import type { ParsedGmailMessage } from "../types.ts";
import { extractEmailAddress } from "./parser.ts";

export interface PrefilterResult {
	processWithAi: boolean;
	reason: string;
	skipDisposition?: "prefilter_skipped" | "job_alert";
}

const KNOWN_ATS_DOMAINS = [
	"greenhouse.io",
	"lever.co",
	"myworkdayjobs.com",
	"workday.com",
	"ashbyhq.com",
	"smartrecruiters.com",
	"icims.com",
	"jobvite.com",
	"bamboohr.com",
	"taleo.net",
	"rippling.com",
	"gem.com",
	"wellfound.com",
	"hi.wellfound.com",
	"workablemail.com",
	"dover.com",
	"pinpointhq.com",
	"recruitee.com",
	"jazzhr.com",
	"breezy.hr",
	"hackerrank.com",
	"codility.com",
	"codesignal.com",
	"karat.com",
	"hirevue.com",
	"successfactors.com",
	"applytojob.com",
];

// Senders & domains that only send newsletters, social digests, or job-alert blasts.
const NON_APPLICATION_SENDERS = [
	"jobalerts-noreply@linkedin.com",
	"jobs-listings@linkedin.com",
	"updates-noreply@linkedin.com",
	"newsletters-noreply@linkedin.com",
	"notifications-noreply@linkedin.com",
	"groups-noreply@linkedin.com",
	"editors-noreply@linkedin.com",
	"alert@indeed.com",
	"noreply@glassdoor.com",
	"alerts@ziprecruiter.com",
	"naukrialerts@naukri.com",
	"alerts@naukri.com",
	"noreply@mailer.teacheron.com",
	"english-quora-digest@quora.com",
];

const NON_APPLICATION_DOMAINS = [
	"substack.com",
	"quora.com",
	"dev.to",
	"medium.com",
	"beehiiv.com",
	"codingninjas.com",
	"careercamp.codingninjas.com",
	"courses.codingninjas.com",
	"message.asce.org",
	"mailer.teacheron.com",
	"glassdoor.com",
	"coursera.org",
	"udemy.com",
	"edx.org",
	"scaler.com",
	"upgrad.com",
	"simplilearn.com",
];

const JOB_ALERT_PATTERNS = [
	/\b\d+\+?\s+(new\s+)?jobs?\b/i,
	/\bjobs?\s+(for\s+you|matching\s+your|near\s+you|you\s+may\s+like)\b/i,
	/\bnew\s+job\s+alerts?\b/i,
	/\bdaily\s+job\s+digest\b/i,
	/\bweekly\s+job\s+digest\b/i,
	/\brecommended\s+jobs?\b/i,
	/\btop\s+jobs?\s+this\s+week\b/i,
	/\bcheck\s+out\s+jobs?\s+applied\s+by\s+other\b/i,
	/\ba\s+new\s+job\s+matching\s+your\s+skills\s+has\s+been\s+posted\b/i,
	/\bhelpful\s+information\s+for\s+you\s+to\s+decide\s+if\s+you\s+should\s+apply\b/i,
];

const MARKETING_CLICKBAIT_PATTERNS = [
	/\b(\d+%\s*off|discount|coupon|promo\s*code|use\s+code|claim\s+your\s+(course\s+)?seat)\b/i,
	/\b(job\s+bootcamp|certification\s+program|continuing\s+education|enroll\s+now|webinar|masterclass)\b/i,
	/\b\$\d[\d,]*\s+in\s+prizes?\b/i,
	/\bupdate:\s*confirm\s+your\s+application\s+to\s+(explore|build|see|learn|unlock|discover|master)\b/i,
	/\bemployee\s+reviews\s+and\s+more\b/i,
	/\breacted\s+to\s+this\s+post\b/i,
];

const PLATFORM_ONBOARDING_PATTERNS = [
	/^welcome\s+to\s+/i,
	/\byour\s+guide\s+to\s+getting\s+started\b/i,
	/\bcomplete\s+your\s+profile\b/i,
];

// Strong phrases indicating the user actually submitted an application or received a status update.
const STRONG_APPLICATION_ACTION_PATTERNS = [
	/\bthank\s+you\s+for\s+applying\b/i,
	/\bthanks\s+for\s+applying\b/i,
	/\byour\s+application\s+(to|for|at|has\s+been|was)\b/i,
	/\bapplication\s+(to|for)\s+.+\s+(successfully\s+)?submitted\b/i,
	/\bapplication\s+(was\s+sent|received|submitted|confirmation)\b/i,
	/\bwe\s+(have\s+)?received\s+your\s+application\b/i,
	/\bschedule\s+(a|an|your)\s+(phone\s+screen|interview|call)\b/i,
	/\binvite\s+you\s+to\s+(an?\s+)?(interview|assessment|coding\s+challenge)\b/i,
	/\bmoving\s+forward\s+with\s+your\s+application\b/i,
	/\bnot\s+moving\s+forward\b/i,
	/\bother\s+candidates\b/i,
	/\bcoding\s+(challenge|assessment|test)\b/i,
	/\btake[- ]home\s+(assignment|assessment|test)\b/i,
	/\boffer\s+letter\b/i,
];

const SENT_APPLICATION_SIGNALS = [
	/\bapply(ing)?\b/i,
	/\bapplication\b/i,
	/\bresume\b/i,
	/\bcurriculum\s+vitae\b/i,
	/\bcover\s+letter\b/i,
	/\bposition\b/i,
	/\brole\b/i,
	/\bjob\b/i,
	/\bhiring\b/i,
	/\binterview\b/i,
	/\bcandidat(e|cy)\b/i,
	/\bopportunit(y|ies)\b/i,
	/\bportfolio\b/i,
	/\bgithub\.com\b/i,
	/\blinkedin\.com\/in\b/i,
];

const NOISE_SUBJECT_PATTERNS = [
	/\b(verification|security|one[- ]time|2fa|otp)\s+code\b/i,
	/\bpassword\s+reset\b/i,
	/\byour\s+(order|package|shipment|delivery|uber|doordash|receipt|invoice|statement)\b/i,
	/\bpayment\s+(received|confirmation|declined|failed)\b/i,
	/\bnewsletter\b/i,
];

const INBOX_JOB_KEYWORDS = [
	/\bapplication\b/i,
	/\bapplying\b/i,
	/\bapplied\b/i,
	/\bcandidate\b/i,
	/\bcandidacy\b/i,
	/\binterview\b/i,
	/\bassessment\b/i,
	/\bcoding\s+(challenge|test)\b/i,
	/\btake[- ]home\b/i,
	/\brecruiter\b/i,
	/\brecruiting\b/i,
	/\btalent\s+acquisition\b/i,
	/\bhiring\b/i,
	/\bcareers?\b/i,
	/\bposition\b/i,
	/\boffer\b/i,
	/\bbackground\s+check\b/i,
];

function matchesAny(text: string, patterns: RegExp[]): boolean {
	return patterns.some((pattern) => pattern.test(text));
}

function domainMatches(domain: string, list: string[]): boolean {
	return list.some((entry) => domain === entry || domain.endsWith(`.${entry}`));
}

export interface PrefilterOptions {
	ignoredSenders?: string | null;
}

export function parseIgnoredSenderRules(raw: string | null | undefined): {
	emails: Set<string>;
	domains: string[];
} {
	const emails = new Set<string>();
	const domains: string[] = [];
	if (!raw) {
		return { emails, domains };
	}
	for (const token of raw.split(/[\n,;]+/)) {
		const cleaned = token.trim().toLowerCase();
		if (!cleaned) continue;
		if (cleaned.includes("@") && !cleaned.startsWith("@")) {
			emails.add(cleaned);
		} else {
			const domain = cleaned.replace(/^@+/, "").replace(/^\.+/, "");
			if (domain.includes(".")) {
				domains.push(domain);
			}
		}
	}
	return { emails, domains };
}

export function prefilterGmailMessage(
	msg: ParsedGmailMessage,
	options?: PrefilterOptions,
): PrefilterResult {
	const bodyPreview = msg.bodyText.slice(0, 2200);
	const combinedText = `${msg.subject}\n${bodyPreview}\n${msg.attachmentNames.join(" ")}`;
	const fromEmail = extractEmailAddress(msg.from);
	const fromDomain = fromEmail.split("@")[1] ?? "";

	if (options?.ignoredSenders) {
		const customRules = parseIgnoredSenderRules(options.ignoredSenders);
		const targetEmail = msg.direction === "sent" ? extractEmailAddress(msg.to) : fromEmail;
		const targetDomain = targetEmail.split("@")[1] ?? "";
		if (
			(targetEmail && customRules.emails.has(targetEmail)) ||
			(targetDomain && domainMatches(targetDomain, customRules.domains))
		) {
			return {
				processWithAi: false,
				skipDisposition: "prefilter_skipped",
				reason: "Matched custom ignored sender or domain rule",
			};
		}
	}

	if (msg.direction === "sent") {
		if (matchesAny(combinedText, SENT_APPLICATION_SIGNALS)) {
			return { processWithAi: true, reason: "Sent email contains job application signals" };
		}
		return {
			processWithAi: false,
			skipDisposition: "prefilter_skipped",
			reason: "Sent email lacks job application or resume signals",
		};
	}

	// 1. Hard-block known non-application digest, newsletter, and marketing domains/senders.
	const isBlockedSender =
		NON_APPLICATION_SENDERS.includes(fromEmail) ||
		/^(job-?alerts?|alerts?|newsletter|newsletters|digest|updates-noreply)@/i.test(fromEmail);
	if (isBlockedSender || domainMatches(fromDomain, NON_APPLICATION_DOMAINS)) {
		const isAlert =
			fromDomain.includes("naukri") ||
			fromDomain.includes("teacheron") ||
			fromDomain.includes("glassdoor") ||
			fromEmail.includes("jobalerts") ||
			fromEmail.includes("jobs-listings");
		return {
			processWithAi: false,
			skipDisposition: isAlert ? "job_alert" : "prefilter_skipped",
			reason: "Known newsletter, digest, or promotional sender",
		};
	}

	const isKnownAts = domainMatches(fromDomain, KNOWN_ATS_DOMAINS);
	const hasStrongAction = matchesAny(combinedText, STRONG_APPLICATION_ACTION_PATTERNS);

	// 2. Drop job-alert digests and marketing/bootcamp/challenge clickbait unless confirmed pure ATS receipt.
	if (matchesAny(combinedText, JOB_ALERT_PATTERNS) && !hasStrongAction) {
		return {
			processWithAi: false,
			skipDisposition: "job_alert",
			reason: "Job alert digest pattern matched",
		};
	}

	if (matchesAny(combinedText, MARKETING_CLICKBAIT_PATTERNS)) {
		return {
			processWithAi: false,
			skipDisposition: "prefilter_skipped",
			reason: "Promotional course, contest, or clickbait pattern matched",
		};
	}

	// 3. Known ATS domains (skip platform onboarding welcome or OTP/sign-in codes without submission proof).
	if (isKnownAts) {
		if (
			(matchesAny(msg.subject, PLATFORM_ONBOARDING_PATTERNS) ||
				matchesAny(msg.subject, NOISE_SUBJECT_PATTERNS)) &&
			!hasStrongAction
		) {
			return {
				processWithAi: false,
				skipDisposition: "prefilter_skipped",
				reason: "Platform welcome or verification code email without application confirmation",
			};
		}
		return { processWithAi: true, reason: "Known ATS or assessment platform sender" };
	}

	// 4. Bulk / promotional / social emails require explicit strong application/interview phrases.
	const isPromoOrSocial =
		msg.labelIds.includes("CATEGORY_PROMOTIONS") || msg.labelIds.includes("CATEGORY_SOCIAL");

	if (isPromoOrSocial && !hasStrongAction) {
		return {
			processWithAi: false,
			skipDisposition: "prefilter_skipped",
			reason: "Promotional or social category without strong application signals",
		};
	}

	if (matchesAny(msg.subject, NOISE_SUBJECT_PATTERNS) && !hasStrongAction) {
		return {
			processWithAi: false,
			skipDisposition: "prefilter_skipped",
			reason: "Transactional or security email without job signals",
		};
	}

	if (msg.listUnsubscribe && !hasStrongAction) {
		return {
			processWithAi: false,
			skipDisposition: "prefilter_skipped",
			reason: "Bulk mailing-list email without explicit application confirmation",
		};
	}

	if (!matchesAny(combinedText, INBOX_JOB_KEYWORDS)) {
		return {
			processWithAi: false,
			skipDisposition: "prefilter_skipped",
			reason: "No job application or hiring keywords detected",
		};
	}

	return { processWithAi: true, reason: "Passed deterministic job-signal pre-filter" };
}
