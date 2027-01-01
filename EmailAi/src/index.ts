import {
	fetchActualCloudflareNeurons,
	reconcileActualNeurons,
	resolveCloudflareAnalyticsConfig,
} from "./ai/cloudflareAnalytics.ts";
import { resolveEmailAiRuntime, resolveProviderApiKey } from "./ai/providers.ts";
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
	getApplicationById,
	getDashboardStats,
	getOrCreateSettings,
	listApplications,
	listPendingNeedsReview,
	resolveNeedsReview,
	updateApplication,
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
import {
	approveNeedsReviewItem,
	createOrUpdateManualApplication,
	normalizeCompany,
	normalizeRole,
} from "./tracker/reconcile.ts";
import {
	AiProviderIdSchema,
	ApplicationStatusSchema,
	type ApplicationRow,
} from "./types.ts";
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

function isSafeHttpUrl(raw: string): boolean {
	try {
		const parsed = new URL(raw);
		return parsed.protocol === "https:" || parsed.protocol === "http:";
	} catch {
		return false;
	}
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
			"Referrer-Policy": "strict-origin-when-cross-origin",
			"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
			...headers,
		},
	});
}

function filterApplicationsForExport(
	applications: ApplicationRow[],
	statusParam: string | null,
	queryParam: string | null,
): ApplicationRow[] {
	const statusFilter = (statusParam || "ALL").trim();
	const q = (queryParam || "").trim().toLowerCase();
	if (statusFilter === "ALL" && !q) {
		return applications;
	}
	return applications.filter((app) => {
		const statusOk =
			statusFilter === "ALL" ||
			(statusFilter === "ACTIVE"
				? app.status !== "Rejected" && app.status !== "Withdrawn"
				: app.status === statusFilter);
		if (!statusOk) return false;
		if (!q) return true;
		const hay = [
			app.company,
			app.role,
			app.status,
			app.source_ats ?? "",
			app.location ?? "",
			app.contact ?? "",
			app.ai_summary ?? "",
			app.user_notes ?? "",
		]
			.join(" ")
			.toLowerCase();
		return hay.includes(q);
	});
}

async function trySyncConfiguredSheet(
	env: Env,
	spreadsheetId: string | null,
	spreadsheetUrl: string | null,
	context: Record<string, unknown>,
): Promise<void> {
	if (!spreadsheetId) return;
	try {
		const accessToken = await getValidGoogleAccessToken(env);
		await syncD1ToGoogleSheets(env.DB, accessToken, spreadsheetId, spreadsheetUrl);
	} catch (syncErr) {
		logError("Failed to refresh Google Sheet after tracker mutation", syncErr, context);
	}
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);

		try {
			if ((url.pathname === "/" || url.pathname === "/health") && request.method === "HEAD") {
				return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
			}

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
				const aiRuntime = await resolveEmailAiRuntime(env, settings);
				const [cfConfig] = await Promise.all([
					resolveCloudflareAnalyticsConfig(env, settings),
					aiRuntime.usesWorkersAi
						? reconcileActualNeurons(env, settings, todayUtc)
						: Promise.resolve(undefined),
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
						aiProvider: aiRuntime.providerId,
						aiBaseUrl: aiRuntime.baseUrl ?? "",
						aiPrimaryModel: aiRuntime.primaryModel,
						aiFallbackModel: aiRuntime.fallbackModel,
						aiKeySource: aiRuntime.keySource,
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
				const aiRuntime = await resolveEmailAiRuntime(env, settings);
				if (aiRuntime.usesWorkersAi) {
					await reconcileActualNeurons(env, settings, todayUtc);
				}
				const stats = await getDashboardStats(env.DB, todayUtc);
				return Response.json({
					ownerEmail: session.email,
					spreadsheetUrl: settings.spreadsheet_url,
					lastSyncAt: settings.last_sync_at,
					lastSyncStatus: settings.last_sync_status,
					lastSyncError: settings.last_sync_error,
					backfillDays: settings.backfill_days,
					backfillCompleted: settings.backfill_completed === 1,
					gmailAccountIndex: settings.gmail_account_index ?? 0,
					confidenceThreshold: settings.confidence_threshold ?? 0.7,
					aiProvider: aiRuntime.providerId,
					aiPrimaryModel: aiRuntime.primaryModel,
					aiFallbackModel: aiRuntime.fallbackModel,
					aiKeySource: aiRuntime.keySource,
					stats,
				});
			}

			if (url.pathname === "/export.xlsx" && request.method === "GET") {
				const [applications, needsReview] = await Promise.all([
					listApplications(env.DB),
					listPendingNeedsReview(env.DB),
				]);
				const filteredApps = filterApplicationsForExport(
					applications,
					url.searchParams.get("status"),
					url.searchParams.get("q"),
				);
				const xlsxBytes = buildJobTrackerXlsx(filteredApps, needsReview);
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

			if (url.pathname === "/applications" && request.method === "POST") {
				const form = await request.formData();
				const company = getFormText(form, "company").trim();
				const role = getFormText(form, "role").trim();
				const statusParsed = ApplicationStatusSchema.safeParse(
					getFormText(form, "status", "Applied").trim(),
				);
				if (!company || !role || !statusParsed.success) {
					return redirectWithNotice(
						url.origin,
						"err",
						"Company, Role, and a valid Status are required to add an application.",
					);
				}
				const created = await createOrUpdateManualApplication(env.DB, {
					company,
					role,
					status: statusParsed.data,
					appliedDate: getFormText(form, "applied_date").trim() || null,
					sourceAts: getFormText(form, "source_ats").trim().slice(0, 80) || null,
					location: getFormText(form, "location").trim().slice(0, 120) || null,
					contact: getFormText(form, "contact").trim().slice(0, 160) || null,
					summary: getFormText(form, "ai_summary").trim().slice(0, 300) || null,
					userNotes: getFormText(form, "user_notes").trim().slice(0, 1000) || null,
				});

				const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				if (settings.encrypted_refresh_token && settings.spreadsheet_id) {
					await trySyncConfiguredSheet(env, settings.spreadsheet_id, settings.spreadsheet_url, {
						applicationId: created.applicationId,
						action: "manual_add",
					});
				}

				return redirectWithNotice(
					url.origin,
					"ok",
					created.updatedExisting
						? `Updated existing ${company} — ${role} entry.`
						: `Added ${company} — ${role} to tracker.`,
				);
			}

			const updateAppMatch = /^\/applications\/([a-zA-Z0-9_-]+)\/update$/.exec(url.pathname);
			if (updateAppMatch && request.method === "POST") {
				const [, appId] = updateAppMatch;
				const existing = await getApplicationById(env.DB, appId);
				if (!existing) {
					return redirectWithNotice(url.origin, "warn", "Application not found.");
				}

				const form = await request.formData();
				const company = getFormText(form, "company", existing.company).trim() || existing.company;
				const role = getFormText(form, "role", existing.role).trim() || existing.role;
				const statusParsed = ApplicationStatusSchema.safeParse(
					getFormText(form, "status", existing.status).trim(),
				);
				if (!statusParsed.success) {
					return redirectWithNotice(url.origin, "err", "Invalid application status.");
				}

				const location = getFormText(form, "location").trim().slice(0, 120) || null;
				const sourceAts = getFormText(form, "source_ats").trim().slice(0, 80) || null;
				const userNotes = getFormText(form, "user_notes").trim().slice(0, 1000) || null;
				const todayYmd = new Date().toISOString().slice(0, 10);

				await updateApplication(env.DB, appId, {
					company,
					normalized_company: normalizeCompany(company),
					role,
					normalized_role: normalizeRole(role),
					status: statusParsed.data,
					location,
					source_ats: sourceAts,
					user_notes: userNotes,
					last_updated: statusParsed.data !== existing.status ? todayYmd : existing.last_updated,
				});

				const settings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				if (settings.encrypted_refresh_token && settings.spreadsheet_id) {
					await trySyncConfiguredSheet(env, settings.spreadsheet_id, settings.spreadsheet_url, {
						appId,
						action: "manual_update",
					});
				}

				return redirectWithNotice(url.origin, "ok", `Saved changes for ${company} — ${role}.`);
			}

			if (url.pathname === "/settings" && request.method === "POST") {
				const currentSettings = await getOrCreateSettings(env.DB, defaultBackfillDays);
				const form = await request.formData();
				const action = getFormText(form, "action", "save");
				const rawDays = Number.parseInt(getFormText(form, "backfill_days"), 10);
				const backfillDays = Number.isFinite(rawDays)
					? Math.max(1, Math.min(3650, rawDays))
					: defaultBackfillDays;

				if (action === "save_ai_provider") {
					const rawProvider = getFormText(form, "ai_provider", "workers-ai").trim().toLowerCase();
					const providerParsed = AiProviderIdSchema.safeParse(rawProvider);
					if (!providerParsed.success) {
						return redirectWithNotice(url.origin, "err", "Unsupported AI provider selected.");
					}
					const provider = providerParsed.data;
					const rawBaseUrl = getFormText(form, "ai_base_url").trim().slice(0, 300);
					if (rawBaseUrl && !isSafeHttpUrl(rawBaseUrl)) {
						return redirectWithNotice(
							url.origin,
							"err",
							"AI Base URL must start with http:// or https://.",
						);
					}
					const effectiveBaseUrl = rawBaseUrl || env.AI_BASE_URL?.trim() || "";
					if (provider === "openai-compatible" && !effectiveBaseUrl) {
						return redirectWithNotice(
							url.origin,
							"err",
							"OpenAI-Compatible provider requires a Base URL.",
						);
					}

					const rawKey = getFormText(form, "ai_api_key").trim();
					const encryptedKey = rawKey
						? await encryptSecretValue(rawKey, env.SESSION_SECRET)
						: currentSettings.encrypted_ai_api_key;
					const resolvedKey = await resolveProviderApiKey(provider, env, {
						...currentSettings,
						encrypted_ai_api_key: encryptedKey,
					});
					if (
						(provider === "gemini" || provider === "openai" || provider === "anthropic") &&
						!resolvedKey.apiKey
					) {
						return redirectWithNotice(
							url.origin,
							"err",
							`Provide an API key for ${provider} (or configure its Worker secret).`,
						);
					}

					const primaryModel = getFormText(form, "ai_primary_model").trim().slice(0, 160) || null;
					const fallbackModel = getFormText(form, "ai_fallback_model").trim().slice(0, 160) || null;
					await updateSettings(env.DB, {
						ai_provider: provider,
						ai_base_url: rawBaseUrl || null,
						encrypted_ai_api_key: encryptedKey ?? null,
						ai_primary_model: primaryModel,
						ai_fallback_model: fallbackModel,
					});
					return redirectWithNotice(
						url.origin,
						"ok",
						`Saved AI provider (${provider}${primaryModel ? ` · ${primaryModel}` : ""}).`,
					);
				}

				if (action === "clear_ai_api_key") {
					const activeProvider = AiProviderIdSchema.safeParse(currentSettings.ai_provider);
					const nextEnvCheck = activeProvider.success
						? await resolveProviderApiKey(activeProvider.data, env, {
								...currentSettings,
								encrypted_ai_api_key: null,
							})
						: { apiKey: "" };
					const resetToWorkers =
						currentSettings.ai_provider !== "workers-ai" &&
						currentSettings.ai_provider !== "openai-compatible" &&
						!nextEnvCheck.apiKey;
					await updateSettings(env.DB, {
						encrypted_ai_api_key: null,
						...(resetToWorkers ? { ai_provider: "workers-ai" } : {}),
					});
					return redirectWithNotice(
						url.origin,
						"ok",
						resetToWorkers
							? "Removed stored AI API key and switched back to Cloudflare Workers AI."
							: "Removed stored AI API key.",
					);
				}

				if (action === "save_customization") {
					const rawAcctIdx = Number.parseInt(getFormText(form, "gmail_account_index", "0"), 10);
					const gmailAccountIndex = Number.isFinite(rawAcctIdx)
						? Math.max(0, Math.min(9, rawAcctIdx))
						: 0;
					const rawConf = Number.parseFloat(getFormText(form, "confidence_threshold", "0.7"));
					const confidenceThreshold = Number.isFinite(rawConf)
						? Number(Math.max(0.5, Math.min(0.95, rawConf)).toFixed(2))
						: 0.7;
					const ignoredSenders = getFormText(form, "ignored_senders").trim().slice(0, 2000) || null;

					await updateSettings(env.DB, {
						gmail_account_index: gmailAccountIndex,
						confidence_threshold: confidenceThreshold,
						ignored_senders: ignoredSenders,
					});
					return redirectWithNotice(
						url.origin,
						"ok",
						`Saved customization (Gmail u/${gmailAccountIndex}, confidence >= ${Math.round(confidenceThreshold * 100)}%).`,
					);
				}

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
					await trySyncConfiguredSheet(env, settings.spreadsheet_id, settings.spreadsheet_url, {
						reviewId,
						action,
					});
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
					await trySyncConfiguredSheet(env, settings.spreadsheet_id, settings.spreadsheet_url, {
						appId,
					});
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
			return Response.json({ error: "Internal server error" }, { status: 500 });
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
