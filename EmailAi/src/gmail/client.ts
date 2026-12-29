import type { GmailRawMessage } from "./parser.ts";

const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailHistoryExpiredError extends Error {
	constructor(message = "Gmail historyId expired or invalid") {
		super(message);
		this.name = "GmailHistoryExpiredError";
	}
}

export class GmailMessageNotFoundError extends Error {
	constructor(message = "Gmail message not found") {
		super(message);
		this.name = "GmailMessageNotFoundError";
	}
}

export interface GmailProfile {
	emailAddress: string;
	historyId: string;
}

export interface GmailMessageStub {
	id: string;
	threadId: string;
}

export interface GmailListResponse {
	messages?: GmailMessageStub[];
	nextPageToken?: string;
}

export interface GmailHistoryResponse {
	history?: Array<{
		id: string;
		messagesAdded?: Array<{
			message: {
				id: string;
				threadId: string;
				labelIds?: string[];
			};
		}>;
	}>;
	historyId?: string;
	nextPageToken?: string;
}

async function gmailFetchJson<T>(
	accessToken: string,
	path: string,
	params?: URLSearchParams,
): Promise<T> {
	const url =
		params && [...params.keys()].length > 0
			? `${GMAIL_API_BASE}${path}?${params.toString()}`
			: `${GMAIL_API_BASE}${path}`;

	const response = await fetch(url, {
		headers: {
			Authorization: `Bearer ${accessToken}`,
			Accept: "application/json",
		},
	});

	if (response.status === 404 && path.startsWith("/history")) {
		throw new GmailHistoryExpiredError();
	}

	if (response.status === 404 && path.startsWith("/messages/")) {
		throw new GmailMessageNotFoundError(
			`Gmail message not found: ${path.slice("/messages/".length)}`,
		);
	}

	if (!response.ok) {
		const errText = await response.text();
		throw new Error(`Gmail API ${path} failed (${response.status}): ${errText.slice(0, 300)}`);
	}

	return (await response.json()) as T;
}

export async function getGmailProfile(accessToken: string): Promise<GmailProfile> {
	return gmailFetchJson<GmailProfile>(accessToken, "/profile");
}

export function buildBackfillQuery(backfillDays: number): string {
	const clampedDays = Math.max(1, Math.min(3650, Math.floor(backfillDays)));
	return `newer_than:${clampedDays}d (in:inbox OR in:sent) -in:spam -in:trash -in:drafts`;
}

export async function listGmailMessages(
	accessToken: string,
	options: { q: string; maxResults?: number; pageToken?: string | null },
): Promise<GmailListResponse> {
	const params = new URLSearchParams({
		q: options.q,
		maxResults: String(options.maxResults ?? 40),
	});
	if (options.pageToken) {
		params.set("pageToken", options.pageToken);
	}
	return gmailFetchJson<GmailListResponse>(accessToken, "/messages", params);
}

export async function listGmailHistory(
	accessToken: string,
	options: { startHistoryId: string; pageToken?: string | null },
): Promise<GmailHistoryResponse> {
	const params = new URLSearchParams({
		startHistoryId: options.startHistoryId,
		historyTypes: "messageAdded",
		maxResults: "100",
	});
	if (options.pageToken) {
		params.set("pageToken", options.pageToken);
	}
	return gmailFetchJson<GmailHistoryResponse>(accessToken, "/history", params);
}

export async function getGmailMessage(
	accessToken: string,
	messageId: string,
): Promise<GmailRawMessage> {
	const params = new URLSearchParams({ format: "full" });
	return gmailFetchJson<GmailRawMessage>(
		accessToken,
		`/messages/${encodeURIComponent(messageId)}`,
		params,
	);
}
