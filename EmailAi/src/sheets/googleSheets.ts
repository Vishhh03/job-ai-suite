import {
	listApplications,
	listDirtyApplications,
	listPendingNeedsReview,
	markApplicationsSynced,
	saveApplicationNotesFromSheet,
	updateSettings,
} from "../db/repository.ts";
import type { ApplicationRow, NeedsReviewRow } from "../types.ts";

const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

export const APPLICATIONS_TAB = "Applications";
export const NEEDS_REVIEW_TAB = "Needs Review";

export const APPLICATIONS_HEADERS = [
	"ID",
	"Company",
	"Role",
	"Status",
	"Applied Date",
	"Last Updated",
	"Source / ATS",
	"Location",
	"Contact",
	"AI Summary",
	"User Notes",
	"Gmail Link",
] as const;

export const NEEDS_REVIEW_HEADERS = [
	"Review ID",
	"Email Date",
	"Direction",
	"Sender",
	"Subject",
	"Reason",
	"Suggested Company",
	"Suggested Role",
	"Suggested Status",
	"Gmail Link",
] as const;

interface SpreadsheetMeta {
	spreadsheetId: string;
	spreadsheetUrl: string;
	sheets: Array<{
		properties: {
			sheetId: number;
			title: string;
		};
	}>;
}

async function sheetsFetchJson<T>(
	accessToken: string,
	url: string,
	init: RequestInit = {},
): Promise<T> {
	const headers = new Headers(init.headers);
	headers.set("Authorization", `Bearer ${accessToken}`);
	headers.set("Content-Type", "application/json");
	headers.set("Accept", "application/json");

	const response = await fetch(url, {
		...init,
		headers,
	});

	if (!response.ok) {
		const errText = await response.text();
		throw new Error(`Google Sheets API failed (${response.status}): ${errText.slice(0, 350)}`);
	}
	return (await response.json()) as T;
}

export function extractSpreadsheetIdFromInput(input: string): string | null {
	const trimmed = input.trim();
	if (!trimmed) {
		return null;
	}
	const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(trimmed);
	if (urlMatch) {
		return urlMatch[1];
	}
	if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
		return trimmed;
	}
	return null;
}

function formatHeaderBatchRequest(sheetId: number, columnCount: number, widths: number[]) {
	return [
		{
			repeatCell: {
				range: {
					sheetId,
					startRowIndex: 0,
					endRowIndex: 1,
					startColumnIndex: 0,
					endColumnIndex: columnCount,
				},
				cell: {
					userEnteredFormat: {
						backgroundColor: { red: 0.12, green: 0.16, blue: 0.23 },
						textFormat: {
							foregroundColor: { red: 1, green: 1, blue: 1 },
							bold: true,
						},
					},
				},
				fields: "userEnteredFormat(backgroundColor,textFormat)",
			},
		},
		...widths.map((pixelSize, idx) => ({
			updateDimensionProperties: {
				range: { sheetId, dimension: "COLUMNS", startIndex: idx, endIndex: idx + 1 },
				properties: { pixelSize },
				fields: "pixelSize",
			},
		})),
	];
}

export async function createJobTrackerSpreadsheet(
	accessToken: string,
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
	const created = await sheetsFetchJson<SpreadsheetMeta>(accessToken, SHEETS_API_BASE, {
		method: "POST",
		body: JSON.stringify({
			properties: {
				title: "Job Applications Tracker (EmailAi)",
			},
			sheets: [
				{
					properties: {
						title: APPLICATIONS_TAB,
						gridProperties: { frozenRowCount: 1 },
					},
				},
				{
					properties: {
						title: NEEDS_REVIEW_TAB,
						gridProperties: { frozenRowCount: 1 },
					},
				},
			],
		}),
	});

	const appSheet = created.sheets.find((s) => s.properties.title === APPLICATIONS_TAB);
	const reviewSheet = created.sheets.find((s) => s.properties.title === NEEDS_REVIEW_TAB);

	await sheetsFetchJson(
		accessToken,
		`${SHEETS_API_BASE}/${encodeURIComponent(created.spreadsheetId)}/values:batchUpdate`,
		{
			method: "POST",
			body: JSON.stringify({
				valueInputOption: "RAW",
				data: [
					{ range: `'${APPLICATIONS_TAB}'!A1:L1`, values: [[...APPLICATIONS_HEADERS]] },
					{ range: `'${NEEDS_REVIEW_TAB}'!A1:J1`, values: [[...NEEDS_REVIEW_HEADERS]] },
				],
			}),
		},
	);

	const requests: unknown[] = [];
	if (appSheet) {
		requests.push(
			...formatHeaderBatchRequest(
				appSheet.properties.sheetId,
				APPLICATIONS_HEADERS.length,
				[130, 170, 230, 120, 110, 110, 125, 140, 190, 320, 260, 260],
			),
		);
	}
	if (reviewSheet) {
		requests.push(
			...formatHeaderBatchRequest(
				reviewSheet.properties.sheetId,
				NEEDS_REVIEW_HEADERS.length,
				[130, 160, 85, 200, 260, 260, 160, 200, 130, 260],
			),
		);
	}

	if (requests.length > 0) {
		await sheetsFetchJson(
			accessToken,
			`${SHEETS_API_BASE}/${encodeURIComponent(created.spreadsheetId)}:batchUpdate`,
			{
				method: "POST",
				body: JSON.stringify({ requests }),
			},
		);
	}

	return {
		spreadsheetId: created.spreadsheetId,
		spreadsheetUrl: created.spreadsheetUrl,
	};
}

export async function ensureSpreadsheetInitialized(
	accessToken: string,
	spreadsheetId: string,
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
	const meta = await sheetsFetchJson<SpreadsheetMeta>(
		accessToken,
		`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,sheets(properties(sheetId,title))`,
	);

	const existingTitles = new Set(meta.sheets.map((s) => s.properties.title));
	const addRequests: unknown[] = [];

	if (!existingTitles.has(APPLICATIONS_TAB)) {
		addRequests.push({
			addSheet: {
				properties: {
					title: APPLICATIONS_TAB,
					gridProperties: { frozenRowCount: 1 },
				},
			},
		});
	}
	if (!existingTitles.has(NEEDS_REVIEW_TAB)) {
		addRequests.push({
			addSheet: {
				properties: {
					title: NEEDS_REVIEW_TAB,
					gridProperties: { frozenRowCount: 1 },
				},
			},
		});
	}

	if (addRequests.length > 0) {
		await sheetsFetchJson(
			accessToken,
			`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
			{
				method: "POST",
				body: JSON.stringify({ requests: addRequests }),
			},
		);
	}

	const headerCheck = await sheetsFetchJson<{
		valueRanges?: Array<{ range: string; values?: string[][] }>;
	}>(
		accessToken,
		`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?ranges=${encodeURIComponent(`'${APPLICATIONS_TAB}'!A1:L1`)}&ranges=${encodeURIComponent(`'${NEEDS_REVIEW_TAB}'!A1:J1`)}`,
	);

	const dataUpdates: Array<{ range: string; values: string[][] }> = [];
	const appHeader = headerCheck.valueRanges?.[0]?.values?.[0];
	if (!appHeader || appHeader.length === 0) {
		dataUpdates.push({
			range: `'${APPLICATIONS_TAB}'!A1:L1`,
			values: [[...APPLICATIONS_HEADERS]],
		});
	}
	const reviewHeader = headerCheck.valueRanges?.[1]?.values?.[0];
	if (!reviewHeader || reviewHeader.length === 0) {
		dataUpdates.push({
			range: `'${NEEDS_REVIEW_TAB}'!A1:J1`,
			values: [[...NEEDS_REVIEW_HEADERS]],
		});
	}

	if (dataUpdates.length > 0) {
		await sheetsFetchJson(
			accessToken,
			`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
			{
				method: "POST",
				body: JSON.stringify({
					valueInputOption: "RAW",
					data: dataUpdates,
				}),
			},
		);
	}

	return {
		spreadsheetId: meta.spreadsheetId,
		spreadsheetUrl: meta.spreadsheetUrl,
	};
}

function toAppColumnsAJ(app: ApplicationRow): string[] {
	return [
		app.id,
		app.company,
		app.role,
		app.status,
		app.applied_date,
		app.last_updated,
		app.source_ats ?? "",
		app.location ?? "",
		app.contact ?? "",
		app.ai_summary ?? "",
	];
}

function toReviewRow(item: NeedsReviewRow): string[] {
	return [
		item.id,
		item.email_date.slice(0, 10),
		item.direction,
		item.sender,
		item.subject,
		item.reason,
		item.suggested_company ?? "",
		item.suggested_role ?? "",
		item.suggested_status ?? "",
		item.gmail_link,
	];
}

export async function syncD1ToGoogleSheets(
	db: D1Database,
	accessToken: string,
	currentSpreadsheetId: string | null,
	currentSpreadsheetUrl: string | null,
): Promise<{
	spreadsheetId: string;
	spreadsheetUrl: string;
	updatedRows: number;
	appendedRows: number;
	reviewRows: number;
}> {
	let spreadsheetId = currentSpreadsheetId;
	let spreadsheetUrl = currentSpreadsheetUrl;

	if (!spreadsheetId) {
		const created = await createJobTrackerSpreadsheet(accessToken);
		spreadsheetId = created.spreadsheetId;
		spreadsheetUrl = created.spreadsheetUrl;
		await updateSettings(db, {
			spreadsheet_id: spreadsheetId,
			spreadsheet_url: spreadsheetUrl,
		});
	} else {
		const ensured = await ensureSpreadsheetInitialized(accessToken, spreadsheetId);
		spreadsheetUrl = ensured.spreadsheetUrl;
		if (spreadsheetUrl !== currentSpreadsheetUrl) {
			await updateSettings(db, { spreadsheet_url: spreadsheetUrl });
		}
	}

	// Read existing Application IDs and User Notes (A2:L) so we update in place without touching K,
	// and can rebuild cleanly while preserving User Notes if rows were removed from D1.
	const existingCols = await sheetsFetchJson<{ values?: string[][] }>(
		accessToken,
		`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${APPLICATIONS_TAB}'!A2:L`)}`,
	);

	const rowById = new Map<string, number>();
	const userNotesById = new Map<string, string>();
	for (let i = 0; i < (existingCols.values?.length ?? 0); i++) {
		const row = existingCols.values?.[i];
		const id = row?.[0]?.trim();
		if (id) {
			rowById.set(id, i + 2);
			if (row?.[10]) {
				userNotesById.set(id, row[10]);
			}
		}
	}

	const allApps = await listApplications(db);
	for (const app of allApps) {
		const sheetNote = userNotesById.get(app.id);
		if (sheetNote && !app.user_notes) {
			await saveApplicationNotesFromSheet(db, app.id, sheetNote);
			app.user_notes = sheetNote;
		}
	}

	const d1Ids = new Set(allApps.map((a) => a.id));
	const hasStaleSheetRows = [...rowById.keys()].some((sheetId) => !d1Ids.has(sheetId));

	let updatedCount = 0;
	let appendedCount = 0;

	if (hasStaleSheetRows) {
		await sheetsFetchJson(
			accessToken,
			`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${APPLICATIONS_TAB}'!A2:L`)}:clear`,
			{ method: "POST", body: "{}" },
		);

		if (allApps.length > 0) {
			await sheetsFetchJson(
				accessToken,
				`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${APPLICATIONS_TAB}'!A2:L`)}?valueInputOption=RAW`,
				{
					method: "PUT",
					body: JSON.stringify({
						values: allApps.map((app) => [
							...toAppColumnsAJ(app),
							userNotesById.get(app.id) ?? app.user_notes ?? "",
							app.gmail_link ?? "",
						]),
					}),
				},
			);
			await markApplicationsSynced(
				db,
				allApps.map((a) => a.id),
			);
			updatedCount = allApps.length;
		}
	} else {
		const dirtySet = new Set((await listDirtyApplications(db)).map((a) => a.id));

		const updates: Array<{ range: string; values: string[][] }> = [];
		const toAppend: string[][] = [];
		const syncedIds: string[] = [];

		for (const app of allApps) {
			const existingRowNumber = rowById.get(app.id);
			if (existingRowNumber !== undefined) {
				if (dirtySet.has(app.id)) {
					updates.push({
						range: `'${APPLICATIONS_TAB}'!A${existingRowNumber}:J${existingRowNumber}`,
						values: [toAppColumnsAJ(app)],
					});
					if (app.user_notes !== null && app.user_notes !== (userNotesById.get(app.id) ?? "")) {
						updates.push({
							range: `'${APPLICATIONS_TAB}'!K${existingRowNumber}:K${existingRowNumber}`,
							values: [[app.user_notes]],
						});
					}
					updates.push({
						range: `'${APPLICATIONS_TAB}'!L${existingRowNumber}:L${existingRowNumber}`,
						values: [[app.gmail_link ?? ""]],
					});
					syncedIds.push(app.id);
				}
			} else {
				toAppend.push([...toAppColumnsAJ(app), app.user_notes ?? "", app.gmail_link ?? ""]);
				syncedIds.push(app.id);
			}
		}

		if (updates.length > 0) {
			await sheetsFetchJson(
				accessToken,
				`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
				{
					method: "POST",
					body: JSON.stringify({
						valueInputOption: "RAW",
						data: updates,
					}),
				},
			);
			updatedCount = syncedIds.filter((id) => rowById.has(id)).length;
		}

		if (toAppend.length > 0) {
			await sheetsFetchJson(
				accessToken,
				`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${APPLICATIONS_TAB}'!A:L`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
				{
					method: "POST",
					body: JSON.stringify({ values: toAppend }),
				},
			);
			appendedCount = toAppend.length;
		}

		if (syncedIds.length > 0) {
			await markApplicationsSynced(db, syncedIds);
		}
	}

	// Sync Needs Review tab cleanly from pending rows.
	const pendingReviews = await listPendingNeedsReview(db);
	await sheetsFetchJson(
		accessToken,
		`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${NEEDS_REVIEW_TAB}'!A2:J`)}:clear`,
		{ method: "POST", body: "{}" },
	);

	if (pendingReviews.length > 0) {
		await sheetsFetchJson(
			accessToken,
			`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${NEEDS_REVIEW_TAB}'!A2:J`)}?valueInputOption=RAW`,
			{
				method: "PUT",
				body: JSON.stringify({
					values: pendingReviews.map(toReviewRow),
				}),
			},
		);
	}

	return {
		spreadsheetId,
		spreadsheetUrl: spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
		updatedRows: updatedCount,
		appendedRows: appendedCount,
		reviewRows: pendingReviews.length,
	};
}
