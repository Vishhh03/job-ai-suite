import {
	fetchActualCloudflareNeurons,
	reconcileActualNeurons,
	resolveCloudflareAnalyticsConfig,
} from "./ai/cloudflareAnalytics.ts";
import { encryptSecretValue } from "./auth/crypto.ts";
import {
	buildLogoutCookie,
	completeGoogleOAuth,
	getAuthConfigStatus,
	getAuthenticatedSession,
	getValidGoogleAccessToken,
	startGoogleOAuth,
} from "./auth/googleOAuth.ts";
import {
	deleteApplicationAndMarkNotJob,
	getDashboardStats,
	getOrCreateSettings,
	listApplications,
	listPendingNeedsReview,
	resolveNeedsReview,
	updateSettings,
	upsertActualNeuronUsage,
} from "./db/repository.ts";
import { ensureSchema } from "./db/schema.ts";
import { buildJobTrackerXlsx } from "./export/xlsx.ts";
import {
	createJobTrackerSpreadsheet,
	ensureSpreadsheetInitialized,
	extractSpreadsheetIdFromInput,
	syncD1ToGoogleSheets,
} from "./sheets/googleSheets.ts";
import { runEmailSync } from "./sync/engine.ts";
import { approveNeedsReviewItem } from "./tracker/reconcile.ts";
import { ApplicationStatusSchema } from "./types.ts";
import { renderDashboardPage, renderLoginPage } from "./ui/page.ts";
import { logError, logInfo } from "./utils/logger.ts";

function redirectWithNotice(origin: string, type: "ok" | "err" | "warn", text: string): Response {
	const url = new URL("/", origin);
	url.searchParams.set("noticeType", type);
	url.searchParams.set("notice", text);
	return Response.redirect(url.toString(), 303);
}

function parseNotice(url: URL): { type: "ok" | "err" | "warn"; text: string } | null {
	const text = url.searchParams.get("notice");
	const rawType = url.searchParams.get("noticeType");
	if (!text) return null;
	const type = rawType === "err" || rawType === "warn" ? rawType : "ok";
	return { type, text };
}

function getFormText(form: FormData, key: string, fallback = ""): string {
	const value = form.get(key);
	return typeof value === "string" ? value : fallback;
}

function isSameOriginPost(request: Request, url: URL): boolean {
	const origin = request.headers.get("Origin");
	if (origin) {
		return origin === url.origin;
	}
	const referer = request.headers.get("Referer");
	if (referer) {
		try {
			return new URL(referer).origin === url.origin;
		} catch {
			return false;
		}
	}
	return true;
}

function htmlResponse(html: string, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Frame-Options": "DENY",
			"X-Content-Type-Options": "nosniff",
			...headers,
		},
	});
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);

		try {
			if (url.pathname === "/health" && request.method === "GET") {
				return Response.json({ ok: true });
			}

			await ensureSchema(env.DB);
			const defaultBackfillDays = Number.parseInt(env.DEFAULT_BACKFILL_DAYS || "60", 10) || 60;
			const dailyNeuronSoftLimit =
				Number.parseInt(env.DAILY_NEURON_SOFT_LIMIT || "8500", 10) || 8500;
			const authConfig = getAuthConfigStatus(env);

			if (url.pathname === "/auth/google" && request.method === "GET") {
				if (!authConfig.configured) {
					return redirectWithNotice(
						url.origin,
						"err",
						`Missing configuration: ${authConfig.missing.join(", ")}`,
					);
				}
				const { redirectUrl, txCookie } = await startGoogleOAuth(request, env);
				return new Response(null, {
					status: 302,
					headers: {
						Location: redirectUrl,
						"Set-Cookie": txCookie,
						"Cache-Control": "no-store",
					},
				});
			}

			if (url.pathname === "/auth/callback" && request.method === "GET") {
				if (!authConfig.configured) {
					return redirectWithNotice(
						url.origin,
						"err",
						`Missing configuration: ${authConfig.missing.join(", ")}`,
					);
				}
				const result = await completeGoogleOAuth(request, env);
				const headers = new Headers({ "Cache-Control": "no-store" });
				headers.append("Set-Cookie", result.clearTxCookie);

				if (!result.ok) {
					const failUrl = new URL("/", url.origin);
					failUrl.searchParams.set("noticeType", "err");
					failUrl.searchParams.set("notice", result.error);
					headers.set("Location", failUrl.toString());
					return new Response(null, { status: 303, headers });
				}

				headers.append("Set-Cookie", result.sessionCookie);
				const okUrl = new URL("/", url.origin);
				okUrl.searchParams.set("noticeType", "ok");
				okUrl.searchParams.set("notice", "Google account connected.");
				headers.set("Location", okUrl.toString());
				return new Response(null, { status: 303, headers });
			}

			if (url.pathname === "/auth/logout" && request.method === "POST") {
				if (!isSameOriginPost(request, url)) {
					return new Response("Forbidden", { status: 403 });
				}
				return new Response(null, {
					status: 303,
					headers: {
						Location: "/",
						"Set-Cookie": buildLogoutCookie(request),
						"Cache-Control": "no-store",
					},
				});
			}

			const session = await getAuthenticatedSession(request, env);

			if (url.pathname === "/" && request.method === "GET") {
				const notice = parseNotice(url);
				if (!session) {
					return htmlResponse(
						renderLoginPage({
							configured: authConfig.configured,
							missingSecrets: authConfig.missing,
							callbackUrl: `${url.origin}/auth/callback`,
							notice,
						}),
					);
				}

				const todayUtc = new Date().toISOString().slice(0, 10);
				const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				const [cfConfig] = await Promise.all([
					resolveCloudflareAnalyticsConfig(env, settings),
					reconcileActualNeurons(env, settings, todayUtc),
				]);
				const [stats, applications, needsReview] = await Promise.all([
					getDashboardStats(env.DB, todayUtc),
					listApplications(env.DB),
					listPendingNeedsReview(env.DB),
				]);

				return htmlResponse(
					renderDashboardPage({
						userEmail: session.email,
						settings,
						stats,
						applications,
						needsReview,
						dailyNeuronSoftLimit,
						cfAccountId: settings.cf_account_id?.trim() || env.CLOUDFLARE_ACCOUNT_ID?.trim() || "",
						cfTokenSource: cfConfig?.source ?? null,
						notice,
					}),
				);
			}

			// All remaining routes require an authenticated owner session.
			if (!session) {
				if (url.pathname.startsWith("/api/")) {
					return Response.json({ error: "Unauthorized" }, { status: 401 });
				}
				return redirectWithNotice(url.origin, "warn", "Please sign in with Google first.");
			}

			if (request.method === "POST" && !isSameOriginPost(request, url)) {
				return new Response("Forbidden", { status: 403 });
			}

			if (url.pathname === "/api/status" && request.method === "GET") {
				const todayUtc = new Date().toISOString().slice(0, 10);
				const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				await reconcileActualNeurons(env, settings, todayUtc);
				const stats = await getDashboardStats(env.DB, todayUtc);
				return Response.json({
					ownerEmail: session.email,
					spreadsheetUrl: settings.spreadsheet_url,
					lastSyncAt: settings.last_sync_at,
					lastSyncStatus: settings.last_sync_status,
					lastSyncError: settings.last_sync_error,
					backfillDays: settings.backfill_days,
					backfillCompleted: settings.backfill_completed === 1,
					stats,
				});
			}

			if (url.pathname === "/export.xlsx" && request.method === "GET") {
				const [applications, needsReview] = await Promise.all([
					listApplications(env.DB),
					listPendingNeedsReview(env.DB),
				]);
				const xlsxBytes = buildJobTrackerXlsx(applications, needsReview);
				const filename = `job-applications-${new Date().toISOString().slice(0, 10)}.xlsx`;
				return new Response(new Uint8Array(xlsxBytes), {
					status: 200,
					headers: {
						"Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
						"Content-Disposition": `attachment; filename="${filename}"`,
						"Cache-Control": "no-store",
					},
				});
			}

			if (url.pathname === "/sync" && request.method === "POST") {
				const summary = await runEmailSync(env, "manual");
				if (request.headers.get("Accept")?.includes("application/json")) {
					return Response.json(summary);
				}
				if (summary.skipped) {
					return redirectWithNotice(url.origin, "warn", summary.reason || "Sync skipped.");
				}
				const msg = `Sync ${summary.status}: ${summary.discoveredMessages} fetched, ${summary.aiProcessed} AI-analyzed, ${summary.applicationsLogged} job updates${summary.hasMorePendingAi || !summary.backfillCompleted ? " (more queued — click Sync Now again or wait for next 15m schedule)" : ""}.`;
				return redirectWithNotice(
					url.origin,
					summary.status === "partial_budget" ? "warn" : "ok",
					msg,
				);
			}

			if (url.pathname === "/settings" && request.method === "POST") {
				const currentSettings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				const form = await request.formData();
				const action = getFormText(form, "action", "save");
				const rawDays = Number.parseInt(getFormText(form, "backfill_days"), 10);
				const backfillDays = Number.isFinite(rawDays)
					? Math.max(1, Math.min(3650, rawDays))
					: defaultBackfillDays;

				if (action === "save_cf_token") {
					const rawToken = getFormText(form, "cf_api_token").trim();
					const accountId =
						getFormText(form, "cf_account_id").trim() ||
						currentSettings.cf_account_id?.trim() ||
						env.CLOUDFLARE_ACCOUNT_ID?.trim() ||
						"";
					if (!accountId) {
						return redirectWithNotice(
							url.origin,
							"err",
							"Enter your Cloudflare Account ID (or configure CLOUDFLARE_ACCOUNT_ID).",
						);
					}
					if (!rawToken) {
						return redirectWithNotice(
							url.origin,
							"err",
							"Paste a Cloudflare API Token with Account Analytics: Read permission.",
						);
					}
					try {
						const todayUtc = new Date().toISOString().slice(0, 10);
						const snapshot = await fetchActualCloudflareNeurons(accountId, rawToken, todayUtc);
						const encryptedToken = await encryptSecretValue(rawToken, env.SESSION_SECRET);
						await updateSettings(env.DB, {
							cf_account_id: accountId,
							encrypted_cf_api_token: encryptedToken,
						});
						await upsertActualNeuronUsage(
							env.DB,
							todayUtc,
							snapshot.totalNeurons,
							snapshot.syncedAt,
						);
						return redirectWithNotice(
							url.origin,
							"ok",
							`Cloudflare Analytics connected. Actual usage today: ${snapshot.totalNeurons.toFixed(1)} Neurons.`,
						);
					} catch (cfErr) {
						return redirectWithNotice(
							url.origin,
							"err",
							`Cloudflare token check failed: ${cfErr instanceof Error ? cfErr.message : String(cfErr)}`,
						);
					}
				}

				if (action === "refresh_cf_neurons") {
					const todayUtc = new Date().toISOString().slice(0, 10);
					const reconciled = await reconcileActualNeurons(env, currentSettings, todayUtc, {
						force: true,
					});
					if (reconciled.error) {
						return redirectWithNotice(
							url.origin,
							"err",
							`Failed to refresh Cloudflare Neurons: ${reconciled.error}`,
						);
					}
					if (!reconciled.refreshed) {
						return redirectWithNotice(
							url.origin,
							"warn",
							"Connect a Cloudflare Analytics API token first.",
						);
					}
					return redirectWithNotice(
						url.origin,
						"ok",
						`Refreshed actual Cloudflare usage: ${(reconciled.usage.actual_neurons ?? 0).toFixed(1)} Neurons today.`,
					);
				}

				if (action === "clear_cf_token") {
					await updateSettings(env.DB, {
						cf_account_id: null,
						encrypted_cf_api_token: null,
					});
					return redirectWithNotice(url.origin, "ok", "Removed saved Cloudflare Analytics token.");
				}

				if (action === "create_sheet") {
					const accessToken = await getValidGoogleAccessToken(env);
					const created = await createJobTrackerSpreadsheet(accessToken);
					await updateSettings(env.DB, {
						spreadsheet_id: created.spreadsheetId,
						spreadsheet_url: created.spreadsheetUrl,
					});
					await syncD1ToGoogleSheets(
						env.DB,
						accessToken,
						created.spreadsheetId,
						created.spreadsheetUrl,
					);
					return redirectWithNotice(url.origin, "ok", "Created and synced new Google Sheet.");
				}

				if (action === "rerun_backfill") {
					await updateSettings(env.DB, {
						backfill_days: backfillDays,
						backfill_completed: 0,
						backfill_page_token: null,
					});
					return redirectWithNotice(
						url.origin,
						"ok",
						`Backfill reset for the last ${backfillDays} days. Click Sync Now to run.`,
					);
				}

				const spreadsheetInput = getFormText(form, "spreadsheet_input").trim();
				if (spreadsheetInput) {
					const sheetId = extractSpreadsheetIdFromInput(spreadsheetInput);
					if (!sheetId) {
						return redirectWithNotice(url.origin, "err", "Invalid Google Sheet URL or ID.");
					}
					const accessToken = await getValidGoogleAccessToken(env);
					const ensured = await ensureSpreadsheetInitialized(accessToken, sheetId);
					await updateSettings(env.DB, {
						backfill_days: backfillDays,
						spreadsheet_id: ensured.spreadsheetId,
						spreadsheet_url: ensured.spreadsheetUrl,
					});
					await syncD1ToGoogleSheets(
						env.DB,
						accessToken,
						ensured.spreadsheetId,
						ensured.spreadsheetUrl,
					);
					return redirectWithNotice(url.origin, "ok", "Connected and synced Google Sheet.");
				}

				await updateSettings(env.DB, {
					backfill_days: backfillDays,
				});
				return redirectWithNotice(
					url.origin,
					"ok",
					`Saved settings (backfill window: ${backfillDays} days; current sheet unchanged).`,
				);
			}

			const reviewMatch = /^\/review\/([a-zA-Z0-9_-]+)\/(approve|dismiss)$/.exec(url.pathname);
			if (reviewMatch && request.method === "POST") {
				const [, reviewId, action] = reviewMatch;
				const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);

				if (action === "dismiss") {
					await resolveNeedsReview(env.DB, reviewId, "dismissed", null);
				} else {
					const form = await request.formData();
					const company = getFormText(form, "company").trim();
					const role = getFormText(form, "role").trim();
					const statusParsed = ApplicationStatusSchema.safeParse(getFormText(form, "status"));
					if (!company || !role || !statusParsed.success) {
						return redirectWithNotice(
							url.origin,
							"err",
							"Company, Role, and valid Status are required to approve.",
						);
					}
					const approved = await approveNeedsReviewItem(env.DB, reviewId, {
						company,
						role,
						status: statusParsed.data,
					});
					if (!approved) {
						return redirectWithNotice(
							url.origin,
							"warn",
							"Review item was already resolved or not found.",
						);
					}
				}

				if (settings.encrypted_refresh_token && settings.spreadsheet_id) {
					try {
						const accessToken = await getValidGoogleAccessToken(env);
						await syncD1ToGoogleSheets(
							env.DB,
							accessToken,
							settings.spreadsheet_id,
							settings.spreadsheet_url,
						);
					} catch (syncErr) {
						logError("Failed to refresh Google Sheet after review action", syncErr, {
							reviewId,
							action,
						});
					}
				}

				return redirectWithNotice(
					url.origin,
					"ok",
					action === "approve" ? "Approved and added to tracker." : "Dismissed review item.",
				);
			}

			const deleteAppMatch = /^\/applications\/([a-zA-Z0-9_-]+)\/delete$/.exec(url.pathname);
			if (deleteAppMatch && request.method === "POST") {
				const [, appId] = deleteAppMatch;
				const deleted = await deleteApplicationAndMarkNotJob(env.DB, appId);
				if (!deleted) {
					return redirectWithNotice(url.origin, "warn", "Application not found.");
				}
				const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				if (settings.encrypted_refresh_token && settings.spreadsheet_id) {
					try {
						const accessToken = await getValidGoogleAccessToken(env);
						await syncD1ToGoogleSheets(
							env.DB,
							accessToken,
							settings.spreadsheet_id,
							settings.spreadsheet_url,
						);
					} catch (syncErr) {
						logError("Failed to refresh Google Sheet after application removal", syncErr, {
							appId,
						});
					}
				}
				return redirectWithNotice(
					url.origin,
					"ok",
					"Removed false-positive entry from tracker and Google Sheet.",
				);
			}

			return new Response("Not Found", { status: 404 });
		} catch (error) {
			logError("Unhandled Worker fetch error", error, {
				method: request.method,
				path: url.pathname,
			});
			return Response.json(
				{ error: error instanceof Error ? error.message : "Internal server error" },
				{ status: 500 },
			);
		}
	},

	async scheduled(controller: ScheduledController, env: Env): Promise<void> {
		try {
			logInfo("Scheduled sync triggered", {
				cron: controller.cron,
				scheduledTime: new Date(controller.scheduledTime).toISOString(),
			});
			await runEmailSync(env, "cron");
		} catch (error) {
			logError("Scheduled sync failed", error, { cron: controller.cron });
		}
	},
} satisfies ExportedHandler<Env>;
