import type { RawScrapedJob } from "../types.ts";

export type PrefilterResult =
	| {
			pass: false;
			disposition: "prefilter_role_rejected" | "prefilter_exp_rejected";
			reason: string;
			expMinYears: number | null;
			expMaxYears: number | null;
	  }
	| {
			pass: true;
			compressedText: string;
			regexExpHint: string | null;
	  };

const NON_TARGET_TITLE_RE =
	/\b(account executive|account manager|territory|sales|bdr|sdr|business development|recruiter|recruiting|talent acquisition|people operations|human resources|\bhr\b|marketing|brand|seo|copywriter|content writer|technical writer|finance|accounting|accountant|legal|counsel|paralegal|payroll|customer success|customer support|technical support|support engineer|escalation engineer|customer engineer|customer reliability|solutions engineer|sales engineer|field engineer|partner engineer|forward deployed|helpdesk|help desk|product manager|program manager|project manager|scrum master|graphic designer|ui\/ux|ux designer|product designer|supply chain|procurement|logistics|operations analyst|executive assistant|office manager)\b/i;

const SENIOR_TITLE_RE =
	/\b(director|vice president|\bvp\b|chief\b|\bcto\b|\bcio\b|head of|principal|distinguished|fellow|architect|staff\b|team lead|tech lead|technical lead|engineering manager|senior manager|\bmanager\b|\bsenior\b|\bsr\.?\b|\biii\b|\biv\b|\bv\b|level\s*[3-9]\b|\bl[5-9]\b)\b/i;

const EXECUTIVE_TITLE_RE =
	/\b(director|vice president|\bvp\b|chief\b|\bcto\b|\bcio\b|head of|principal|distinguished|fellow|engineering manager|senior manager|\bmanager\b)\b/i;

export interface CandidateProfileOptions {
	maxExpYears?: number;
	strictIndiaEligibility?: boolean;
}

const JUNIOR_OVERRIDE_RE =
	/\b(junior|\bjr\.?\b|entry[\s-]level|associate|new grad|graduate|fresher|intern)\b/i;

const TARGET_ROLE_RE =
	/\b(software|engineer|developer|devops|devsecops|sre|site reliability|cloud|platform|infrastructure|infra|backend|back-end|frontend|front-end|fullstack|full-stack|full stack|firmware|embedded|systems|linux|automation|sdet|\bqa\b|quality assurance|security|network|release|build|kubernetes|golang|python|typescript|node\.?js|java|c\+\+|rust|programmer|member of technical staff)\b/i;

const BOILERPLATE_STOP_RE =
	/(?:equal opportunity employer|we are an equal opportunity|eeo guidelines|company statement|about netgear|at netgear, we are on a mission|all qualified applicants will receive|reasonable accommodation|benefits & perks|our benefits include)/i;

const SECTION_SIGNAL_RE =
	/(?:year|yrs?\b|experience|qualif|require|minimum|must have|basic|preferred|skills|education|bachelor|master|degree|responsibilit|tech stack|technologies|proficien|knowledge of)/i;

const COMPANY_HISTORY_NOISE_RE =
	/\b(?:founded|established|in business|for over \d+ years|history of|\d+\+?\s*years\s+(?:in|of)\s+(?:business|innovation|heritage|leadership))\b/i;

const INDIA_ELIGIBLE_LOCATION_RE =
	/\b(india|bengaluru|bangalore|chennai|hyderabad|pune|mumbai|noida|gurgaon|gurugram|delhi|kolkata|ahmedabad|kochi|worldwide|anywhere|work from anywhere|all locations|global remote)\b/i;

const APAC_OR_ASIA_ELIGIBLE_RE = /\b(?:apac|asia(?:\s+only)?)\b/i;

const APAC_EXCLUDES_INDIA_RE = /\b(?:east asia|singapore|japan|australia|korea|taiwan)\s+only\b/i;

const REMOTE_SIGNAL_RE = /\b(?:remote|home[- ]based|work from home|wfh|telecommute)\b/i;

const NON_US_COUNTRY_RE =
	/\b(canada|uk|united kingdom|england|scotland|ireland|germany|france|poland|spain|portugal|netherlands|sweden|switzerland|europe|emea|apac|asia|singapore|australia|new zealand|japan|latam|mexico|brazil)\b/i;

const NON_INDIA_REMOTE_QUALIFIER_RE =
	/\b(?:united states|u\.s\.a?\.?|usa|canada|uk|united kingdom|england|scotland|ireland|europe|european union|emea|americas|amer|north america|latam|latin america|south america|germany|france|poland|spain|portugal|netherlands|sweden|switzerland|norway|denmark|finland|italy|austria|belgium|czech|romania|ukraine|israel|egypt|south africa|nigeria|kenya|australia|new zealand|singapore|japan|korea|taiwan|hong kong|philippines|vietnam|indonesia|malaysia|thailand|mexico|brazil|argentina|chile|colombia|peru|belize|bolivia|dominican republic|ecuador|honduras|jamaica|nicaragua|panama|paraguay|uruguay|nyc|san francisco|austin|seattle|london|berlin|paris|toronto|est|pst|cet|cest|gmt)\b|(?:^|[\s,(/-])(?:us|eu)(?:$|[\s,)/-])/i;

const US_COUNTRY_OR_CODE_RE =
	/\b(?:united states|u\.s\.a?\.?|usa)\b|(?:^|[\s,(/-])us(?:$|[\s,)/-])/i;

// Deliberately excludes IN to avoid colliding with India's ISO code.
const US_STATE_CODE_RE =
	/,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;

const US_CITY_ONLY_RE =
	/^(?:new york(?: city)?|san francisco|seattle|austin|boston|chicago|los angeles|san jose|sunnyvale|santa clara|mountain view|palo alto|menlo park|redwood city|denver|atlanta|raleigh|dallas|houston|washington,?\s*d\.?c\.?|portland|miami|philadelphia|phoenix|salt lake city|detroit|minneapolis|san diego|pittsburgh|boulder|ann arbor)$/i;

const US_ONLY_PROSE_RE =
	/\b(?:(?:role|position|opportunity|candidate|applicant)s?\s+(?:must|is|are|requires?)\s+(?:be\s+)?(?:located|based|residing|authorized\s+to\s+work)\s+in\s+(?:the\s+)?(?:u\.s\.|us|united states)|(?:us|u\.s\.|united states)[- ]only(?:\s+remote)?|remote\s*(?:\(|-|–|,)?\s*(?:us|usa|u\.s\.|united states)(?:\s*only)?\s*\)?|must\s+(?:reside|be\s+located|be\s+based)\s+in\s+(?:the\s+)?(?:us|usa|u\.s\.|united states)|u\.s\.?\s*(?:citizenship|citizen|person|work authorization)\s+required)\b/i;

const NON_INDIA_REMOTE_PROSE_RE =
	/\b(?:(?:role|position|opportunity|candidate|applicant)s?\s+(?:must|need to|is|are|requires?)\s+(?:be\s+)?(?:located|based|residing|reside|authorized\s+to\s+work|eligible\s+to\s+work)\s+in\s+(?:the\s+)?(?:canada|uk|united kingdom|europe|european union|eu|emea|australia|germany|france|poland|israel|north america|latam|latin america|singapore|japan)|(?:canada|uk|united kingdom|europe|eu|emea|north america|americas|latam|latin america|australia|east asia)[- ]only\b|remote\s+(?:within|across|in)\s+(?:the\s+)?(?:u\.s\.|us|united states|canada|uk|united kingdom|europe|eu|emea|americas|north america)|(?:us|u\.s\.|pst|est|cst|cet|emea|amer)\s*(?:time\s*zones?|hours)\s*only)\b/i;

const VAGUE_HEADER_LOCATION_RE =
	/^(?:remote|hybrid|onsite|on-site|in-office|flexible|n\/a|location flexible)$/i;

const US_JD_LOCATION_LINE_RE =
	/(?:location|based|in-office|office)\s*(?:in|:|-)\s*(?:our\s+)?(?:united states|usa|u\.s\.|austin|san francisco|new york|seattle|boston|chicago|los angeles|denver|atlanta|san jose|raleigh|dallas)\b/i;

function segmentIsUsOnly(segment: string): boolean {
	const cleaned = segment.trim();
	if (!cleaned || INDIA_ELIGIBLE_LOCATION_RE.test(cleaned) || NON_US_COUNTRY_RE.test(cleaned)) {
		return false;
	}
	if (US_COUNTRY_OR_CODE_RE.test(cleaned) || US_STATE_CODE_RE.test(cleaned)) {
		return true;
	}
	const tokens = cleaned
		.split(/[,/|·()-]+/)
		.map((t) => t.trim())
		.filter((t) => t && !/^(?:remote|hybrid|onsite|on-site|in-office|only)$/i.test(t));
	return (
		tokens.length > 0 &&
		tokens.every((t) => US_COUNTRY_OR_CODE_RE.test(t) || US_CITY_ONLY_RE.test(t))
	);
}

function segmentIsRestrictedRemote(segment: string): boolean {
	const cleaned = segment.trim();
	if (!cleaned || !REMOTE_SIGNAL_RE.test(cleaned)) {
		return false;
	}
	if (INDIA_ELIGIBLE_LOCATION_RE.test(cleaned)) {
		return false;
	}
	if (APAC_OR_ASIA_ELIGIBLE_RE.test(cleaned) && !APAC_EXCLUDES_INDIA_RE.test(cleaned)) {
		return false;
	}
	return (
		NON_INDIA_REMOTE_QUALIFIER_RE.test(cleaned) ||
		US_STATE_CODE_RE.test(cleaned) ||
		US_CITY_ONLY_RE.test(cleaned)
	);
}

export function isUsOnlyLocation(
	locationText?: string | null,
	descriptionText?: string | null,
): boolean {
	const loc = (locationText ?? "").trim();
	const locIsIndiaOrGlobal = INDIA_ELIGIBLE_LOCATION_RE.test(loc);

	if (loc && !locIsIndiaOrGlobal) {
		const segments = loc
			.split(/[;|]+/)
			.map((s) => s.trim())
			.filter(Boolean);
		if (segments.length > 0 && segments.every(segmentIsUsOnly)) {
			return true;
		}
	}

	const descHead = (descriptionText ?? "").slice(0, 2500);
	if (!descHead || locIsIndiaOrGlobal) {
		return false;
	}
	if (US_ONLY_PROSE_RE.test(descHead)) {
		return true;
	}
	if (
		(!loc || VAGUE_HEADER_LOCATION_RE.test(loc)) &&
		US_JD_LOCATION_LINE_RE.test(descHead) &&
		!INDIA_ELIGIBLE_LOCATION_RE.test(descHead) &&
		!NON_US_COUNTRY_RE.test(descHead)
	) {
		return true;
	}
	return false;
}

/**
 * Returns true if the job is US-only OR is a Remote role restricted to a
 * non-India country/region (e.g., Remote (Canada), Home based - EMEA, Remote - UK, LATAM only).
 */
export function isIneligibleLocationForIndia(
	locationText?: string | null,
	descriptionText?: string | null,
): boolean {
	if (isUsOnlyLocation(locationText, descriptionText)) {
		return true;
	}

	const loc = (locationText ?? "").trim();
	const locHasExplicitIndiaOrWorldwide = INDIA_ELIGIBLE_LOCATION_RE.test(loc);

	if (loc) {
		const segments = loc
			.split(/[;|]+/)
			.map((s) => s.trim())
			.filter(Boolean);
		if (
			segments.length > 0 &&
			segments.every((s) => segmentIsUsOnly(s) || segmentIsRestrictedRemote(s))
		) {
			return true;
		}
	}

	const descHead = (descriptionText ?? "").slice(0, 2500);
	if (descHead && !locHasExplicitIndiaOrWorldwide && NON_INDIA_REMOTE_PROSE_RE.test(descHead)) {
		return true;
	}

	return false;
}

/**
 * Stage 1A: Lightweight title/location gate run BEFORE fetching external detail pages
 * (e.g., Greenhouse individual job endpoints) so non-matching roles cost 0 subrequests.
 */
export function prefilterByTitleOnly(
	job: Pick<RawScrapedJob, "title" | "department" | "descriptionText"> & { location?: string },
	options?: CandidateProfileOptions,
): {
	pass: boolean;
	disposition?: "prefilter_role_rejected" | "prefilter_exp_rejected";
	reason?: string;
} {
	const title = job.title.trim();
	if (!title) {
		return { pass: false, disposition: "prefilter_role_rejected", reason: "Empty job title" };
	}

	const strictIndia = options?.strictIndiaEligibility !== false;
	const maxExpYears = options?.maxExpYears ?? 3;

	if (strictIndia && isIneligibleLocationForIndia(job.location, job.descriptionText)) {
		return {
			pass: false,
			disposition: "prefilter_role_rejected",
			reason: `Location or restricted remote excludes India (${job.location || "JD location"})`,
		};
	}

	if (NON_TARGET_TITLE_RE.test(title)) {
		return {
			pass: false,
			disposition: "prefilter_role_rejected",
			reason: `Non-engineering title excluded: "${title}"`,
		};
	}

	const hasJuniorCue = JUNIOR_OVERRIDE_RE.test(title);
	const seniorityRe = maxExpYears <= 4 ? SENIOR_TITLE_RE : EXECUTIVE_TITLE_RE;
	if (!hasJuniorCue && seniorityRe.test(title)) {
		return {
			pass: false,
			disposition: "prefilter_exp_rejected",
			reason: `Senior/leadership title excluded: "${title}"`,
		};
	}

	// Keep vague HN/HTML titles when description is empty/deferred or mentions tech keywords.
	const titleLooksTech = TARGET_ROLE_RE.test(title);
	const deptLooksTech = job.department ? TARGET_ROLE_RE.test(job.department) : false;
	const descLooksTech = job.descriptionText
		? TARGET_ROLE_RE.test(job.descriptionText.slice(0, 600))
		: true;

	if (!titleLooksTech && !deptLooksTech && !descLooksTech) {
		return {
			pass: false,
			disposition: "prefilter_role_rejected",
			reason: `Title/description does not match software or DevOps engineering: "${title}"`,
		};
	}

	return { pass: true };
}

export interface ExperienceExtractionHint {
	ranges: Array<{ min: number; max: number | null; snippet: string }>;
	hintText: string | null;
	unambiguousOver3Years: boolean;
	minYearsObserved: number | null;
	maxYearsObserved: number | null;
}

export function analyzeExperienceHints(
	text: string,
	maxExpYears = 3,
): ExperienceExtractionHint {
	if (!text) {
		return {
			ranges: [],
			hintText: null,
			unambiguousOver3Years: false,
			minYearsObserved: null,
			maxYearsObserved: null,
		};
	}

	const cap = Number.isFinite(maxExpYears) ? Math.max(1, maxExpYears) : 3;
	const lines = text.split(/\n+/).filter((line) => line.trim().length > 0);
	const ranges: Array<{ min: number; max: number | null; snippet: string }> = [];

	const rangeRe = /(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/gi;
	const plusRe =
		/(?:(?:at least|minimum(?: of)?|min\.?|requires?)\s*)?(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/gi;
	const minWordRe = /(?:at least|minimum(?: of)?|min\.?)\s*(\d{1,2})\s*(?:years?|yrs?)\b/gi;

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (COMPANY_HISTORY_NOISE_RE.test(line)) continue;

		const lineMatches = new Set<string>();
		for (const match of line.matchAll(rangeRe)) {
			const min = Number.parseInt(match[1], 10);
			const max = Number.parseInt(match[2], 10);
			if (min <= 20 && max >= min && max <= 25) {
				lineMatches.add(`${min}-${max}`);
				ranges.push({ min, max, snippet: line.slice(0, 140) });
			}
		}

		for (const match of line.matchAll(plusRe)) {
			const min = Number.parseInt(match[1], 10);
			if (min <= 20 && ![...lineMatches].some((r) => r.endsWith(`-${min}`))) {
				ranges.push({ min, max: null, snippet: line.slice(0, 140) });
			}
		}

		for (const match of line.matchAll(minWordRe)) {
			const min = Number.parseInt(match[1], 10);
			if (min <= 20 && !ranges.some((r) => r.min === min && r.snippet === line.slice(0, 140))) {
				ranges.push({ min, max: null, snippet: line.slice(0, 140) });
			}
		}
	}

	if (ranges.length === 0) {
		return {
			ranges,
			hintText: null,
			unambiguousOver3Years: false,
			minYearsObserved: null,
			maxYearsObserved: null,
		};
	}

	const mins = ranges.map((r) => r.min);
	const lowestMin = Math.min(...mins);
	const highestMax = ranges.reduce<number | null>((acc, r) => {
		const val = r.max ?? r.min;
		return acc === null ? val : Math.max(acc, val);
	}, null);

	// Fast-reject at 0 Neurons ONLY when every explicit experience floor is >= cap.
	const unambiguousOver3Years = lowestMin >= cap;
	const hintText = ranges
		.slice(0, 3)
		.map((r) => (r.max !== null ? `${r.min}-${r.max}y` : `${r.min}+y`))
		.join(", ");

	return {
		ranges,
		hintText,
		unambiguousOver3Years,
		minYearsObserved: lowestMin,
		maxYearsObserved: highestMax,
	};
}

/**
 * Compresses multi-KB JDs (like 7KB Netgear/Greenhouse postings) down to ~1.2-1.4KB
 * focusing on role metadata, overview, and experience/qualification blocks.
 */
export function compressJobForAi(job: RawScrapedJob): string {
	let cleanDesc = job.descriptionText || "";
	const stopMatch = BOILERPLATE_STOP_RE.exec(cleanDesc);
	if (stopMatch && stopMatch.index > 300) {
		cleanDesc = cleanDesc.slice(0, stopMatch.index).trim();
	}

	const lines = cleanDesc
		.split(/\n+/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0);

	const introLines: string[] = [];
	const requirementLines: string[] = [];
	let introChars = 0;
	let reqChars = 0;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (introChars < 340 && i < 6) {
			introLines.push(line);
			introChars += line.length + 1;
		}
		if (SECTION_SIGNAL_RE.test(line)) {
			// Include current line plus immediate bullet neighbor for context.
			const block = [line, lines[i + 1] && lines[i + 1].length < 220 ? lines[i + 1] : null]
				.filter((x): x is string => Boolean(x))
				.join(" | ");
			if (!requirementLines.includes(block) && reqChars < 880) {
				requirementLines.push(block);
				reqChars += block.length + 1;
			}
		}
	}

	const fallbackBody =
		requirementLines.length === 0 ? cleanDesc.slice(0, 950) : requirementLines.join("\n");

	const header = [
		`Company: ${job.company}`,
		`Title: ${job.title}`,
		`Location: ${job.location}`,
		job.department ? `Department: ${job.department}` : null,
		job.team ? `Team: ${job.team}` : null,
		job.employmentType ? `Employment: ${job.employmentType}` : null,
		job.salaryRaw ? `Compensation: ${job.salaryRaw}` : null,
	]
		.filter((x): x is string => Boolean(x))
		.join("\n");

	const composed = [
		header,
		"",
		introLines.length > 0 ? `Overview:\n${introLines.join("\n")}` : null,
		"",
		`Requirements / Signals:\n${fallbackBody}`,
	]
		.filter((x): x is string => x !== null)
		.join("\n");

	return composed.slice(0, 1450);
}

export function prefilterAndCompressJob(
	job: RawScrapedJob,
	options?: CandidateProfileOptions,
): PrefilterResult {
	const titleCheck = prefilterByTitleOnly(job, options);
	if (!titleCheck.pass) {
		return {
			pass: false,
			disposition: titleCheck.disposition ?? "prefilter_role_rejected",
			reason: titleCheck.reason ?? "Excluded by title prefilter",
			expMinYears: null,
			expMaxYears: null,
		};
	}

	// Ensure description also does not reveal a purely non-tech role when title was generic.
	if (!TARGET_ROLE_RE.test(job.title) && !TARGET_ROLE_RE.test(job.descriptionText)) {
		return {
			pass: false,
			disposition: "prefilter_role_rejected",
			reason: `Role does not mention software/DevOps skills: "${job.title}"`,
			expMinYears: null,
			expMaxYears: null,
		};
	}

	const maxExpYears = options?.maxExpYears ?? 3;
	const expHint = analyzeExperienceHints(job.descriptionText, maxExpYears);
	if (expHint.unambiguousOver3Years) {
		return {
			pass: false,
			disposition: "prefilter_exp_rejected",
			reason: `Deterministic >=${maxExpYears}y requirement rejected (${expHint.hintText})`,
			expMinYears: expHint.minYearsObserved,
			expMaxYears: expHint.maxYearsObserved,
		};
	}

	return {
		pass: true,
		compressedText: compressJobForAi(job),
		regexExpHint: expHint.hintText,
	};
}
