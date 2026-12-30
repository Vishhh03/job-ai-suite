import { describe, expect, it } from "vite-plus/test";
import { parseGmailMessage, type GmailRawMessage } from "../src/gmail/parser.ts";
import { prefilterGmailMessage } from "../src/gmail/prefilter.ts";

function toBase64Url(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

describe("Gmail MIME parser", () => {
	it("decodes UTF-8 HTML fallback bodies and detects Sent direction", () => {
		const raw: GmailRawMessage = {
			id: "msg_sent_1",
			threadId: "thr_1",
			historyId: "1001",
			labelIds: ["SENT"],
			internalDate: String(Date.UTC(2026, 11, 10, 15, 30, 0)),
			snippet: "Applying for Senior Engineer",
			payload: {
				mimeType: "multipart/mixed",
				headers: [
					{ name: "From", value: "Applicant <applicant@gmail.com>" },
					{ name: "To", value: "careers@acme.dev" },
					{ name: "Subject", value: "Application: Senior Engineer — Acme" },
				],
				parts: [
					{
						mimeType: "multipart/alternative",
						parts: [
							{
								mimeType: "text/html",
								body: {
									data: toBase64Url(
										"<p>Hi team,</p><p>Please find my resume attached for the <b>Senior Engineer</b> role &amp; portfolio.</p>",
									),
								},
							},
						],
					},
					{
						mimeType: "application/pdf",
						filename: "Resume_2026.pdf",
					},
				],
			},
		};

		const parsed = parseGmailMessage(raw, "applicant@gmail.com");
		expect(parsed.direction).toBe("sent");
		expect(parsed.attachmentNames).toEqual(["Resume_2026.pdf"]);
		expect(parsed.bodyText).toContain("Senior Engineer role & portfolio.");
		expect(parsed.subject).toBe("Application: Senior Engineer — Acme");
		expect(parsed.gmailLink).toBe("https://mail.google.com/mail/u/0/#all/thr_1");

		const parsedSlot2 = parseGmailMessage(raw, "applicant@gmail.com", 4500, 2);
		expect(parsedSlot2.gmailLink).toBe("https://mail.google.com/mail/u/2/#all/thr_1");
		expect(
			prefilterGmailMessage(parsedSlot2, { ignoredSenders: "careers@acme.dev" }).processWithAi,
		).toBe(false);
	});
});

describe("Zero-Neuron pre-filter", () => {
	it("passes ATS confirmations, direct sent applications, and interview invites", () => {
		const greenhouse = parseGmailMessage(
			{
				id: "m1",
				threadId: "t1",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Acme Hiring <no-reply@greenhouse.io>" },
						{ name: "Subject", value: "Thank you for applying to Acme" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("We received your application for Backend Engineer.") },
				},
			},
			"applicant@gmail.com",
		);
		expect(prefilterGmailMessage(greenhouse).processWithAi).toBe(true);

		const sentApp = parseGmailMessage(
			{
				id: "m2",
				threadId: "t2",
				labelIds: ["SENT"],
				payload: {
					headers: [
						{ name: "From", value: "applicant@gmail.com" },
						{ name: "To", value: "jobs@startup.io" },
						{ name: "Subject", value: "Staff Engineer application" },
					],
					parts: [{ mimeType: "application/pdf", filename: "CV.pdf" }],
				},
			},
			"applicant@gmail.com",
		);
		expect(prefilterGmailMessage(sentApp).processWithAi).toBe(true);
	});

	it("skips job alert digests, promotional blasts, OTPs, and non-job sent chats at 0 Neurons", () => {
		const jobAlert = parseGmailMessage(
			{
				id: "m3",
				threadId: "t3",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>" },
						{ name: "Subject", value: "30+ new Software Engineer jobs near you" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("View recommended jobs matching your preferences.") },
				},
			},
			"applicant@gmail.com",
		);
		const alertRes = prefilterGmailMessage(jobAlert);
		expect(alertRes.processWithAi).toBe(false);
		expect(alertRes.skipDisposition).toBe("job_alert");

		const sentChat = parseGmailMessage(
			{
				id: "m4",
				threadId: "t4",
				labelIds: ["SENT"],
				payload: {
					headers: [
						{ name: "From", value: "applicant@gmail.com" },
						{ name: "To", value: "friend@gmail.com" },
						{ name: "Subject", value: "Dinner tonight?" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Hey, want to grab tacos around 7pm?") },
				},
			},
			"applicant@gmail.com",
		);
		expect(prefilterGmailMessage(sentChat).processWithAi).toBe(false);

		const otp = parseGmailMessage(
			{
				id: "m5",
				threadId: "t5",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "no-reply@bank.example" },
						{ name: "Subject", value: "Your verification code is 492011" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Use this one-time code to sign in.") },
				},
			},
			"applicant@gmail.com",
		);
		expect(prefilterGmailMessage(otp).processWithAi).toBe(false);
	});

	it("blocks promotional clickbait, newsletters, contests, and platform welcome false positives", () => {
		const falsePositives: GmailRawMessage[] = [
			{
				id: "fp1",
				threadId: "tfp1",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{
							name: "From",
							value: "Coding Ninjas Job Bootcamp <hello@careercamp.codingninjas.com>",
						},
						{
							name: "Subject",
							value:
								"Update: Confirm your application to explore high salary Data Science opportunities with GenAI",
						},
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Ever wondered how Data Scientists land 30-40 LPA?") },
				},
			},
			{
				id: "fp2",
				threadId: "tfp2",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Wellfound <team@hi.wellfound.com>" },
						{ name: "Subject", value: "Welcome to Wellfound!" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Your guide to getting started. Browse startup jobs.") },
				},
			},
			{
				id: "fp3",
				threadId: "tfp3",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "LinkedIn <updates-noreply@linkedin.com>" },
						{ name: "Subject", value: "Dhanu Gupta reacted to this post: We're Hiring Interns" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("We're Hiring Interns") },
				},
			},
			{
				id: "fp4",
				threadId: "tfp4",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Jon Bonso via LinkedIn <newsletters-noreply@linkedin.com>" },
						{ name: "Subject", value: "The Cloud Dojo: Tool Use in Claude" },
						{ name: "List-Unsubscribe", value: "<mailto:unsub@linkedin.com>" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Career engineering newsletter") },
				},
			},
			{
				id: "fp5",
				threadId: "tfp5",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "DEV Community <yo@dev.to>" },
						{ name: "Subject", value: "Join the Sentry Agent Tracing Challenge: $3,000 in Prizes" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Three winners take home $1,000 each.") },
				},
			},
			{
				id: "fp6",
				threadId: "tfp6",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "TeacherOn <noreply@mailer.teacheron.com>" },
						{ name: "Subject", value: "Python, AI - Online tutoring - Zohir" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("A new job matching your skills has been posted.") },
				},
			},
			{
				id: "fp7",
				threadId: "tfp7",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Naukri <naukrialerts@naukri.com>" },
						{ name: "Subject", value: "Check out jobs applied by other Programmer Analyst" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Apply now") },
				},
			},
			{
				id: "fp8",
				threadId: "tfp8",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Quora Digest <english-quora-digest@quora.com>" },
						{ name: "Subject", value: "I got a job offer with a CTC of 65.4 LPA in Gurgaon..." },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Top answer in your digest") },
				},
			},
			{
				id: "fp9",
				threadId: "tfp9",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "ASCE <continuingeducation@message.asce.org>" },
						{ name: "Subject", value: "Claim your course seat before year's end!" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("20% off eligible continuing education programs.") },
				},
			},
			{
				id: "fp10",
				threadId: "tfp10",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Prasad Rao <behavioralosfortechies@substack.com>" },
						{
							name: "Subject",
							value: "The Yes Habit: What Being Everyone's Go-To Person Is Costing Your Career",
						},
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Career reflections") },
				},
			},
		];

		for (const raw of falsePositives) {
			const parsed = parseGmailMessage(raw, "applicant@gmail.com");
			expect(prefilterGmailMessage(parsed).processWithAi, `Expected skip for ${raw.id}`).toBe(
				false,
			);
		}

		// Real Wellfound submission must still pass!
		const wellfoundReal = parseGmailMessage(
			{
				id: "real_wf",
				threadId: "t_real_wf",
				labelIds: ["INBOX"],
				payload: {
					headers: [
						{ name: "From", value: "Wellfound <team@hi.wellfound.com>" },
						{ name: "Subject", value: "Application to Purr successfully submitted" },
					],
					mimeType: "text/plain",
					body: { data: toBase64Url("Your application has been submitted!") },
				},
			},
			"applicant@gmail.com",
		);
		expect(prefilterGmailMessage(wellfoundReal).processWithAi).toBe(true);
	});
});
