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
import { AdapterTypeSchema, JobStatusSchema } from "./types.ts";
import { renderJobsBoardPage } from "./ui/page.ts";
import { logError, logInfo } from "./utils/logger.ts";

export { ScrapeWorkflow } from "./workflow.ts";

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
				Number.parseInt(env.DAILY_NEURON_SOFT_LIMIT || "8500", 10) || 8500;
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
				let cfConfigSource: "env" | "settings" | null = null;
				if (session) {
					const [cfConfig] = await Promise.all([
						resolveCloudflareAnalyticsConfig(env, settings),
						reconcileActualNeurons(env, settings, todayUtc),
						syncAppliedFromEmailAi(env.DB, env.EMAILAI_DB).catch(() => undefined),
					]);
					cfConfigSource = cfConfig?.source ?? null;
				}

				const [metrics, jobs, sources, recentRuns] = await Promise.all([
					getDashboardMetrics(env.DB, todayUtc),
					listJobs(env.DB, { includeApplied: true }),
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
						notice,
					}),
					200,
					"no-store",
				);
			}

			if (url.pathname === "/api/jobs" && request.method === "GET") {
				const regionParam = url.searchParams.get("region") || "ALL";
				const categoryParam = url.searchParams.get("category") || "ALL";
				const sourceParam = url.searchParams.get("sourceId") || "ALL";
				const includeStretch = url.searchParams.get("includeStretch") !== "0";
				const includeApplied = url.searchParams.get("includeApplied") === "1";
				const q = (url.searchParams.get("q") || "").trim().toLowerCase();

				const allJobs = await listJobs(env.DB, { includeApplied });
				const filtered = allJobs.filter((j) => {
					if (regionParam === "INDIA_REMOTE" && j.is_india_or_remote !== 1) return false;
					if (
						regionParam !== "ALL" &&
						regionParam !== "INDIA_REMOTE" &&
						j.region_tag !== regionParam
					) {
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
				const includeApplied = url.searchParams.get("includeApplied") === "1";
				const jobs = await listJobs(env.DB, { includeApplied });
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
				await reconcileActualNeurons(env, settings, todayUtc);
				const [metrics, runs] = await Promise.all([
					getDashboardMetrics(env.DB, todayUtc),
					listRecentScrapeRuns(env.DB, 5),
				]);
				return Response.json({
					adminEmail: session.email,
					lastRunAt: settings.last_run_at,
					lastRunStatus: settings.last_run_status,
					lastRunError: settings.last_run_error,
					activeWorkflowId: settings.active_workflow_id,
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

				if (!name || !adapterParsed.success || !isSafeHttpUrl(sourceUrl)) {
					return redirectWithNotice(
						url.origin,
						"err",
						"Provide a valid source name, adapter type, and http/https URL.",
					);
				}

				const id = `custom_${crypto.randomUUID().slice(0, 10)}`;
				await createSource(env.DB, {
					id,
					name,
					company,
					adapter_type: adapterParsed.data,
					source_url: sourceUrl,
					config_json: null,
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
					const todayUtc = new Date().toISOString().slice(0, 10);
					const snapshot = await fetchActualCloudflareNeurons(accountId, rawToken, todayUtc);
					const encrypted = await encryptSecretValue(rawToken, env.SESSION_SECRET);
					await updateSettings(env.DB, {
						cf_account_id: accountId,
						encrypted_cf_api_token: encrypted,
					});
					await upsertActualNeuronUsage(env.DB, todayUtc, snapshot.totalNeurons, snapshot.syncedAt);
					return redirectWithNotice(
						url.origin,
						"ok",
						`Cloudflare Analytics connected (${snapshot.totalNeurons.toFixed(1)} Neurons today).`,
					);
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
			return Response.json(
				{ error: error instanceof Error ? error.message : "Internal server error" },
				{ status: 500 },
			);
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
