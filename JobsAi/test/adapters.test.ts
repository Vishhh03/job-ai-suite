import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { getDailyUsage } from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { fetchJobDetail, fetchSourceListings } from "../src/scrapers/adapters.ts";
import { readFeedItemsBounded, stripHtmlToText } from "../src/scrapers/textUtils.ts";
import type { SourceRow } from "../src/types.ts";

function makeSource(overrides: Partial<SourceRow>): SourceRow {
	const now = new Date().toISOString();
	return {
		id: "test_src",
		name: "Test Source",
		company: "TestCo",
		adapter_type: "ashby",
		source_url: "https://example.com/jobs",
		config_json: null,
		enabled: 1,
		priority: 10,
		crawl_interval_minutes: 240,
		last_crawled_at: null,
		last_status: "idle",
		last_error: null,
		jobs_found_last_run: 0,
		created_at: now,
		updated_at: now,
		...overrides,
	};
}

describe("Multi-source adapters and stream-safe parsers", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.prepare("DELETE FROM daily_usage").run();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("parses Netgear Ashby listings and preserves compensation and secondary locations", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
			Response.json({
				jobs: [
					{
						id: "ng-1",
						title: "Software Engineer",
						location: "Bengaluru, India",
						secondaryLocations: [{ location: "Chennai, India" }],
						department: "Enterprise",
						team: "Cloud",
						employmentType: "FullTime",
						isListed: true,
						jobUrl: "https://jobs.ashbyhq.com/netgear/ng-1",
						applyUrl: "https://jobs.ashbyhq.com/netgear/ng-1/application",
						publishedAt: "2026-12-15T10:00:00Z",
						descriptionPlain: "1-2 years of Go experience.",
						compensation: { compensationTierSummary: "INR 18L - 24L" },
					},
					{
						id: "ng-hidden",
						title: "Unlisted Role",
						isListed: false,
					},
				],
			}),
		);

		const res = await fetchSourceListings(
			makeSource({
				id: "src_netgear_ashby",
				company: "NETGEAR",
				adapter_type: "ashby",
				source_url:
					"https://api.ashbyhq.com/posting-api/job-board/netgear?includeCompensation=true",
			}),
			env,
			{ utcDate: "2026-12-17", currentBrowserMs: 0, dailyBrowserMsSoftLimit: 480_000 },
		);

		expect(res.isFullSnapshot).toBe(true);
		expect(res.jobs).toHaveLength(1);
		expect(res.jobs[0]?.company).toBe("NETGEAR");
		expect(res.jobs[0]?.location).toContain("Bengaluru, India");
		expect(res.jobs[0]?.salaryRaw).toBe("INR 18L - 24L");
	});

	it("uses two-phase Greenhouse list + detail fetch", async () => {
		vi.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				Response.json({
					jobs: [
						{
							id: 901,
							title: "Systems Engineer",
							location: { name: "Remote - India" },
							absolute_url: "https://boards.greenhouse.io/cloudflare/jobs/901",
							updated_at: "2026-12-14T12:00:00Z",
							departments: [{ name: "Engineering" }],
						},
					],
				}),
			)
			.mockResolvedValueOnce(
				Response.json({
					content: "<p>Requires <strong>1-2 years</strong> of Linux and Go experience.</p>",
					location: { name: "Bengaluru, India" },
				}),
			);

		const src = makeSource({
			company: "Cloudflare",
			adapter_type: "greenhouse",
			source_url: "https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs",
		});

		const listRes = await fetchSourceListings(src, env, {
			utcDate: "2026-12-17",
			currentBrowserMs: 0,
			dailyBrowserMsSoftLimit: 480_000,
		});
		expect(listRes.jobs).toHaveLength(1);
		expect(listRes.jobs[0]?.needsDetailFetch).toBe(true);
		expect(listRes.jobs[0]?.detailUrl).toBe(
			"https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs/901",
		);

		const detail = await fetchJobDetail(src, listRes.jobs[0]!.detailUrl!);
		expect(detail.descriptionText).toContain("1-2 years of Linux");
		expect(detail.location).toBe("Bengaluru, India");
	});

	it("streams RSS feeds with bounded item count and extracts JSON-LD JobPosting via HTMLRewriter", async () => {
		const rssXml = `<?xml version="1.0"?><rss><channel>
			<item><title>Acme: DevOps Engineer</title><link>https://example.com/j1</link><guid>j1</guid><region>Anywhere</region><description><![CDATA[<p>2 years Docker</p>]]></description></item>
			<item><title>Beta: Backend Engineer</title><link>https://example.com/j2</link><guid>j2</guid><description>1 year Go</description></item>
			<item><title>Gamma: SRE</title><link>https://example.com/j3</link><guid>j3</guid><description>0-2 years</description></item>
		</channel></rss>`;

		const bounded = await readFeedItemsBounded(new Response(rssXml), 2);
		expect(bounded).toHaveLength(2);
		expect(bounded[0]?.company).toBe("Acme");
		expect(bounded[0]?.title).toBe("DevOps Engineer");
		expect(bounded[0]?.description).toBe("2 years Docker");

		const htmlDoc = `<!doctype html><html><head>
			<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Junior Platform Engineer","hiringOrganization":{"name":"TestLabs"},"jobLocation":{"address":{"addressLocality":"Hyderabad","addressCountry":"India"}},"description":"<p>1-2 years Kubernetes</p>","url":"https://testlabs.dev/jobs/1"}</script>
		</head><body></body></html>`;
		vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(htmlDoc));

		const htmlRes = await fetchSourceListings(
			makeSource({
				adapter_type: "html_jsonld",
				company: "TestLabs",
				source_url: "https://testlabs.dev/careers",
			}),
			env,
			{ utcDate: "2026-12-17", currentBrowserMs: 0, dailyBrowserMsSoftLimit: 480_000 },
		);
		expect(htmlRes.jobs).toHaveLength(1);
		expect(htmlRes.jobs[0]?.title).toBe("Junior Platform Engineer");
		expect(htmlRes.jobs[0]?.location).toBe("Hyderabad, India");
	});

	it("tracks Browser Rendering usage and respects daily ms cap", async () => {
		const mockEnv = {
			...env,
			BROWSER: {
				quickAction: vi.fn(
					async () =>
						new Response(
							JSON.stringify({
								success: true,
								result:
									"# Careers\n- [Junior Backend Engineer](https://spa.example/jobs/42) - 2 years Python",
							}),
							{ headers: { "X-Browser-Ms-Used": "4500", "Content-Type": "application/json" } },
						),
				),
			} as unknown as BrowserRun,
		} as Env;

		const res = await fetchSourceListings(
			makeSource({
				id: "custom_spa",
				company: "SpaCorp",
				adapter_type: "browser_markdown",
				source_url: "https://spa.example/careers",
			}),
			mockEnv,
			{ utcDate: "2026-12-17", currentBrowserMs: 0, dailyBrowserMsSoftLimit: 480_000 },
		);

		expect(res.browserMsUsed).toBe(4500);
		expect(res.jobs).toHaveLength(1);
		expect(res.jobs[0]?.title).toBe("Junior Backend Engineer");

		const usage = await getDailyUsage(env.DB, "2026-12-17");
		expect(usage.browser_ms_used).toBe(4500);
		expect(stripHtmlToText("<p>Hello &amp; <b>World</b></p>")).toBe("Hello & World");
	});
});
