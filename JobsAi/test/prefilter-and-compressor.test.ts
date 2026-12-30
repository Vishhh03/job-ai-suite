import { describe, expect, it } from "vite-plus/test";
import {
	analyzeExperienceHints,
	compressJobForAi,
	isIneligibleLocationForIndia,
	isUsOnlyLocation,
	prefilterAndCompressJob,
	prefilterByTitleOnly,
} from "../src/pipeline/prefilter.ts";
import { stripHtmlToText } from "../src/scrapers/textUtils.ts";
import type { RawScrapedJob } from "../src/types.ts";

function makeJob(overrides: Partial<RawScrapedJob> = {}): RawScrapedJob {
	return {
		externalId: "job-1",
		company: "NETGEAR",
		title: "Software Engineer",
		location: "Bengaluru, India",
		jobUrl: "https://jobs.ashbyhq.com/netgear/123",
		applyUrl: "https://jobs.ashbyhq.com/netgear/123/application",
		publishedAt: "2026-12-10T00:00:00.000Z",
		salaryRaw: null,
		descriptionText:
			"Build distributed cloud services in Go and Kubernetes.\n\nQualifications:\n- 1-2 years of experience in backend or DevOps engineering.\n- Hands-on Docker and Linux skills.\n\nCompany Statement\nAt NETGEAR, we are on a mission to unleash the full potential of connectivity...",
		...overrides,
	};
}

describe("Stage 1 prefilter and JD section compressor", () => {
	it("rejects non-engineering and senior titles at zero Neurons", () => {
		expect(prefilterByTitleOnly(makeJob({ title: "Territory Account Manager" })).pass).toBe(false);
		expect(prefilterByTitleOnly(makeJob({ title: "Staff Engineer Embedded Firmware" })).pass).toBe(
			false,
		);
		expect(
			prefilterByTitleOnly(makeJob({ title: "Senior Engineer II, Software Development" })).pass,
		).toBe(false);
		expect(prefilterByTitleOnly(makeJob({ title: "Engineer III, Smart Switch" })).pass).toBe(false);

		expect(prefilterByTitleOnly(makeJob({ title: "SW Engineer" })).pass).toBe(true);
		expect(
			prefilterByTitleOnly(makeJob({ title: "Engineer II, System validation Test" })).pass,
		).toBe(true);
		expect(prefilterByTitleOnly(makeJob({ title: "Junior DevOps Engineer" })).pass).toBe(true);
	});

	it("fast-rejects Netgear-style misleading titles whose JD requires >= 3 years", () => {
		const netgearSwSenior = makeJob({
			title: "SW Engineer",
			descriptionText:
				"Key Responsibilities:\nDesign backend libraries in C++/Python.\n\nRequired Qualifications:\n• Experience: 10+ years of professional experience in Linux Embedded System development.",
		});
		const result = prefilterAndCompressJob(netgearSwSenior);
		expect(result.pass).toBe(false);
		if (!result.pass) {
			expect(result.disposition).toBe("prefilter_exp_rejected");
		}
	});

	it("keeps 0-2y, ~2y, and ambiguous 1-3y stretch jobs while compressing boilerplate", () => {
		const hugeBoilerplate = "At NETGEAR, we are on a mission ".repeat(200);
		const candidate = makeJob({
			title: "Cloud DevOps Engineer",
			descriptionText: `Work on AWS, Terraform, and CI/CD.\n\nRequirements:\n- 1-3 years of experience with Kubernetes and GitHub Actions.\n- Strong Linux fundamentals.\n\n${hugeBoilerplate}`,
		});

		const result = prefilterAndCompressJob(candidate);
		expect(result.pass).toBe(true);
		if (result.pass) {
			expect(result.compressedText.length).toBeLessThanOrEqual(1450);
			expect(result.compressedText).toContain("1-3 years");
			expect(result.compressedText).not.toContain("we are on a mission we are on a mission");
			expect(result.regexExpHint).toContain("1-3y");
		}
	});

	it("ignores company history years like '30+ years in business' when analyzing experience", () => {
		const hint = analyzeExperienceHints(
			"Founded 30+ years in business, we build routers.\nRequirements:\n- 2+ years of Python experience.",
		);
		expect(hint.unambiguousOver3Years).toBe(false);
		expect(hint.minYearsObserved).toBe(2);
	});

	it("compresses long job descriptions deterministically under token budget", () => {
		const compressed = compressJobForAi(
			makeJob({
				descriptionText:
					"Intro line 1.\n".repeat(40) +
					"\nMinimum Qualifications:\n• 2 years experience in TypeScript and Node.js\n• Experience with Cloudflare Workers",
			}),
		);
		expect(compressed.length).toBeLessThanOrEqual(1450);
		expect(compressed).toContain("2 years experience");
	});

	it("excludes US-only locations and work-auth prose while keeping India and global remote roles", () => {
		expect(isUsOnlyLocation("Remote (United States)", "")).toBe(true);
		expect(isUsOnlyLocation("US-Remote", "")).toBe(true);
		expect(isUsOnlyLocation("San Francisco, Seattle, New York City", "")).toBe(true);
		expect(isUsOnlyLocation("Hybrid", "Location: Austin, TX\nBuild cloud automation.")).toBe(true);
		expect(
			isUsOnlyLocation(
				"Remote",
				"Candidates must be authorized to work in the United States without sponsorship.",
			),
		).toBe(true);

		expect(isUsOnlyLocation("Bengaluru, India", "")).toBe(false);
		expect(isUsOnlyLocation("Home based - Worldwide", "")).toBe(false);
		expect(isUsOnlyLocation("Austin, TX; Bengaluru, India", "")).toBe(false);
		expect(isUsOnlyLocation("Pune, IN", "")).toBe(false);

		const usJob = prefilterAndCompressJob(
			makeJob({
				title: "DevOps Engineer",
				location: "Remote, United States",
				descriptionText: "1-2 years Kubernetes experience.",
			}),
		);
		expect(usJob.pass).toBe(false);
	});

	it("excludes non-India country and region restricted remote roles while keeping India and APAC/worldwide remote", () => {
		expect(isIneligibleLocationForIndia("Remote (Canada)", "")).toBe(true);
		expect(isIneligibleLocationForIndia("Home based - EMEA", "")).toBe(true);
		expect(isIneligibleLocationForIndia("Home Based - Americas; Home based - EMEA", "")).toBe(true);
		expect(isIneligibleLocationForIndia("Remote (AMER or EMEA)", "")).toBe(true);
		expect(
			isIneligibleLocationForIndia("Remote, Israel; Remote, Poland; Remote, United Kingdom", ""),
		).toBe(true);
		expect(isIneligibleLocationForIndia("NYC OR REMOTE", "")).toBe(true);
		expect(
			isIneligibleLocationForIndia(
				"Remote (Argentina, Belize, Bolivia, Brazil, Chile, Colombia, Costa Rica, Dominican Republic, Ecuador, El Salvador, Guatemala, Honduras, Mexico, Nicaragua, Panama, Paraguay, Peru, Philippines, South Africa, Uruguay)",
				"",
			),
		).toBe(true);
		expect(
			isIneligibleLocationForIndia(
				"Remote",
				"Candidates must reside in Canada to be eligible for this role.",
			),
		).toBe(true);

		expect(isIneligibleLocationForIndia("Home based - Worldwide", "")).toBe(false);
		expect(isIneligibleLocationForIndia("Remote (Anywhere in the World)", "")).toBe(false);
		expect(isIneligibleLocationForIndia("Remote (Asia Only)", "")).toBe(false);
		expect(isIneligibleLocationForIndia("Home Based - APAC; Home based - EMEA", "")).toBe(false);
		expect(
			isIneligibleLocationForIndia(
				"Home Based - Americas; Home Based - APAC; Home based - EMEA",
				"",
			),
		).toBe(false);
		expect(isIneligibleLocationForIndia("Bengaluru, India", "")).toBe(false);

		const caRemoteJob = prefilterByTitleOnly(
			makeJob({
				title: "Platform Engineer",
				location: "Remote (Canada)",
				descriptionText: "2 years cloud infrastructure experience.",
			}),
		);
		expect(caRemoteJob.pass).toBe(false);

		const worldwideJob = prefilterByTitleOnly(
			makeJob({
				title: "Software Engineer",
				location: "Home based - Worldwide",
				descriptionText: "2 years Go and Kubernetes experience.",
			}),
		);
		expect(worldwideJob.pass).toBe(true);
	});

	it("decodes double-escaped HTML entities when stripping job descriptions", () => {
		const cleaned = stripHtmlToText(
			"&lt;p&gt;Build distributed systems.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;2 years Go&lt;/li&gt;&lt;/ul&gt;",
		);
		expect(cleaned).toContain("Build distributed systems.");
		expect(cleaned).toContain("2 years Go");
		expect(cleaned).not.toContain("<p>");
		expect(cleaned).not.toContain("&lt;");
	});

	it("supports customizable experience ceilings and global eligibility mode", () => {
		const midLevelRole = makeJob({
			title: "Senior Backend Engineer",
			location: "Remote, United States",
			descriptionText: "Requirements:\n- 4+ years of Go and distributed systems experience.",
		});

		expect(prefilterAndCompressJob(midLevelRole).pass).toBe(false);
		expect(
			prefilterAndCompressJob(midLevelRole, {
				maxExpYears: 6,
				strictIndiaEligibility: false,
			}).pass,
		).toBe(true);
	});
});
