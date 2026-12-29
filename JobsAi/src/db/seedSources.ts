import type { AdapterType } from "../types.ts";

export interface SeedSourceDef {
	id: string;
	name: string;
	company: string | null;
	adapter_type: AdapterType;
	source_url: string;
	config_json: string | null;
	priority: number;
	crawl_interval_minutes: number;
}

export const DEFAULT_SOURCES: readonly SeedSourceDef[] = [
	{
		id: "src_netgear_ashby",
		name: "NETGEAR Careers",
		company: "NETGEAR",
		adapter_type: "ashby",
		source_url: "https://api.ashbyhq.com/posting-api/job-board/netgear?includeCompensation=true",
		config_json: JSON.stringify({
			slug: "netgear",
			careersHome: "https://www.netgear.com/about/careers/",
		}),
		priority: 1,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_cloudflare_gh",
		name: "Cloudflare Careers",
		company: "Cloudflare",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs",
		config_json: JSON.stringify({
			slug: "cloudflare",
			careersHome: "https://www.cloudflare.com/careers/jobs/",
		}),
		priority: 5,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_grafana_gh",
		name: "Grafana Labs Careers",
		company: "Grafana Labs",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/grafanalabs/jobs",
		config_json: JSON.stringify({
			slug: "grafanalabs",
			careersHome: "https://grafana.com/about/careers/",
		}),
		priority: 6,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_datadog_gh",
		name: "Datadog Careers",
		company: "Datadog",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/datadog/jobs",
		config_json: JSON.stringify({
			slug: "datadog",
			careersHome: "https://careers.datadoghq.com/",
		}),
		priority: 7,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_gitlab_gh",
		name: "GitLab Careers",
		company: "GitLab",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/gitlab/jobs",
		config_json: JSON.stringify({
			slug: "gitlab",
			careersHome: "https://about.gitlab.com/jobs/",
		}),
		priority: 8,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_tailscale_gh",
		name: "Tailscale Careers",
		company: "Tailscale",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/tailscale/jobs",
		config_json: JSON.stringify({
			slug: "tailscale",
			careersHome: "https://tailscale.com/careers",
		}),
		priority: 9,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_stripe_gh",
		name: "Stripe Careers",
		company: "Stripe",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/stripe/jobs",
		config_json: JSON.stringify({
			slug: "stripe",
			careersHome: "https://stripe.com/jobs",
		}),
		priority: 10,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_discord_gh",
		name: "Discord Careers",
		company: "Discord",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/discord/jobs",
		config_json: JSON.stringify({
			slug: "discord",
			careersHome: "https://discord.com/careers",
		}),
		priority: 11,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_canonical_gh",
		name: "Canonical Careers",
		company: "Canonical",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/canonical/jobs",
		config_json: JSON.stringify({
			slug: "canonical",
			careersHome: "https://canonical.com/careers",
		}),
		priority: 12,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_zscaler_gh",
		name: "Zscaler Careers",
		company: "Zscaler",
		adapter_type: "greenhouse",
		source_url: "https://boards-api.greenhouse.io/v1/boards/zscaler/jobs",
		config_json: JSON.stringify({
			slug: "zscaler",
			careersHome: "https://www.zscaler.com/careers",
		}),
		priority: 13,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_remoteok_dev",
		name: "RemoteOK (Dev)",
		company: null,
		adapter_type: "remoteok",
		source_url: "https://remoteok.com/api?tag=dev",
		config_json: JSON.stringify({
			maxItems: 50,
			careersHome: "https://remoteok.com/remote-dev-jobs",
		}),
		priority: 20,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_remotive_sw",
		name: "Remotive (Software & DevOps)",
		company: null,
		adapter_type: "remotive",
		source_url: "https://remotive.com/api/remote-jobs?category=software-dev&limit=45",
		config_json: JSON.stringify({
			extraUrl: "https://remotive.com/api/remote-jobs?category=devops&limit=35",
			careersHome: "https://remotive.com/remote-jobs/software-development",
		}),
		priority: 21,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_himalayas",
		name: "Himalayas Remote Jobs",
		company: null,
		adapter_type: "himalayas",
		source_url: "https://himalayas.app/jobs/api?limit=50",
		config_json: JSON.stringify({
			careersHome: "https://himalayas.app/jobs",
		}),
		priority: 22,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_jobicy_dev",
		name: "Jobicy (Dev & DevOps)",
		company: null,
		adapter_type: "jobicy",
		source_url: "https://jobicy.com/api/v2/remote-jobs?count=50&tag=dev",
		config_json: JSON.stringify({
			careersHome: "https://jobicy.com/jobs",
		}),
		priority: 23,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_wwr_prog",
		name: "We Work Remotely (Programming)",
		company: null,
		adapter_type: "wwr_rss",
		source_url: "https://weworkremotely.com/categories/remote-programming-jobs.rss",
		config_json: JSON.stringify({
			maxItems: 35,
			careersHome: "https://weworkremotely.com/categories/remote-programming-jobs",
		}),
		priority: 24,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_wwr_devops",
		name: "We Work Remotely (DevOps & Sysadmin)",
		company: null,
		adapter_type: "wwr_rss",
		source_url: "https://weworkremotely.com/categories/remote-devops-sysadmin-jobs.rss",
		config_json: JSON.stringify({
			maxItems: 35,
			careersHome: "https://weworkremotely.com/categories/remote-devops-sysadmin-jobs",
		}),
		priority: 25,
		crawl_interval_minutes: 1380,
	},
	{
		id: "src_hn_whoishiring",
		name: "Hacker News Who Is Hiring",
		company: null,
		adapter_type: "hn_algolia",
		source_url:
			"https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=1",
		config_json: JSON.stringify({
			maxComments: 45,
			careersHome: "https://news.ycombinator.com/submitted?id=whoishiring",
		}),
		priority: 30,
		crawl_interval_minutes: 1380,
	},
];
