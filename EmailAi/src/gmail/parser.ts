import type { EmailDirection, ParsedGmailMessage } from "../types.ts";

export interface GmailHeader {
	name?: string;
	value?: string;
}

export interface GmailMessagePart {
	mimeType?: string;
	filename?: string;
	headers?: GmailHeader[];
	body?: {
		data?: string;
		size?: number;
	};
	parts?: GmailMessagePart[];
}

export interface GmailRawMessage {
	id: string;
	threadId: string;
	historyId?: string;
	labelIds?: string[];
	snippet?: string;
	internalDate?: string;
	payload?: GmailMessagePart;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });

export function decodeGmailBase64Url(data: string): string {
	const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
	const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return utf8Decoder.decode(bytes);
}

export function stripHtmlToText(html: string): string {
	let text = html
		.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
		.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
		.replace(/<head\b[^<]*(?:(?!<\/head>)<[^<]*)*<\/head>/gi, " ");

	text = text
		.replace(/<\s*br\s*\/?>/gi, "\n")
		.replace(/<\/\s*(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n")
		.replace(/<[^>]+>/g, " ");

	text = text
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/&#(\d+);/g, (_, num: string) => {
			const code = Number.parseInt(num, 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff
				? String.fromCodePoint(code)
				: " ";
		});

	return text
		.replace(/\r\n/g, "\n")
		.replace(/[ \t\f\v]+/g, " ")
		.replace(/\n[ \t]+/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function getHeaderValue(headers: GmailHeader[] | undefined, targetName: string): string | null {
	if (!headers) {
		return null;
	}
	const lowerTarget = targetName.toLowerCase();
	for (const header of headers) {
		if (header.name?.toLowerCase() === lowerTarget && header.value) {
			return header.value.trim();
		}
	}
	return null;
}

function collectParts(
	part: GmailMessagePart | undefined,
	plainTexts: string[],
	htmlTexts: string[],
	attachments: string[],
): void {
	if (!part) {
		return;
	}

	if (part.filename && part.filename.trim().length > 0) {
		attachments.push(part.filename.trim());
	}

	const mime = part.mimeType?.toLowerCase() ?? "";
	if (part.body?.data) {
		if (mime === "text/plain") {
			plainTexts.push(decodeGmailBase64Url(part.body.data));
		} else if (mime === "text/html") {
			htmlTexts.push(decodeGmailBase64Url(part.body.data));
		}
	}

	if (part.parts) {
		for (const child of part.parts) {
			collectParts(child, plainTexts, htmlTexts, attachments);
		}
	}
}

export function extractEmailAddress(rawHeader: string): string {
	const angleMatch = /<([^<>@\s]+@[^<>@\s]+)>/.exec(rawHeader);
	if (angleMatch) {
		return angleMatch[1].toLowerCase();
	}
	const plainMatch = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.exec(rawHeader);
	return plainMatch ? plainMatch[1].toLowerCase() : "";
}

export function inferDirection(
	labelIds: string[],
	fromHeader: string,
	toHeader: string,
	ownerEmail: string | null,
): EmailDirection {
	const hasSent = labelIds.includes("SENT");
	const hasInbox = labelIds.includes("INBOX");
	if (hasSent && !hasInbox) {
		return "sent";
	}
	if (ownerEmail) {
		const owner = ownerEmail.trim().toLowerCase();
		const fromAddr = extractEmailAddress(fromHeader);
		const toAddr = extractEmailAddress(toHeader);
		if (fromAddr === owner && toAddr !== owner) {
			return "sent";
		}
	}
	return "inbox";
}

export function buildGmailThreadLink(threadId: string, gmailAccountIndex = 0): string {
	const safeIndex =
		Number.isFinite(gmailAccountIndex) && gmailAccountIndex >= 0 && gmailAccountIndex <= 9
			? Math.floor(gmailAccountIndex)
			: 0;
	return `https://mail.google.com/mail/u/${safeIndex}/#all/${encodeURIComponent(threadId)}`;
}

export function parseGmailMessage(
	raw: GmailRawMessage,
	ownerEmail: string | null,
	maxBodyChars = 4500,
	gmailAccountIndex = 0,
): ParsedGmailMessage {
	const headers = raw.payload?.headers;
	const from = getHeaderValue(headers, "From") ?? "";
	const to = getHeaderValue(headers, "To") ?? "";
	const subject = getHeaderValue(headers, "Subject") ?? "(no subject)";
	const listUnsubscribe = getHeaderValue(headers, "List-Unsubscribe");
	const labelIds = raw.labelIds ?? [];

	const plainTexts: string[] = [];
	const htmlTexts: string[] = [];
	const attachmentNames: string[] = [];
	collectParts(raw.payload, plainTexts, htmlTexts, attachmentNames);

	let bodyText =
		plainTexts.length > 0
			? plainTexts.join("\n\n").replace(/\r\n/g, "\n").trim()
			: htmlTexts.length > 0
				? stripHtmlToText(htmlTexts.join("\n\n"))
				: (raw.snippet ?? "").trim();

	if (bodyText.length > maxBodyChars) {
		bodyText = `${bodyText.slice(0, maxBodyChars)}\n...[truncated]`;
	}

	const internalMs = raw.internalDate ? Number.parseInt(raw.internalDate, 10) : Number.NaN;
	const emailDateIso = Number.isFinite(internalMs)
		? new Date(internalMs).toISOString()
		: new Date().toISOString();

	return {
		id: raw.id,
		threadId: raw.threadId,
		historyId: raw.historyId ?? "",
		labelIds,
		direction: inferDirection(labelIds, from, to, ownerEmail),
		emailDateIso,
		from,
		to,
		subject,
		listUnsubscribe,
		attachmentNames,
		snippet: (raw.snippet ?? "").trim(),
		bodyText,
		gmailLink: buildGmailThreadLink(raw.threadId, gmailAccountIndex),
	};
}
