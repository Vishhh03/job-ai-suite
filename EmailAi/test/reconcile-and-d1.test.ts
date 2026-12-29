import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
	deleteApplicationAndMarkNotJob,
	listApplications,
	listPendingNeedsReview,
} from "../src/db/repository.ts";
import { ensureSchema } from "../src/db/schema.ts";
import { applyExtractionToTracker, approveNeedsReviewItem } from "../src/tracker/reconcile.ts";
import type { AiExtraction, ParsedGmailMessage } from "../src/types.ts";

function makeMessage(overrides: Partial<ParsedGmailMessage> = {}): ParsedGmailMessage {
	return {
		id: "msg_1",
		threadId: "thr_1",
		historyId: "1",
		labelIds: ["INBOX"],
		direction: "inbox",
		emailDateIso: "2026-12-01T10:00:00.000Z",
		from: "no-reply@greenhouse.io",
		to: "applicant@gmail.com",
		subject: "Thank you for applying",
		listUnsubscribe: null,
		attachmentNames: [],
		snippet: "Thanks for applying",
		bodyText: "Thanks for applying",
		gmailLink: "https://mail.google.com/mail/u/0/#all/thr_1",
		...overrides,
	};
}

function makeExtraction(overrides: Partial<AiExtraction> = {}): AiExtraction {
	return {
		category: "application_confirmation",
		confidence: 0.95,
		company: "Stripe",
		role: "Backend Engineer",
		status: "Applied",
		source_ats: "Greenhouse",
		location: "Remote",
		contact: null,
		summary: "Application received by Stripe.",
		evidence_quote: "Thank you for applying to Stripe.",
		uncertainty_reason: null,
		...overrides,
	};
}

describe("D1 tracker reconciliation and deduplication", () => {
	beforeEach(async () => {
		await ensureSchema(env.DB);
		await env.DB.batch([
			env.DB.prepare("DELETE FROM needs_review"),
			env.DB.prepare("DELETE FROM applications"),
			env.DB.prepare("DELETE FROM processed_emails"),
			env.DB.prepare("DELETE FROM daily_neuron_usage"),
		]);
	});

	it("deduplicates across threads, advances stages, and never downgrades out-of-order confirmations", async () => {
		const res1 = await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m1", threadId: "t1", emailDateIso: "2026-12-01T10:00:00.000Z" }),
			makeExtraction(),
		);
		expect(res1.disposition).toBe("applied_logged");

		// Interview invite arrives on a different thread and slightly different company suffix.
		const res2 = await applyExtractionToTracker(
			env.DB,
			makeMessage({
				id: "m2",
				threadId: "t2",
				emailDateIso: "2026-12-04T15:00:00.000Z",
				from: "recruiter@stripe.com",
			}),
			makeExtraction({
				category: "interview",
				company: "Stripe, Inc.",
				role: "Backend Engineer",
				status: "Interviewing",
				contact: "recruiter@stripe.com",
				summary: "Phone screen scheduled.",
			}),
		);
		expect(res2.applicationId).toBe(res1.applicationId);

		// Delayed ATS confirmation arrives later on same thread -> must NOT downgrade Interviewing -> Applied.
		await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m3", threadId: "t1", emailDateIso: "2026-12-05T09:00:00.000Z" }),
			makeExtraction({
				category: "application_confirmation",
				status: "Applied",
				summary: "Automated receipt.",
			}),
		);

		const apps = await listApplications(env.DB);
		expect(apps).toHaveLength(1);
		expect(apps[0].status).toBe("Interviewing");
		expect(apps[0].applied_date).toBe("2026-12-01");
		expect(apps[0].contact).toBe("recruiter@stripe.com");
	});

	it("ignores cold recruiter outreach and job alert digests", async () => {
		const cold = await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m_cold", threadId: "t_cold" }),
			makeExtraction({
				category: "cold_recruiter_outreach",
				status: null,
				summary: "Inbound pitch",
			}),
		);
		expect(cold.disposition).toBe("cold_outreach");

		const digest = await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m_digest", threadId: "t_digest" }),
			makeExtraction({
				category: "job_alert_digest",
				status: null,
			}),
		);
		expect(digest.disposition).toBe("job_alert");

		expect(await listApplications(env.DB)).toHaveLength(0);
		expect(await listPendingNeedsReview(env.DB)).toHaveLength(0);
	});

	it("routes ambiguous multi-role updates and low-confidence emails to Needs Review and supports approval", async () => {
		await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m_a", threadId: "t_a" }),
			makeExtraction({ company: "Cloudflare", role: "Systems Engineer" }),
		);
		await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m_b", threadId: "t_b" }),
			makeExtraction({ company: "Cloudflare", role: "Workers Engineer" }),
		);

		// Generic rejection without specifying which Cloudflare role.
		const ambiguous = await applyExtractionToTracker(
			env.DB,
			makeMessage({
				id: "m_c",
				threadId: "t_c",
				emailDateIso: "2026-12-06T12:00:00.000Z",
				subject: "Update on your Cloudflare application",
			}),
			makeExtraction({
				category: "rejection",
				company: "Cloudflare",
				role: null,
				status: "Rejected",
				confidence: 0.9,
			}),
		);
		expect(ambiguous.disposition).toBe("needs_review");

		const pending = await listPendingNeedsReview(env.DB);
		expect(pending).toHaveLength(1);
		expect(pending[0].suggested_company).toBe("Cloudflare");

		const approved = await approveNeedsReviewItem(env.DB, pending[0].id, {
			company: "Cloudflare",
			role: "Systems Engineer",
			status: "Rejected",
		});
		expect(approved).not.toBeNull();
		expect(await listPendingNeedsReview(env.DB)).toHaveLength(0);

		const apps = await listApplications(env.DB);
		const systems = apps.find((a) => a.role === "Systems Engineer");
		expect(systems?.status).toBe("Rejected");
	});

	it("rejects placeholder company/role strings like 'Not specified' or 'N/A' and deletes false positives cleanly", async () => {
		const placeholder = await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m_ph", threadId: "t_ph" }),
			makeExtraction({
				company: "Not specified",
				role: "N/A",
				confidence: 0.95,
			}),
		);
		expect(placeholder.disposition).toBe("needs_review");
		expect(await listApplications(env.DB)).toHaveLength(0);

		const created = await applyExtractionToTracker(
			env.DB,
			makeMessage({ id: "m_real", threadId: "t_real" }),
			makeExtraction({ company: "Purr", role: "Founding Engineer" }),
		);
		expect(created.applicationId).toBeTruthy();
		const removed = await deleteApplicationAndMarkNotJob(env.DB, created.applicationId!);
		expect(removed).toBe(true);
		expect(await listApplications(env.DB)).toHaveLength(0);
	});
});
