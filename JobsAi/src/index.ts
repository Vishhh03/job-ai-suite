import {
	fetchActualCloudflareNeurons,
	reconcileActualNeurons,
	resolveCloudflareAnalyticsConfig,
} from "./ai/cloudflareAnalytics.ts";
import { resolveJobsAiRuntime, resolveProviderApiKey, type AiKeySource } from "./ai/providers.ts";
import { encryptSecretValue } from "./auth/crypto.ts";
import {
	buildLogoutCookie,
	completeGoogleOAuth,
	getAuthConfigStatus,
	getAuthenticatedSession,
	startGoogleOAuth,
} from "./auth/googleOAuth.ts";
import {
	createSource,
	deleteSource,
	getDashboardMetrics,
	getOrCreateSettings,
	listJobs,
	listRecentScrapeRuns,
	listSources,
	toggleSourceEnabled,
	updateJobStatus,
	updateSettings,
	upsertActualNeuronUsage,
} from "./db/repository.ts";
import { ensureSchema } from "./db/schema.ts";
import { buildJobsExportXlsx } from "./export/xlsx.ts";
import { syncAppliedFromEmailAi } from "./sync/emailAiSync.ts";
import { triggerScrapeRun } from "./sync/orchestrator.ts";
import {
	AdapterTypeSchema,
	AiProviderIdSchema,
	JobStatusSchema,
	type BuiltinAiProviderId,
	type JobRow,
} from "./types.ts";
import { renderJobsBoardPage } from "./ui/page.ts";
import { logError, logInfo } from "./utils/logger.ts";

export { ScrapeWorkflow } from "./workflow.ts";

const ALLOWED_DEFAULT_REGIONS = new Set([
	"INDIA_REMOTE",
	"ALL",
	"India",
	"Remote",
	"Europe",
	"APAC",
	"US",
	"Global",
]);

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
	if (origin) return origin === url.origin;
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

function htmlResponse(html: string, status = 200, cacheControl = "no-store"): Response {
	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": cacheControl,
			"X-Frame-Options": "DENY",
			"X-Content-Type-Options": "nosniff",
			"Referrer-Policy": "strict-origin-when-cross-origin",
			"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
		},
	});
}

function isSafeHttpUrl(raw: string): boolean {
	try {
		const parsed = new URL(raw);
		return parsed.protocol === "https:" || parsed.protocol === "http:";
	} catch {
		return false;
	}
}

function filterJobsBySearchParams(allJobs: JobRow[], searchParams: URLSearchParams): JobRow[] {
	const regionParam = searchParams.get("region") || "ALL";
	const categoryParam = searchParams.get("category") || "ALL";
	const sourceParam = searchParams.get("sourceId") || "ALL";
	const includeStretch = searchParams.get("includeStretch") !== "0";
	const q = (searchParams.get("q") || "").trim().toLowerCase();

	return allJobs.filter((j) => {
		if (regionParam === "INDIA_REMOTE" && j.is_india_or_remote !== 1) return false;
		if (regionParam !== "ALL" && regionParam !== "INDIA_REMOTE" && j.region_tag !== regionParam) {
			return false;
		}
		if (!includeStretch && j.is_stretch === 1) return false;
		if (categoryParam !== "ALL" && j.role_category !== categoryParam) return false;
		if (sourceParam !== "ALL" && j.source_id !== sourceParam) return false;
		if (q) {
			const hay =
				`${j.company} ${j.title} ${j.location} ${j.tech_stack_json} ${j.ai_summary}`.toLowerCase();
			if (!hay.includes(q)) return false;
		}
		return true;
	});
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
			const dailyNeuronSoftLimit =
				Number.parseInt(env.DAILY_NEURON_SOFT_LIMIT || "5500", 10) || 5500;
			const dailyBrowserMsSoftLimit =
				Number.parseInt(env.DAILY_BROWSER_MS_SOFT_LIMIT || "480000", 10) || 480_000;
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
				okUrl.searchParams.set("notice", "Admin signed in.");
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
				const todayUtc = new Date().toISOString().slice(0, 10);
				const settings = await getOrCreateSettings(env.DB);
				const excludeUs = settings.strict_india_eligibility !== 0;
				let cfConfigSource: "env" | "settings" | null = null;
				let aiProvider: BuiltinAiProviderId = "workers-ai";
				let aiBaseUrl = "";
				let aiDecisionModel = "";
				let aiExtractModel = "";
				let aiFallbackModel = "";
				let aiKeySource: AiKeySource = "none";
				if (session) {
					const aiRuntime = await resolveJobsAiRuntime(env, settings);
					aiProvider = aiRuntime.providerId;
					aiBaseUrl = aiRuntime.baseUrl ?? "";
					aiDecisionModel = aiRuntime.decisionModel;
					aiExtractModel = aiRuntime.extractModel;
					aiFallbackModel = aiRuntime.fallbackModel;
					aiKeySource = aiRuntime.keySource;
					const [cfConfig] = await Promise.all([
						resolveCloudflareAnalyticsConfig(env, settings),
						aiRuntime.usesWorkersAi
							? reconcileActualNeurons(env, settings, todayUtc)
							: Promise.resolve(undefined),
						syncAppliedFromEmailAi(env.DB, env.EMAILAI_DB).catch(() => undefined),
					]);
					cfConfigSource = cfConfig?.source ?? null;
				}

				const [metrics, jobs, sources, recentRuns] = await Promise.all([
					getDashboardMetrics(env.DB, todayUtc, { excludeUs }),
					listJobs(env.DB, { includeApplied: true, excludeUs }),
					listSources(env.DB, !session),
					session ? listRecentScrapeRuns(env.DB, 8) : Promise.resolve([]),
				]);

				return htmlResponse(
					renderJobsBoardPage({
						isAdmin: Boolean(session),
						adminEmail: session?.email ?? null,
						authConfigured: authConfig.configured,
						settings,
						metrics,
						jobs,
						sources,
						recentRuns,
						dailyNeuronSoftLimit,
						dailyBrowserMsSoftLimit,
						cfAccountId: session
							? settings.cf_account_id?.trim() || env.CLOUDFLARE_ACCOUNT_ID?.trim() || ""
							: "",
						cfTokenSource: cfConfigSource,
						aiProvider,
						aiBaseUrl,
						aiDecisionModel,
						aiExtractModel,
						aiFallbackModel,
						aiKeySource,
						notice,
					}),
					200,
					"no-store",
				);
			}

			if (url.pathname === "/api/jobs" && request.method === "GET") {
				const settings = await getOrCreateSettings(env.DB);
				const excludeUs = settings.strict_india_eligibility !== 0;
				const includeApplied = url.searchParams.get("includeApplied") === "1";

				const allJobs = await listJobs(env.DB, { includeApplied, excludeUs });
				const filtered = filterJobsBySearchParams(allJobs, url.searchParams);

				return Response.json({
					count: filtered.length,
					jobs: filtered.map((j) => ({
						id: j.id,
						company: j.company,
						title: j.title,
						roleCategory: j.role_category,
						experienceLabel: j.experience_label,
						expMinYears: j.exp_min_years,
						expMaxYears: j.exp_max_years,
						isStretch: j.is_stretch === 1,
						location: j.location,
						regionTag: j.region_tag,
						isIndiaOrRemote: j.is_india_or_remote === 1,
						workMode: j.work_mode,
						status: j.status,
						techStack: JSON.parse(j.tech_stack_json || "[]"),
						salary: j.salary_text,
						summary: j.ai_summary,
						evidenceQuote: j.evidence_quote,
						source: j.source_name,
						applyUrl: j.apply_url,
						jobUrl: j.job_url,
						postedAt: j.posted_at ?? j.first_seen_at,
					})),
				});
			}

			if (url.pathname === "/export.xlsx" && request.method === "GET") {
				const settings = await getOrCreateSettings(env.DB);
				const excludeUs = settings.strict_india_eligibility !== 0;
				const includeApplied = url.searchParams.get("includeApplied") === "1";
				const allJobs = await listJobs(env.DB, { includeApplied, excludeUs });
				const jobs = filterJobsBySearchParams(allJobs, url.searchParams);
				const bytes = buildJobsExportXlsx(jobs);
				const filename = `jobsai-openings-${new Date().toISOString().slice(0, 10)}.xlsx`;
				return new Response(new Uint8Array(bytes), {
					status: 200,
					headers: {
						"Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
						"Content-Disposition": `attachment; filename="${filename}"`,
						"Cache-Control": "no-store",
					},
				});
			}

			// All remaining routes require authenticated admin session.
			if (!session) {
				if (url.pathname.startsWith("/api/")) {
					return Response.json({ error: "Unauthorized" }, { status: 401 });
				}
				return redirectWithNotice(url.origin, "warn", "Admin sign-in required.");
			}

			if (request.method === "POST" && !isSameOriginPost(request, url)) {
				return new Response("Forbidden", { status: 403 });
			}

			if (url.pathname === "/api/admin/status" && request.method === "GET") {
				const todayUtc = new Date().toISOString().slice(0, 10);
				const settings = await getOrCreateSettings(env.DB);
				const aiRuntime = await resolveJobsAiRuntime(env, settings);
				const excludeUs = settings.strict_india_eligibility !== 0;
				if (aiRuntime.usesWorkersAi) {
					await reconcileActualNeurons(env, settings, todayUtc);
				}
				const [metrics, runs] = await Promise.all([
					getDashboardMetrics(env.DB, todayUtc, { excludeUs }),
					listRecentScrapeRuns(env.DB, 5),
				]);
				return Response.json({
					adminEmail: session.email,
					lastRunAt: settings.last_run_at,
					lastRunStatus: settings.last_run_status,
					lastRunError: settings.last_run_error,
					activeWorkflowId: settings.active_workflow_id,
					maxExpYears: settings.max_exp_years ?? 3,
					strictIndiaEligibility: settings.strict_india_eligibility !== 0,
					defaultRegionFilter: settings.default_region_filter,
					includeStretchByDefault: settings.include_stretch_by_default !== 0,
					aiProvider: aiRuntime.providerId,
					aiDecisionModel: aiRuntime.decisionModel,
					aiExtractModel: aiRuntime.extractModel,
					aiFallbackModel: aiRuntime.fallbackModel,
					aiKeySource: aiRuntime.keySource,
					metrics,
					recentRuns: runs,
				});
			}

			if (url.pathname === "/scrape" && request.method === "POST") {
				let sourceId: string | undefined;
				const contentType = request.headers.get("Content-Type") || "";
				if (
					contentType.includes("application/x-www-form-urlencoded") ||
					contentType.includes("multipart/form-data")
				) {
					const form = await request.formData();
					sourceId = getFormText(form, "source_id").trim() || undefined;
				}
				const triggered = await triggerScrapeRun(env, {
					trigger: "manual",
					forceAll: true,
					sourceId,
				});
				if (request.headers.get("Accept")?.includes("application/json")) {
					return Response.json(triggered);
				}
				return redirectWithNotice(
					url.origin,
					triggered.started ? "ok" : "warn",
					triggered.started
						? `Scrape workflow started (${triggered.workflowId}). Refresh shortly for new openings.`
						: triggered.reason || "Scrape already active.",
				);
			}

			if (url.pathname === "/admin/sync-applied" && request.method === "POST") {
				const syncRes = await syncAppliedFromEmailAi(env.DB, env.EMAILAI_DB);
				const summary =
					syncRes.markedApplied > 0
						? `Synced from EmailAi: marked ${syncRes.markedApplied} matching role(s) as applied.`
						: `Checked ${syncRes.checkedApps} EmailAi application(s): no new active matches.`;
				return redirectWithNotice(url.origin, "ok", summary);
			}

			if (url.pathname === "/admin/sources" && request.method === "POST") {
				const form = await request.formData();
				const name = getFormText(form, "name").trim();
				const company = getFormText(form, "company").trim() || null;
				const adapterParsed = AdapterTypeSchema.safeParse(getFormText(form, "adapter_type").trim());
				const sourceUrl = getFormText(form, "source_url").trim();
				const careersHome = getFormText(form, "careers_home").trim();
				const rawIntervalHours = Number.parseInt(getFormText(form, "crawl_interval_hours"), 10);

				if (!name || !adapterParsed.success || !isSafeHttpUrl(sourceUrl)) {
					return redirectWithNotice(
						url.origin,
						"err",
						"Provide a valid source name, adapter type, and http/https URL.",
					);
				}
				if (careersHome && !isSafeHttpUrl(careersHome)) {
					return redirectWithNotice(url.origin, "err", "Career Page URL must be http/https.");
				}

				const crawlIntervalMinutes = Number.isFinite(rawIntervalHours)
					? Math.max(60, Math.min(10080, rawIntervalHours * 60))
					: 1380;
				const configJson = careersHome ? JSON.stringify({ careersHome }) : null;

				const id = `custom_${crypto.randomUUID().slice(0, 10)}`;
				await createSource(env.DB, {
					id,
					name,
					company,
					adapter_type: adapterParsed.data,
					source_url: sourceUrl,
					config_json: configJson,
					crawl_interval_minutes: crawlIntervalMinutes,
				});
				return redirectWithNotice(url.origin, "ok", `Added source "${name}".`);
			}

			const toggleMatch = /^\/admin\/sources\/([a-zA-Z0-9_-]+)\/toggle$/.exec(url.pathname);
			if (toggleMatch && request.method === "POST") {
				const updated = await toggleSourceEnabled(env.DB, toggleMatch[1]);
				return redirectWithNotice(
					url.origin,
					updated ? "ok" : "warn",
					updated ? "Updated source status." : "Source not found.",
				);
			}

			const deleteSrcMatch = /^\/admin\/sources\/([a-zA-Z0-9_-]+)\/delete$/.exec(url.pathname);
			if (deleteSrcMatch && request.method === "POST") {
				const srcId = deleteSrcMatch[1];
				if (srcId.startsWith("src_")) {
					return redirectWithNotice(
						url.origin,
						"warn",
						"Built-in sources can be paused instead of deleted.",
					);
				}
				const deleted = await deleteSource(env.DB, srcId);
				return redirectWithNotice(
					url.origin,
					deleted ? "ok" : "warn",
					deleted ? "Deleted custom source." : "Source not found.",
				);
			}

			const jobStatusMatch = /^\/admin\/jobs\/([a-zA-Z0-9_-]+)\/status$/.exec(url.pathname);
			if (jobStatusMatch && request.method === "POST") {
				const form = await request.formData();
				const parsed = JobStatusSchema.safeParse(getFormText(form, "status").trim());
				if (!parsed.success) {
					return redirectWithNotice(url.origin, "err", "Invalid job status.");
				}
				const ok = await updateJobStatus(env.DB, jobStatusMatch[1], parsed.data);
				return redirectWithNotice(
					url.origin,
					ok ? "ok" : "warn",
					ok ? `Marked job as ${parsed.data}.` : "Job not found.",
				);
			}

			if (url.pathname === "/admin/settings" && request.method === "POST") {
				const settings = await getOrCreateSettings(env.DB);
				const form = await request.formData();
				const action = getFormText(form, "action", "save");

				if (action === "save_preferences") {
					const rawMaxExp = Number.parseInt(getFormText(form, "max_exp_years", "3"), 10);
					const maxExpYears = Number.isFinite(rawMaxExp) ? Math.max(1, Math.min(15, rawMaxExp)) : 3;
					const strictIndia = getFormText(form, "strict_india_eligibility", "1") !== "0" ? 1 : 0;
					const rawDefaultRegion = getFormText(
						form,
						"default_region_filter",
						"INDIA_REMOTE",
					).trim();
					const defaultRegionFilter = ALLOWED_DEFAULT_REGIONS.has(rawDefaultRegion)
						? rawDefaultRegion
						: "INDIA_REMOTE";
					const includeStretch =
						getFormText(form, "include_stretch_by_default", "1") !== "0" ? 1 : 0;

					await updateSettings(env.DB, {
						max_exp_years: maxExpYears,
						strict_india_eligibility: strictIndia,
						default_region_filter: defaultRegionFilter,
						include_stretch_by_default: includeStretch,
					});
					return redirectWithNotice(
						url.origin,
						"ok",
						`Saved candidate profile (< ${maxExpYears} yrs, ${strictIndia ? "India + Eligible Remote" : "All Regions"}, default view: ${defaultRegionFilter}).`,
					);
				}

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
						: settings.encrypted_ai_api_key;
					const resolvedKey = await resolveProviderApiKey(provider, env, {
						...settings,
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

					const decisionModel = getFormText(form, "ai_decision_model").trim().slice(0, 160) || null;
					const extractModel = getFormText(form, "ai_extract_model").trim().slice(0, 160) || null;
					const fallbackModel = getFormText(form, "ai_fallback_model").trim().slice(0, 160) || null;
					await updateSettings(env.DB, {
						ai_provider: provider,
						ai_base_url: rawBaseUrl || null,
						encrypted_ai_api_key: encryptedKey ?? null,
						ai_decision_model: decisionModel,
						ai_extract_model: extractModel,
						ai_fallback_model: fallbackModel,
					});
					return redirectWithNotice(
						url.origin,
						"ok",
						`Saved AI provider (${provider}${extractModel ? ` · ${extractModel}` : ""}).`,
					);
				}

				if (action === "clear_ai_api_key") {
					const activeProvider = AiProviderIdSchema.safeParse(settings.ai_provider);
					const nextEnvCheck = activeProvider.success
						? await resolveProviderApiKey(activeProvider.data, env, {
								...settings,
								encrypted_ai_api_key: null,
							})
						: { apiKey: "" };
					const resetToWorkers =
						settings.ai_provider !== "workers-ai" &&
						settings.ai_provider !== "openai-compatible" &&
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

				if (action === "save_cf_token") {
					const rawToken = getFormText(form, "cf_api_token").trim();
					const accountId =
						getFormText(form, "cf_account_id").trim() ||
						settings.cf_account_id?.trim() ||
						env.CLOUDFLARE_ACCOUNT_ID?.trim() ||
						"";
					if (!accountId || !rawToken) {
						return redirectWithNotice(
							url.origin,
							"err",
							"Enter both Cloudflare Account ID and Account Analytics Read token.",
						);
					}
					try {
						const todayUtc = new Date().toISOString().slice(0, 10);
						const snapshot = await fetchActualCloudflareNeurons(accountId, rawToken, todayUtc);
						const encrypted = await encryptSecretValue(rawToken, env.SESSION_SECRET);
						await updateSettings(env.DB, {
							cf_account_id: accountId,
							encrypted_cf_api_token: encrypted,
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
							`Cloudflare Analytics connected (${snapshot.totalNeurons.toFixed(1)} Neurons today).`,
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
					const res = await reconcileActualNeurons(env, settings, todayUtc, { force: true });
					if (res.error) {
						return redirectWithNotice(url.origin, "err", `Analytics refresh failed: ${res.error}`);
					}
					return redirectWithNotice(
						url.origin,
						res.refreshed ? "ok" : "warn",
						res.refreshed
							? `Actual Cloudflare Neurons: ${(res.usage.actual_neurons ?? 0).toFixed(1)}`
							: "Connect a Cloudflare Analytics API token first.",
					);
				}

				if (action === "clear_cf_token") {
					await updateSettings(env.DB, {
						cf_account_id: null,
						encrypted_cf_api_token: null,
					});
					return redirectWithNotice(url.origin, "ok", "Cleared Cloudflare Analytics token.");
				}

				return redirectWithNotice(url.origin, "warn", "Unknown settings action.");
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
			logInfo("Scheduled scrape triggered", {
				cron: controller.cron,
				scheduledTime: new Date(controller.scheduledTime).toISOString(),
			});
			await triggerScrapeRun(env, { trigger: "cron", forceAll: false });
		} catch (error) {
			logError("Scheduled scrape trigger failed", error, { cron: controller.cron });
		}
	},
} satisfies ExportedHandler<Env>;
