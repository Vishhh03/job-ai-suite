const encoder = new TextEncoder();

const ENTITY_MAP: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&#39;": "'",
	"&apos;": "'",
	"&nbsp;": " ",
	"&ndash;": "-",
	"&mdash;": "-",
	"&bull;": "•",
	"&rsquo;": "'",
	"&lsquo;": "'",
	"&rdquo;": '"',
	"&ldquo;": '"',
};

export function decodeHtmlEntities(input: string): string {
	return input
		.replace(
			/&(amp|lt|gt|quot|apos|nbsp|ndash|mdash|bull|rsquo|lsquo|rdquo|ldquo|#39);/gi,
			(match) => ENTITY_MAP[match.toLowerCase()] ?? match,
		)
		.replace(/&#(\d+);/g, (_m, dec) => {
			const code = Number.parseInt(dec, 10);
			return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
				? String.fromCodePoint(code)
				: " ";
		})
		.replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
			const code = Number.parseInt(hex, 16);
			return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
				? String.fromCodePoint(code)
				: " ";
		});
}

/**
 * Linear-time HTML-to-plain-text converter safe for Workers Free 10ms CPU limits.
 */
export function stripHtmlToText(html: string): string {
	if (!html) return "";
	let text = html;
	if (!/<[a-z][\s\S]*>/i.test(text) && /&lt;[a-z/]/i.test(text)) {
		text = decodeHtmlEntities(text);
	}
	// Remove script and style blocks deterministically without nested backtracking.
	text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
	text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
	text = text.replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)\b[^>]*>/gi, "\n");
	text = text.replace(/<(br|hr)\b[^>]*\/?>/gi, "\n");
	text = text.replace(/<li\b[^>]*>/gi, "• ");

	let out = "";
	let inTag = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === "<") {
			inTag = true;
			continue;
		}
		if (ch === ">") {
			inTag = false;
			out += " ";
			continue;
		}
		if (!inTag) {
			out += ch;
		}
	}

	return decodeHtmlEntities(out)
		.replace(/\r/g, "")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/[ \t]{2,}/g, " ")
		.trim();
}

export function normalizeWhitespace(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

export function normalizeCompanyName(company: string): string {
	return company
		.toLowerCase()
		.replace(/\b(inc|llc|ltd|corp|corporation|technologies|tech|labs|gmbh|pvt)\b\.?/g, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

export function normalizeRoleTitle(title: string): string {
	return title
		.toLowerCase()
		.replace(/\([^)]*\)/g, " ")
		.replace(/[^a-z0-9+#]+/g, " ")
		.trim();
}

export function inferRegionBucketForDedup(location: string): string {
	const loc = location.toLowerCase();
	if (
		/\bindia\b|bengaluru|bangalore|chennai|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram/i.test(
			loc,
		)
	) {
		return "india";
	}
	if (/\bremote\b|anywhere|worldwide|global/i.test(loc)) {
		return "remote";
	}
	if (
		/\bunited states\b|\busa\b|\bus\b|\bcalifornia\b|\bnew york\b|\bseattle\b|\baustin\b/i.test(loc)
	) {
		return "us";
	}
	return loc.replace(/[^a-z0-9]+/g, "").slice(0, 16) || "other";
}

export function buildDedupFingerprint(company: string, title: string, location: string): string {
	const c = normalizeCompanyName(company) || "unknown";
	const t = normalizeRoleTitle(title) || "role";
	const r = inferRegionBucketForDedup(location);
	return `${c}::${t}::${r}`;
}

export async function computeSha256Hex(input: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
	const bytes = new Uint8Array(digest);
	let hex = "";
	for (const b of bytes) {
		hex += b.toString(16).padStart(2, "0");
	}
	return hex;
}

export interface RssItemParsed {
	guid: string;
	title: string;
	link: string;
	pubDate: string | null;
	description: string;
	company: string | null;
	region: string | null;
}

function extractXmlTagValue(block: string, tagName: string): string {
	const openTag = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
	const match = openTag.exec(block);
	if (!match) return "";
	let inner = match[1].trim();
	const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/i.exec(inner);
	if (cdata) {
		inner = cdata[1];
	}
	return inner.trim();
}

function extractAtomLink(block: string): string {
	const attrMatch = /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
	if (attrMatch) return attrMatch[1].trim();
	return extractXmlTagValue(block, "link");
}

function parseSingleFeedBlock(block: string, isAtom: boolean): RssItemParsed | null {
	const rawTitle = stripHtmlToText(extractXmlTagValue(block, "title"));
	const link = isAtom ? extractAtomLink(block) : extractXmlTagValue(block, "link").trim();
	if (!rawTitle && !link) return null;

	const guid =
		extractXmlTagValue(block, isAtom ? "id" : "guid").trim() || link || rawTitle.slice(0, 120);
	const pubDateRaw = extractXmlTagValue(block, isAtom ? "updated" : "pubDate").trim() || null;
	const descRaw = extractXmlTagValue(
		block,
		isAtom ? "content" : block.includes("<content:encoded") ? "content:encoded" : "description",
	);
	const region = stripHtmlToText(extractXmlTagValue(block, "region")) || null;

	// WeWorkRemotely often formats title as "Company: Job Title"
	let company: string | null = null;
	let title = rawTitle;
	const colonIdx = rawTitle.indexOf(":");
	if (colonIdx > 1 && colonIdx < 45) {
		company = rawTitle.slice(0, colonIdx).trim();
		title = rawTitle.slice(colonIdx + 1).trim();
	}

	let pubDateIso: string | null = null;
	if (pubDateRaw) {
		const parsed = Date.parse(pubDateRaw);
		if (Number.isFinite(parsed)) {
			pubDateIso = new Date(parsed).toISOString();
		}
	}

	return {
		guid,
		title,
		link,
		pubDate: pubDateIso,
		description: stripHtmlToText(descRaw),
		company,
		region,
	};
}

/**
 * Streams an RSS/Atom response body and stops immediately after `maxItems` entries
 * so multi-megabyte XML feeds never trigger Workers Free 10ms CPU limits.
 */
export async function readFeedItemsBounded(
	response: Response,
	maxItems = 35,
): Promise<RssItemParsed[]> {
	if (!response.body) {
		const text = await response.text();
		return parseFeedBuffer(text, maxItems);
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const items: RssItemParsed[] = [];
	let buffer = "";
	let totalBytes = 0;
	const MAX_BYTES = 512_000;

	try {
		while (items.length < maxItems && totalBytes < MAX_BYTES) {
			const { value, done } = await reader.read();
			if (done) break;
			totalBytes += value.byteLength;
			buffer += decoder.decode(value, { stream: true });

			while (items.length < maxItems) {
				const itemCloseIdx = buffer.indexOf("</item>");
				const entryCloseIdx = buffer.indexOf("</entry>");
				const useAtom =
					entryCloseIdx !== -1 && (itemCloseIdx === -1 || entryCloseIdx < itemCloseIdx);
				const closeIdx = useAtom ? entryCloseIdx : itemCloseIdx;
				if (closeIdx === -1) break;

				const openTag = useAtom ? "<entry" : "<item";
				const closeLen = useAtom ? "</entry>".length : "</item>".length;
				const openIdx = buffer.lastIndexOf(openTag, closeIdx);
				const blockEnd = closeIdx + closeLen;
				if (openIdx !== -1) {
					const block = buffer.slice(openIdx, blockEnd);
					const parsed = parseSingleFeedBlock(block, useAtom);
					if (parsed) items.push(parsed);
				}
				buffer = buffer.slice(blockEnd);
			}

			if (buffer.length > 180_000) {
				// Discard preamble before next incomplete item if a feed header is abnormally huge.
				const lastOpen = Math.max(buffer.lastIndexOf("<item"), buffer.lastIndexOf("<entry"));
				buffer = lastOpen > 0 ? buffer.slice(lastOpen) : buffer.slice(-60_000);
			}
		}
	} finally {
		await reader.cancel().catch(() => undefined);
	}

	return items;
}

function parseFeedBuffer(xml: string, maxItems: number): RssItemParsed[] {
	const items: RssItemParsed[] = [];
	let cursor = 0;
	while (items.length < maxItems) {
		const itemClose = xml.indexOf("</item>", cursor);
		const entryClose = xml.indexOf("</entry>", cursor);
		const useAtom = entryClose !== -1 && (itemClose === -1 || entryClose < itemClose);
		const closeIdx = useAtom ? entryClose : itemClose;
		if (closeIdx === -1) break;

		const openTag = useAtom ? "<entry" : "<item";
		const closeLen = useAtom ? "</entry>".length : "</item>".length;
		const openIdx = xml.lastIndexOf(openTag, closeIdx);
		const end = closeIdx + closeLen;
		if (openIdx >= cursor) {
			const parsed = parseSingleFeedBlock(xml.slice(openIdx, end), useAtom);
			if (parsed) items.push(parsed);
		}
		cursor = end;
	}
	return items;
}
