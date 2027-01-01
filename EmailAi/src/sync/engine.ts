import { reconcileActualNeurons } from "../ai/cloudflareAnalytics.ts";
import { extractJobEmailWithAi } from "../ai/extractor.ts";
import { isQuotaOrRateLimitError, resolveEmailAiRuntime } from "../ai/providers.ts";
import { getValidGoogleAccessToken } from "../auth/googleOAuth.ts";
import {
	getDailyNeuronUsage,
	getOrCreateSettings,
	getProcessedEmailIds,
	listDirtyApplications,
	listPendingAiEmails,
	recordNeuronUsage,
	releaseSyncLock,
	tryAcquireSyncLock,
	updateSettings,
	upsertProcessedEmail,
} from "../db/repository.ts";
import { ensureSchema } from "../db/schema.ts";
import {
	GmailHistoryExpiredError,
	GmailMessageNotFoundError,
	buildBackfillQuery,
	getGmailMessage,
	getGmailProfile,
	listGmailHistory,
	listGmailMessages,
} from "../gmail/client.ts";
import { parseGmailMessage } from "../gmail/parser.ts";
import { prefilterGmailMessage } from "../gmail/prefilter.ts";
import { syncD1ToGoogleSheets } from "../sheets/googleSheets.ts";
import { applyExtractionToTracker } from "../tracker/reconcile.ts";
import type { EmailDirection, ParsedGmailMessage, SyncStatus } from "../types.ts";
import { logError, logInfo, logWarn } from "../utils/logger.ts";

export interface SyncRunSummary {
	skipped: boolean;
	reason?: string;
	status: SyncStatus;
	discoveredMessages: number;
	prefilterSkipped: number;
	aiProcessed: number;
	applicationsLogged: number;
	needsReviewAdded: number;
	neuronsUsedRun: number;
	backfillCompleted: boolean;
	hasMorePendingAi: boolean;
	spreadsheetUrl: string | null;
}

const MAX_GMAIL_FETCHES_PER_RUN = 20;

function utcToday(): string {
	return new Date().toISOString().slice(0, 10);
}

/**
 * Fetches and parses a Gmail message, recording deleted (404) messages as skipped
 * so deleted drafts/trash purges cannot wedge future incremental syncs.
 */
async function fetchParsedGmailMessageOrSkipDeleted(
	db: D1Database,
	accessToken: string,
	ownerEmail: string | null,
	msg: {
		id: string;
		threadId?: string;
		direction?: EmailDirection;
		emailDate?: string;
		sender?: string | null;
		subject?: string | null;
		snippet?: string | null;
	},
	gmailAccountIndex = 0,
): Promise<ParsedGmailMessage | null> {
	try {
		const rawMsg = await getGmailMessage(accessToken, msg.id);
		return parseGmailMessage(rawMsg, ownerEmail, 4500, gmailAccountIndex);
	} catch (err) {
		if (err instanceof GmailMessageNotFoundError) {
			logWarn("Skipping Gmail message that no longer exists (404)", { messageId: msg.id });
			await upsertProcessedEmail(db, {
				gmail_message_id: msg.id,
				gmail_thread_id: msg.threadId ?? msg.id,
				direction: msg.direction ?? "inbox",
				email_date: msg.emailDate ?? new Date().toISOString(),
				sender: msg.sender ?? null,
				subject: msg.subject ?? "(deleted in Gmail before fetch)",
				disposition: "prefilter_skipped",
				raw_snippet: msg.snippet ?? null,
				neurons_estimated: 0,
			});
			return null;
		}
		throw err;
	}
}

export async function runEmailSync(env: Env, trigger: "cron" | "manual"): Promise<SyncRunSummary> {
	await ensureSchema(env.DB);
	const defaultBackfillDays = Number.parseInt(env.DEFAULT_BACKFILL_DAYS || "60", 10) || 60;
	const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);

	if (!settings.encrypted_refresh_token) {
		return {
			skipped: true,
			reason: "Google account not connected",
			status: settings.last_sync_status,
			discoveredMessages: 0,
			prefilterSkipped: 0,
			aiProcessed: 0,
			applicationsLogged: 0,
			needsReviewAdded: 0,
			neuronsUsedRun: 0,
			backfillCompleted: settings.backfill_completed === 1,
			hasMorePendingAi: false,
			spreadsheetUrl: settings.spreadsheet_url,
		};
	}

	const lockAcquired = await tryAcquireSyncLock(env.DB);
	if (!lockAcquired) {
		return {
			skipped: true,
			reason: "Another sync is already running",
			status: "running",
			discoveredMessages: 0,
			prefilterSkipped: 0,
			aiProcessed: 0,
			applicationsLogged: 0,
			needsReviewAdded: 0,
			neuronsUsedRun: 0,
			backfillCompleted: settings.backfill_completed === 1,
			hasMorePendingAi: false,
			spreadsheetUrl: settings.spreadsheet_url,
		};
	}

	let finalStatus: SyncStatus = "ok";
	let errorMessage: string | null = null;
	let discoveredMessages = 0;
	let prefilterSkipped = 0;
	let aiProcessed = 0;
	let applicationsLogged = 0;
	let needsReviewAdded = 0;
	let neuronsUsedRun = 0;
	let backfillCompleted = settings.backfill_completed === 1;
	let spreadsheetUrl = settings.spreadsheet_url;

	try {
		const accessToken = await getValidGoogleAccessToken(env);
		const parsedCache = new Map<string, ParsedGmailMessage>();

		const maxAiPerRun = Number.parseInt(env.MAX_AI_EMAILS_PER_RUN || "15", 10) || 15;
		const existingPendingQueue = await listPendingAiEmails(env.DB, maxAiPerRun);
		const shouldSkipDiscoveryForBacklog =
			settings.backfill_completed === 0 && existingPendingQueue.length >= maxAiPerRun;

		let nextHistoryId = settings.gmail_history_id;
		let advanceHistoryCursor = false;
		const candidateIds: string[] = [];

		if (shouldSkipDiscoveryForBacklog) {
			logInfo("Draining pending AI backlog before fetching next backfill page", {
				queuedCount: existingPendingQueue.length,
			});
		} else {
			// Always check live Gmail history first so new applications arrive immediately,
			// even while historical backfill is still in progress.
			if (!nextHistoryId) {
				const profile = await getGmailProfile(accessToken);
				nextHistoryId = profile.historyId;
				advanceHistoryCursor = true;
				if (settings.backfill_completed === 1) {
					const listRes = await listGmailMessages(accessToken, {
						q: buildBackfillQuery(2),
						maxResults: MAX_GMAIL_FETCHES_PER_RUN,
					});
					for (const stub of listRes.messages ?? []) {
						candidateIds.push(stub.id);
					}
				}
			} else {
				try {
					let pageToken: string | undefined;
					let latestHistId = nextHistoryId;
					let pages = 0;
					const historyAddedIds: string[] = [];
					do {
						const histRes = await listGmailHistory(accessToken, {
							startHistoryId: nextHistoryId,
							pageToken,
						});
						if (histRes.historyId) {
							latestHistId = histRes.historyId;
						}
						for (const record of histRes.history ?? []) {
							for (const added of record.messagesAdded ?? []) {
								const labels = added.message.labelIds ?? [];
								if (
									!labels.includes("SPAM") &&
									!labels.includes("TRASH") &&
									!labels.includes("DRAFT")
								) {
									historyAddedIds.push(added.message.id);
								}
							}
						}
						pageToken = histRes.nextPageToken;
						pages++;
					} while (pageToken && pages < 3 && historyAddedIds.length < MAX_GMAIL_FETCHES_PER_RUN);

					const uniqueHistoryIds = [...new Set(historyAddedIds)];
					const alreadyProcessedHistory = await getProcessedEmailIds(env.DB, uniqueHistoryIds);
					const unseenHistoryIds = uniqueHistoryIds.filter(
						(id) => !alreadyProcessedHistory.has(id),
					);
					candidateIds.push(...unseenHistoryIds);
					if (!pageToken && unseenHistoryIds.length <= MAX_GMAIL_FETCHES_PER_RUN) {
						nextHistoryId = latestHistId;
						advanceHistoryCursor = true;
					}
				} catch (err) {
					if (err instanceof GmailHistoryExpiredError) {
						logWarn("Gmail historyId expired; sweeping recent 7 days", { trigger });
						const profile = await getGmailProfile(accessToken);
						nextHistoryId = profile.historyId;
						advanceHistoryCursor = true;
						const listRes = await listGmailMessages(accessToken, {
							q: buildBackfillQuery(7),
							maxResults: MAX_GMAIL_FETCHES_PER_RUN,
						});
						for (const stub of listRes.messages ?? []) {
							candidateIds.push(stub.id);
						}
					} else {
						throw err;
					}
				}
			}

			// Use remaining fetch capacity to continue initial historical backfill if incomplete.
			if (settings.backfill_completed === 0) {
				const uniqueHistorySoFar = [...new Set(candidateIds)];
				const alreadyProcessedHistory = await getProcessedEmailIds(env.DB, uniqueHistorySoFar);
				const unseenHistoryCount = uniqueHistorySoFar.filter(
					(id) => !alreadyProcessedHistory.has(id),
				).length;
				const remainingBackfillBudget = MAX_GMAIL_FETCHES_PER_RUN - unseenHistoryCount;

				if (remainingBackfillBudget > 0) {
					const query = buildBackfillQuery(settings.backfill_days);
					const listRes = await listGmailMessages(accessToken, {
						q: query,
						maxResults: remainingBackfillBudget,
						pageToken: settings.backfill_page_token,
					});

					for (const stub of listRes.messages ?? []) {
						candidateIds.push(stub.id);
					}

					if (listRes.nextPageToken) {
						await updateSettings(env.DB, {
							backfill_page_token: listRes.nextPageToken,
						});
					} else {
						backfillCompleted = true;
						await updateSettings(env.DB, {
							backfill_completed: 1,
							backfill_page_token: null,
						});
					}
				}
			}
		}

		const uniqueCandidateIds = [...new Set(candidateIds)];
		const alreadyProcessed = await getProcessedEmailIds(env.DB, uniqueCandidateIds);
		const newIds = uniqueCandidateIds
			.filter((id) => !alreadyProcessed.has(id))
			.slice(0, MAX_GMAIL_FETCHES_PER_RUN);

		discoveredMessages = newIds.length;

		for (const msgId of newIds) {
			const parsed = await fetchParsedGmailMessageOrSkipDeleted(
				env.DB,
				accessToken,
				settings.owner_email,
				{ id: msgId },
				settings.gmail_account_index ?? 0,
			);
			if (!parsed) {
				prefilterSkipped++;
				continue;
			}
			const prefilter = prefilterGmailMessage(parsed, {
				ignoredSenders: settings.ignored_senders,
			});

			if (!prefilter.processWithAi) {
				prefilterSkipped++;
				await upsertProcessedEmail(env.DB, {
					gmail_message_id: parsed.id,
					gmail_thread_id: parsed.threadId,
					direction: parsed.direction,
					email_date: parsed.emailDateIso,
					sender: parsed.from,
					subject: parsed.subject,
					disposition: prefilter.skipDisposition ?? "prefilter_skipped",
					raw_snippet: parsed.snippet,
					neurons_estimated: 0,
				});
			} else {
				parsedCache.set(parsed.id, parsed);
				await upsertProcessedEmail(env.DB, {
					gmail_message_id: parsed.id,
					gmail_thread_id: parsed.threadId,
					direction: parsed.direction,
					email_date: parsed.emailDateIso,
					sender: parsed.from,
					subject: parsed.subject,
					disposition: "pending_ai",
					raw_snippet: parsed.snippet,
					neurons_estimated: 0,
				});
			}
		}

		if (advanceHistoryCursor && nextHistoryId && nextHistoryId !== settings.gmail_history_id) {
			await updateSettings(env.DB, { gmail_history_id: nextHistoryId });
		}

		// Process queued pending_ai emails within the per-run cap and daily Neuron budget.
		const aiRuntime = await resolveEmailAiRuntime(env, settings);
		const dailySoftLimit = Number.parseInt(env.DAILY_NEURON_SOFT_LIMIT || "8500", 10) || 8500;
		const today = utcToday();
		const reconciledStart = aiRuntime.usesWorkersAi
			? await reconcileActualNeurons(env, settings, today, { force: true })
			: { usage: await getDailyNeuronUsage(env.DB, today), refreshed: false };
		let usage = reconciledStart.usage;
		let effectiveNeuronsToday = usage.actual_neurons ?? usage.estimated_neurons;

		const remainingFetchRoom = Math.max(2, MAX_GMAIL_FETCHES_PER_RUN - newIds.length);
		const pendingRows = await listPendingAiEmails(env.DB, maxAiPerRun);

		if (pendingRows.length > 0 && !aiRuntime.configured) {
			throw new Error(aiRuntime.configError || "Selected AI provider is not configured.");
		}

		let deferredFetches = 0;
		for (const pending of pendingRows) {
			if (aiRuntime.usesWorkersAi && effectiveNeuronsToday >= dailySoftLimit) {
				finalStatus = "partial_budget";
				logInfo("Pausing AI extraction at daily Neuron soft limit", {
					utcDate: today,
					actualNeurons: usage.actual_neurons,
					estimatedNeurons: usage.estimated_neurons,
					effectiveNeuronsToday,
					dailySoftLimit,
				});
				break;
			}

			let parsed = parsedCache.get(pending.gmail_message_id);
			if (!parsed) {
				if (deferredFetches >= remainingFetchRoom) {
					continue;
				}
				deferredFetches++;
				const fetched = await fetchParsedGmailMessageOrSkipDeleted(
					env.DB,
					accessToken,
					settings.owner_email,
					{
						id: pending.gmail_message_id,
						threadId: pending.gmail_thread_id,
						direction: pending.direction,
						emailDate: pending.email_date,
						sender: pending.sender,
						subject: pending.subject,
						snippet: pending.raw_snippet,
					},
					settings.gmail_account_index ?? 0,
				);
				if (!fetched) {
					continue;
				}
				parsed = fetched;
			}

			try {
				const aiRes = await extractJobEmailWithAi(aiRuntime.registry, parsed, {
					primaryModel: aiRuntime.primaryModel,
					fallbackModel: aiRuntime.fallbackModel,
				});

				await recordNeuronUsage(
					env.DB,
					today,
					aiRes.promptTokens,
					aiRes.completionTokens,
					aiRes.estimatedNeurons,
				);
				usage = {
					...usage,
					estimated_neurons: usage.estimated_neurons + aiRes.estimatedNeurons,
				};
				effectiveNeuronsToday += aiRes.estimatedNeurons;
				neuronsUsedRun += aiRes.estimatedNeurons;
				aiProcessed++;

				const outcome = await applyExtractionToTracker(env.DB, parsed, aiRes.extraction, {
					confidenceThreshold: settings.confidence_threshold ?? 0.7,
				});
				if (outcome.disposition === "applied_logged") applicationsLogged++;
				if (outcome.disposition === "needs_review") needsReviewAdded++;

				await upsertProcessedEmail(env.DB, {
					gmail_message_id: parsed.id,
					gmail_thread_id: parsed.threadId,
					direction: parsed.direction,
					email_date: parsed.emailDateIso,
					sender: parsed.from,
					subject: parsed.subject,
					disposition: outcome.disposition,
					application_id: outcome.applicationId,
					raw_snippet: parsed.snippet,
					neurons_estimated: aiRes.estimatedNeurons,
				});
			} catch (err) {
				if (isQuotaOrRateLimitError(err)) {
					finalStatus = "partial_budget";
					logWarn("Workers AI quota/rate limit reached; deferring pending queue", {
						messageId: parsed.id,
						error: err instanceof Error ? err.message : String(err),
					});
					break;
				}
				logError("AI extraction failed for email", err, { messageId: parsed.id });
				await upsertProcessedEmail(env.DB, {
					gmail_message_id: parsed.id,
					gmail_thread_id: parsed.threadId,
					direction: parsed.direction,
					email_date: parsed.emailDateIso,
					sender: parsed.from,
					subject: parsed.subject,
					disposition: "ai_error",
					raw_snippet: parsed.snippet,
					neurons_estimated: 0,
				});
			}
		}

		// Sync D1 -> Google Sheets if sheet not yet created, dirty rows exist, or items changed.
		const latestSettings = await getOrCreateSettings(env.DB, defaultBackfillDays);
		const dirtyApps = await listDirtyApplications(env.DB);
		if (
			!latestSettings.spreadsheet_id ||
			dirtyApps.length > 0 ||
			applicationsLogged > 0 ||
			needsReviewAdded > 0
		) {
			const sheetSync = await syncD1ToGoogleSheets(
				env.DB,
				accessToken,
				latestSettings.spreadsheet_id,
				latestSettings.spreadsheet_url,
			);
			spreadsheetUrl = sheetSync.spreadsheetUrl;
		}

		if (aiProcessed > 0 && aiRuntime.usesWorkersAi) {
			await reconcileActualNeurons(env, latestSettings, today, { force: true });
		}

		const remainingQueue = await listPendingAiEmails(env.DB, 1);
		logInfo("Completed EmailAi sync run", {
			trigger,
			finalStatus,
			discoveredMessages,
			prefilterSkipped,
			aiProcessed,
			applicationsLogged,
			needsReviewAdded,
			neuronsUsedRun: Number(neuronsUsedRun.toFixed(2)),
			backfillCompleted,
			hasMorePendingAi: remainingQueue.length > 0,
		});

		return {
			skipped: false,
			status: finalStatus,
			discoveredMessages,
			prefilterSkipped,
			aiProcessed,
			applicationsLogged,
			needsReviewAdded,
			neuronsUsedRun: Number(neuronsUsedRun.toFixed(2)),
			backfillCompleted,
			hasMorePendingAi: remainingQueue.length > 0,
			spreadsheetUrl,
		};
	} catch (err) {
		finalStatus = "error";
		errorMessage = err instanceof Error ? err.message : String(err);
		logError("EmailAi sync failed", err, { trigger });
		throw err;
	} finally {
		await releaseSyncLock(env.DB, finalStatus, errorMessage);
	}
}
