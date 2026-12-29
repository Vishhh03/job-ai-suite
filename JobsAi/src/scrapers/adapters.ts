import { recordBrowserUsageMs } from "../db/repository.ts";
import type { RawScrapedJob, SourceRow } from "../types.ts";
import { logWarn } from "../utils/logger.ts";
import { readFeedItemsBounded, stripHtmlToText } from "./textUtils.ts";

const FETCH_TIMEOUT_MS = 12_000;
const USER_AGENT = "JobsAi-CloudflareWorker/1.0 (+https://jobs.vishalshaji.com)";

interface SourceConfig {
	slug?: string;
	extraUrl?: string;
	maxItems?: number;
	maxComments?: number;
}

function parseSourceConfig(source: SourceRow): SourceConfig {
	if (!source.config_json) return {};
	try {
		return JSON.parse(source.config_json) as SourceConfig;
	} catch {
		return {};
	}
}

async function fetchWithTimeout(url: string, accept = "application/json"): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		const res = await fetch(url, {
			headers: {
				"User-Agent": USER_AGENT,
				Accept: accept,
			},
			signal: controller.signal,
		});
		if (!res.ok) {
			throw new Error(`HTTP ${res.status} fetching ${url}`);
		}
		return res;
	} finally {
		clearTimeout(timer);
	}
}

function toIsoOrNull(raw: unknown): string | null {
	if (typeof raw === "number" && Number.isFinite(raw)) {
		const ms = raw > 1e12 ? raw : raw * 1000;
		return new Date(ms).toISOString();
	}
	if (typeof raw === "string" && raw.trim()) {
		const parsed = Date.parse(raw);
		if (Number.isFinite(parsed)) {
			return new Date(parsed).toISOString();
		}
	}
	return null;
}

export interface SourceFetchResult {
	jobs: RawScrapedJob[];
	isFullSnapshot: boolean;
	browserMsUsed: number;
}

async function fetchAshby(source: SourceRow): Promise<SourceFetchResult> {
	const res = await fetchWithTimeout(source.source_url);
	const payload = (await res.json()) as {
		jobs?: Array<{
			id?: string;
			title?: string;
			location?: string;
			secondaryLocations?: Array<{ location?: string }>;
			department?: string;
			team?: string;
			employmentType?: string;
			isListed?: boolean;
			jobUrl?: string;
			applyUrl?: string;
			publishedAt?: string;
			descriptionPlain?: string;
			descriptionHtml?: string;
			compensation?: {
				compensationTierSummary?: string;
			};
		}>;
	};

	const jobs: RawScrapedJob[] = [];
	const fallbackCompany = source.company || source.name;

	for (const item of payload.jobs ?? []) {
		if (item.isListed === false || !item.id || !item.title) continue;
		const secondary = (item.secondaryLocations ?? [])
			.map((s) => s.location)
			.filter((v): v is string => Boolean(v));
		const location = [item.location, ...secondary].filter(Boolean).join(" / ") || "Unspecified";
		const descriptionText =
			item.descriptionPlain?.trim() || stripHtmlToText(item.descriptionHtml ?? "");
		const jobUrl = item.jobUrl || item.applyUrl || source.source_url;
		jobs.push({
			externalId: String(item.id),
			company: fallbackCompany,
			title: item.title.trim(),
			location,
			department: item.department ?? null,
			team: item.team ?? null,
			employmentType: item.employmentType ?? null,
			jobUrl,
			applyUrl: item.applyUrl || jobUrl,
			publishedAt: toIsoOrNull(item.publishedAt),
			salaryRaw: item.compensation?.compensationTierSummary ?? null,
			descriptionText,
		});
	}

	return { jobs, isFullSnapshot: true, browserMsUsed: 0 };
}

async function fetchGreenhouseList(source: SourceRow): Promise<SourceFetchResult> {
	const res = await fetchWithTimeout(source.source_url);
	const payload = (await res.json()) as {
		jobs?: Array<{
			id?: number | string;
			title?: string;
			location?: { name?: string };
			absolute_url?: string;
			updated_at?: string;
			departments?: Array<{ name?: string }>;
		}>;
	};

	const cfg = parseSourceConfig(source);
	const slugFromUrl = /\/boards\/([^/]+)\/jobs/i.exec(source.source_url)?.[1];
	const slug = cfg.slug || slugFromUrl;
	const fallbackCompany = source.company || source.name;
	const jobs: RawScrapedJob[] = [];

	for (const item of payload.jobs ?? []) {
		if (!item.id || !item.title) continue;
		const idStr = String(item.id);
		const jobUrl = item.absolute_url || source.source_url;
		const detailUrl = slug
			? `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(idStr)}`
			: null;
		jobs.push({
			externalId: idStr,
			company: fallbackCompany,
			title: item.title.trim(),
			location: item.location?.name?.trim() || "Unspecified",
			department: item.departments?.[0]?.name ?? null,
			jobUrl,
			applyUrl: jobUrl,
			publishedAt: toIsoOrNull(item.updated_at),
			salaryRaw: null,
			descriptionText: "",
			needsDetailFetch: Boolean(detailUrl),
			detailUrl,
		});
	}

	return { jobs, isFullSnapshot: true, browserMsUsed: 0 };
}

export async function fetchJobDetail(
	source: SourceRow,
	detailUrl: string,
): Promise<{
	descriptionText: string;
	salaryRaw: string | null;
	location: string | null;
}> {
	const res = await fetchWithTimeout(detailUrl);
	if (source.adapter_type === "greenhouse") {
		const data = (await res.json()) as {
			content?: string;
			location?: { name?: string };
			pay_input_ranges?: Array<{ min_cents?: number; max_cents?: number; currency_type?: string }>;
		};
		let salaryRaw: string | null = null;
		const range = data.pay_input_ranges?.[0];
		if (range?.min_cents && range?.max_cents) {
			const ccy = range.currency_type || "USD";
			salaryRaw = `${ccy} ${Math.round(range.min_cents / 100).toLocaleString()}-${Math.round(range.max_cents / 100).toLocaleString()}`;
		}
		return {
			descriptionText: stripHtmlToText(data.content ?? ""),
			salaryRaw,
			location: data.location?.name ?? null,
		};
	}

	const html = await res.text();
	return {
		descriptionText: stripHtmlToText(html),
		salaryRaw: null,
		location: null,
	};
}

async function fetchLever(source: SourceRow): Promise<SourceFetchResult> {
	const res = await fetchWithTimeout(source.source_url);
	const items = (await res.json()) as Array<{
		id?: string;
		text?: string;
		createdAt?: number;
		hostedUrl?: string;
		applyUrl?: string;
		categories?: {
			location?: string;
			team?: string;
			department?: string;
			commitment?: string;
		};
		workplaceType?: string;
		descriptionPlain?: string;
		description?: string;
		lists?: Array<{ text?: string; content?: string }>;
		salaryRange?: { min?: number; max?: number; currency?: string };
	}>;

	const fallbackCompany = source.company || source.name;
	const jobs: RawScrapedJob[] = [];

	for (const item of items ?? []) {
		if (!item.id || !item.text) continue;
		const listParts = (item.lists ?? [])
			.map((l) => `${l.text ?? ""}\n${stripHtmlToText(l.content ?? "")}`)
			.join("\n\n");
		const baseDesc = item.descriptionPlain?.trim() || stripHtmlToText(item.description ?? "");
		const salaryRaw =
			item.salaryRange?.min && item.salaryRange?.max
				? `${item.salaryRange.currency ?? "USD"} ${item.salaryRange.min}-${item.salaryRange.max}`
				: null;
		const loc =
			[item.categories?.location, item.workplaceType].filter(Boolean).join(" · ") || "Unspecified";
		const jobUrl = item.hostedUrl || item.applyUrl || source.source_url;
		jobs.push({
			externalId: String(item.id),
			company: fallbackCompany,
			title: item.text.trim(),
			location: loc,
			department: item.categories?.department ?? null,
			team: item.categories?.team ?? null,
			employmentType: item.categories?.commitment ?? null,
			jobUrl,
			applyUrl: item.applyUrl || jobUrl,
			publishedAt: toIsoOrNull(item.createdAt),
			salaryRaw,
			descriptionText: `${baseDesc}\n\n${listParts}`.trim(),
		});
	}

	return { jobs, isFullSnapshot: true, browserMsUsed: 0 };
}

async function fetchRemoteOk(source: SourceRow): Promise<SourceFetchResult> {
	const cfg = parseSourceConfig(source);
	const maxItems = cfg.maxItems ?? 50;
	const res = await fetchWithTimeout(source.source_url);
	const raw = (await res.json()) as Array<{
		id?: string | number;
		slug?: string;
		company?: string;
		position?: string;
		tags?: string[];
		location?: string;
		date?: string;
		salary_min?: number;
		salary_max?: number;
		url?: string;
		apply_url?: string;
		description?: string;
	}>;

	const jobs: RawScrapedJob[] = [];
	for (const item of raw ?? []) {
		if (!item.id || !item.position || !item.company) continue;
		const salaryRaw =
			item.salary_min && item.salary_max ? `$${item.salary_min}-$${item.salary_max}` : null;
		const tagsLine = item.tags?.length ? `Tags: ${item.tags.join(", ")}\n` : "";
		const jobUrl = item.url || `https://remoteok.com/remote-jobs/${item.slug || item.id}`;
		jobs.push({
			externalId: String(item.id),
			company: item.company.trim(),
			title: item.position.trim(),
			location: item.location?.trim() || "Remote",
			jobUrl,
			applyUrl: item.apply_url || jobUrl,
			publishedAt: toIsoOrNull(item.date),
			salaryRaw,
			descriptionText: `${tagsLine}${stripHtmlToText(item.description ?? "")}`.trim(),
		});
		if (jobs.length >= maxItems) break;
	}

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

async function fetchRemotive(source: SourceRow): Promise<SourceFetchResult> {
	const cfg = parseSourceConfig(source);
	const urls = [source.source_url, cfg.extraUrl].filter((u): u is string => Boolean(u));
	const seenIds = new Set<string>();
	const jobs: RawScrapedJob[] = [];

	for (const url of urls) {
		const res = await fetchWithTimeout(url);
		const payload = (await res.json()) as {
			jobs?: Array<{
				id?: number | string;
				url?: string;
				title?: string;
				company_name?: string;
				category?: string;
				tags?: string[];
				job_type?: string;
				publication_date?: string;
				candidate_required_location?: string;
				salary?: string;
				description?: string;
			}>;
		};

		for (const item of payload.jobs ?? []) {
			if (!item.id || !item.title || !item.company_name) continue;
			const idStr = String(item.id);
			if (seenIds.has(idStr)) continue;
			seenIds.add(idStr);

			const tagsLine = item.tags?.length ? `Tags: ${item.tags.join(", ")}\n` : "";
			const jobUrl = item.url || source.source_url;
			jobs.push({
				externalId: idStr,
				company: item.company_name.trim(),
				title: item.title.trim(),
				location: item.candidate_required_location?.trim() || "Remote",
				department: item.category ?? null,
				employmentType: item.job_type ?? null,
				jobUrl,
				applyUrl: jobUrl,
				publishedAt: toIsoOrNull(item.publication_date),
				salaryRaw: item.salary?.trim() || null,
				descriptionText: `${tagsLine}${stripHtmlToText(item.description ?? "")}`.trim(),
			});
		}
	}

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

async function fetchHimalayas(source: SourceRow): Promise<SourceFetchResult> {
	const res = await fetchWithTimeout(source.source_url);
	const payload = (await res.json()) as {
		jobs?: Array<{
			guid?: string;
			title?: string;
			companyName?: string;
			employmentType?: string;
			minSalary?: number;
			maxSalary?: number;
			currency?: string;
			locationRestrictions?: string[];
			seniority?: string[];
			categories?: string[];
			pubDate?: number;
			applicationLink?: string;
			description?: string;
			excerpt?: string;
		}>;
	};

	const jobs: RawScrapedJob[] = [];
	for (const item of payload.jobs ?? []) {
		if (!item.title || !item.companyName) continue;
		const guid = item.guid || item.applicationLink || `${item.companyName}-${item.title}`;
		const loc =
			item.locationRestrictions && item.locationRestrictions.length > 0
				? `Remote (${item.locationRestrictions.join(", ")})`
				: "Remote (Worldwide)";
		const salaryRaw =
			item.minSalary && item.maxSalary
				? `${item.currency ?? "USD"} ${item.minSalary}-${item.maxSalary}`
				: null;
		const seniorityHint = item.seniority?.length ? `Seniority: ${item.seniority.join(", ")}\n` : "";
		const desc = stripHtmlToText(item.description ?? item.excerpt ?? "");
		const jobUrl = item.applicationLink || item.guid || source.source_url;

		jobs.push({
			externalId: String(guid),
			company: item.companyName.trim(),
			title: item.title.trim(),
			location: loc,
			employmentType: item.employmentType ?? null,
			jobUrl,
			applyUrl: jobUrl,
			publishedAt: toIsoOrNull(item.pubDate),
			salaryRaw,
			descriptionText: `${seniorityHint}${desc}`.trim(),
		});
	}

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

async function fetchJobicy(source: SourceRow): Promise<SourceFetchResult> {
	const res = await fetchWithTimeout(source.source_url);
	const payload = (await res.json()) as {
		jobs?: Array<{
			id?: number | string;
			url?: string;
			jobTitle?: string;
			companyName?: string;
			jobGeo?: string;
			jobLevel?: string;
			jobType?: string[];
			pubDate?: string;
			annualSalaryMin?: string;
			annualSalaryMax?: string;
			salaryCurrency?: string;
			jobDescription?: string;
			jobExcerpt?: string;
		}>;
	};

	const jobs: RawScrapedJob[] = [];
	for (const item of payload.jobs ?? []) {
		if (!item.id || !item.jobTitle || !item.companyName) continue;
		const salaryRaw =
			item.annualSalaryMin && item.annualSalaryMax
				? `${item.salaryCurrency ?? "USD"} ${item.annualSalaryMin}-${item.annualSalaryMax}`
				: null;
		const levelHint = item.jobLevel ? `Level: ${item.jobLevel}\n` : "";
		const jobUrl = item.url || source.source_url;
		jobs.push({
			externalId: String(item.id),
			company: item.companyName.trim(),
			title: item.jobTitle.trim(),
			location: item.jobGeo?.trim() ? `Remote (${item.jobGeo.trim()})` : "Remote",
			employmentType: item.jobType?.[0] ?? null,
			jobUrl,
			applyUrl: jobUrl,
			publishedAt: toIsoOrNull(item.pubDate),
			salaryRaw,
			descriptionText:
				`${levelHint}${stripHtmlToText(item.jobDescription ?? item.jobExcerpt ?? "")}`.trim(),
		});
	}

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

async function fetchWwrRss(source: SourceRow): Promise<SourceFetchResult> {
	const cfg = parseSourceConfig(source);
	const maxItems = cfg.maxItems ?? 35;
	const res = await fetchWithTimeout(
		source.source_url,
		"application/rss+xml, application/xml, text/xml",
	);
	const items = await readFeedItemsBounded(res, maxItems);

	const jobs: RawScrapedJob[] = items.map((item) => ({
		externalId: item.guid,
		company: item.company || source.name,
		title: item.title,
		location: item.region ? `Remote (${item.region})` : "Remote",
		jobUrl: item.link || source.source_url,
		applyUrl: item.link || source.source_url,
		publishedAt: item.pubDate,
		salaryRaw: null,
		descriptionText: item.description,
	}));

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

async function fetchHnWhoIsHiring(source: SourceRow): Promise<SourceFetchResult> {
	const cfg = parseSourceConfig(source);
	const maxComments = cfg.maxComments ?? 45;

	const searchRes = await fetchWithTimeout(source.source_url);
	const searchJson = (await searchRes.json()) as {
		hits?: Array<{ objectID?: string; title?: string; created_at?: string }>;
	};
	const storyId = searchJson.hits?.[0]?.objectID;
	if (!storyId) {
		return { jobs: [], isFullSnapshot: false, browserMsUsed: 0 };
	}

	const itemRes = await fetchWithTimeout(
		`https://hn.algolia.com/api/v1/items/${encodeURIComponent(storyId)}`,
	);
	const itemJson = (await itemRes.json()) as {
		children?: Array<{
			id?: number;
			author?: string;
			text?: string;
			created_at?: string;
		}>;
	};

	const jobs: RawScrapedJob[] = [];
	for (const child of itemJson.children ?? []) {
		if (!child.id || !child.text) continue;
		const plain = stripHtmlToText(child.text);
		if (plain.length < 40) continue;

		const firstLine = plain.split("\n")[0]?.trim() || "";
		const parts = firstLine
			.split("|")
			.map((p) => p.trim())
			.filter(Boolean);
		const company = parts[0]?.slice(0, 80) || `HN Thread #${child.id}`;
		const title = parts[1]?.slice(0, 120) || "Software / Engineering Role";
		const location =
			parts.find((p) =>
				/remote|india|us|eu|hybrid|onsite|san francisco|bengaluru|nyc|london/i.test(p),
			) || "See description";

		const jobUrl = `https://news.ycombinator.com/item?id=${child.id}`;
		jobs.push({
			externalId: String(child.id),
			company,
			title,
			location,
			jobUrl,
			applyUrl: jobUrl,
			publishedAt: toIsoOrNull(child.created_at),
			salaryRaw: null,
			descriptionText: plain,
		});

		if (jobs.length >= maxComments) break;
	}

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

function collectJobPostingsFromJsonLd(node: unknown, out: Array<Record<string, unknown>>): void {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const item of node) {
			collectJobPostingsFromJsonLd(item, out);
		}
		return;
	}
	const rec = node as Record<string, unknown>;
	const rawType = rec["@type"];
	const isJobPosting =
		rawType === "JobPosting" || (Array.isArray(rawType) && rawType.includes("JobPosting"));
	if (isJobPosting) {
		out.push(rec);
	}
	if (Array.isArray(rec["@graph"])) {
		collectJobPostingsFromJsonLd(rec["@graph"], out);
	}
}

async function fetchHtmlJsonLd(source: SourceRow): Promise<SourceFetchResult> {
	const res = await fetchWithTimeout(source.source_url, "text/html,application/xhtml+xml");
	const jsonLdBuffers: string[] = [];
	const discoveredLinks: Array<{ href: string; text: string }> = [];
	let currentScriptBuf = "";
	let currentLinkHref: string | null = null;
	let currentLinkText = "";

	const transformed = new HTMLRewriter()
		.on('script[type="application/ld+json"]', {
			element() {
				currentScriptBuf = "";
			},
			text(chunk) {
				currentScriptBuf += chunk.text;
				if (chunk.lastInTextNode && currentScriptBuf.trim()) {
					jsonLdBuffers.push(currentScriptBuf);
					currentScriptBuf = "";
				}
			},
		})
		.on("a[href]", {
			element(el) {
				const href = el.getAttribute("href");
				if (href && /job|career|position|opening|role|ashby|greenhouse|lever/i.test(href)) {
					currentLinkHref = href;
					currentLinkText = "";
				} else {
					currentLinkHref = null;
				}
			},
			text(chunk) {
				if (currentLinkHref) {
					currentLinkText += chunk.text;
					if (chunk.lastInTextNode) {
						const text = currentLinkText.replace(/\s+/g, " ").trim();
						if (text.length >= 4 && text.length <= 160 && discoveredLinks.length < 40) {
							discoveredLinks.push({ href: currentLinkHref, text });
						}
						currentLinkHref = null;
					}
				}
			},
		})
		.transform(res);

	// Drain stream so HTMLRewriter handlers complete.
	await transformed.text();

	const postings: Array<Record<string, unknown>> = [];
	for (const rawJson of jsonLdBuffers) {
		try {
			const parsed = JSON.parse(rawJson);
			collectJobPostingsFromJsonLd(parsed, postings);
		} catch {
			// Ignore malformed JSON-LD blocks on third-party sites.
		}
	}

	const jobs: RawScrapedJob[] = [];
	const baseCompany = source.company || source.name;

	for (let i = 0; i < postings.length; i++) {
		const p = postings[i];
		const title = typeof p.title === "string" ? p.title.trim() : "";
		if (!title) continue;
		const org = p.hiringOrganization as { name?: string } | undefined;
		const company = org?.name?.trim() || baseCompany;
		const url = typeof p.url === "string" && p.url ? p.url : source.source_url;
		const locObj = p.jobLocation as
			| { address?: { addressLocality?: string; addressCountry?: string } }
			| Array<{ address?: { addressLocality?: string; addressCountry?: string } }>
			| undefined;
		const firstLoc = Array.isArray(locObj) ? locObj[0] : locObj;
		const location =
			[firstLoc?.address?.addressLocality, firstLoc?.address?.addressCountry]
				.filter(Boolean)
				.join(", ") || (p.jobLocationType === "TELECOMMUTE" ? "Remote" : "Unspecified");
		const descriptionText = stripHtmlToText(typeof p.description === "string" ? p.description : "");
		const id =
			typeof (p.identifier as { value?: string })?.value === "string"
				? (p.identifier as { value: string }).value
				: `${url}#${i}`;

		jobs.push({
			externalId: id,
			company,
			title,
			location,
			jobUrl: url,
			applyUrl: url,
			publishedAt: toIsoOrNull(p.datePosted),
			salaryRaw: null,
			descriptionText,
		});
	}

	if (jobs.length === 0) {
		const uniqueUrls = new Set<string>();
		for (const link of discoveredLinks) {
			let resolved: string;
			try {
				resolved = new URL(link.href, source.source_url).toString();
			} catch {
				continue;
			}
			if (uniqueUrls.has(resolved)) continue;
			uniqueUrls.add(resolved);
			jobs.push({
				externalId: resolved,
				company: baseCompany,
				title: link.text,
				location: "See listing",
				jobUrl: resolved,
				applyUrl: resolved,
				publishedAt: null,
				salaryRaw: null,
				descriptionText: "",
				needsDetailFetch: true,
				detailUrl: resolved,
			});
			if (jobs.length >= 25) break;
		}
	}

	return { jobs, isFullSnapshot: false, browserMsUsed: 0 };
}

function parseJobsFromMarkdown(source: SourceRow, markdown: string): RawScrapedJob[] {
	const baseCompany = source.company || source.name;
	const linkRegex = /\[([^\]]{4,140})\]\((https?:\/\/[^\s)]+)\)/g;
	const seen = new Set<string>();
	const jobs: RawScrapedJob[] = [];

	for (const match of markdown.matchAll(linkRegex)) {
		const title = match[1].replace(/\s+/g, " ").trim();
		const url = match[2].trim();
		if (seen.has(url)) continue;
		if (
			!/engineer|developer|devops|sre|cloud|software|backend|fullstack|frontend|platform|qa|sdet|systems/i.test(
				title,
			)
		) {
			continue;
		}
		seen.add(url);
		const start = Math.max(0, (match.index ?? 0) - 120);
		const end = Math.min(markdown.length, (match.index ?? 0) + 600);
		jobs.push({
			externalId: url,
			company: baseCompany,
			title,
			location: "See listing",
			jobUrl: url,
			applyUrl: url,
			publishedAt: null,
			salaryRaw: null,
			descriptionText: markdown.slice(start, end),
		});
		if (jobs.length >= 25) break;
	}

	if (jobs.length === 0 && markdown.trim().length > 100) {
		const heading = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() || `${baseCompany} Role`;
		jobs.push({
			externalId: source.source_url,
			company: baseCompany,
			title: heading.slice(0, 140),
			location: "See listing",
			jobUrl: source.source_url,
			applyUrl: source.source_url,
			publishedAt: null,
			salaryRaw: null,
			descriptionText: markdown.slice(0, 6_000),
		});
	}

	return jobs;
}

async function fetchBrowserMarkdown(
	source: SourceRow,
	env: Env,
	utcDate: string,
	currentBrowserMs: number,
	dailyBrowserMsSoftLimit: number,
): Promise<SourceFetchResult> {
	if (!env.BROWSER) {
		logWarn("Browser binding unavailable for browser_markdown source", { sourceId: source.id });
		return { jobs: [], isFullSnapshot: false, browserMsUsed: 0 };
	}
	if (currentBrowserMs >= dailyBrowserMsSoftLimit) {
		logWarn("Daily Browser Rendering soft cap reached; skipping browser_markdown source", {
			sourceId: source.id,
			currentBrowserMs,
			dailyBrowserMsSoftLimit,
		});
		return { jobs: [], isFullSnapshot: false, browserMsUsed: 0 };
	}

	const response = await env.BROWSER.quickAction("markdown", {
		url: source.source_url,
		gotoOptions: { waitUntil: "networkidle2", timeout: 20_000 },
	});
	const usedHeader = Number.parseInt(response.headers.get("X-Browser-Ms-Used") || "0", 10);
	const browserMsUsed = Number.isFinite(usedHeader) && usedHeader > 0 ? usedHeader : 0;
	if (browserMsUsed > 0) {
		await recordBrowserUsageMs(env.DB, utcDate, browserMsUsed);
	}

	if (!response.ok) {
		const errText = await response.text().catch(() => "");
		throw new Error(`Browser Rendering HTTP ${response.status}: ${errText.slice(0, 180)}`);
	}

	const json = (await response.json()) as { success?: boolean; result?: string };
	const markdown = json.result ?? "";
	return {
		jobs: parseJobsFromMarkdown(source, markdown),
		isFullSnapshot: false,
		browserMsUsed,
	};
}

export async function fetchSourceListings(
	source: SourceRow,
	env: Env,
	options: { utcDate: string; currentBrowserMs: number; dailyBrowserMsSoftLimit: number },
): Promise<SourceFetchResult> {
	switch (source.adapter_type) {
		case "ashby":
			return fetchAshby(source);
		case "greenhouse":
			return fetchGreenhouseList(source);
		case "lever":
			return fetchLever(source);
		case "remoteok":
			return fetchRemoteOk(source);
		case "remotive":
			return fetchRemotive(source);
		case "himalayas":
			return fetchHimalayas(source);
		case "jobicy":
			return fetchJobicy(source);
		case "wwr_rss":
			return fetchWwrRss(source);
		case "hn_algolia":
			return fetchHnWhoIsHiring(source);
		case "html_jsonld":
			return fetchHtmlJsonLd(source);
		case "browser_markdown":
			return fetchBrowserMarkdown(
				source,
				env,
				options.utcDate,
				options.currentBrowserMs,
				options.dailyBrowserMsSoftLimit,
			);
	}
}
