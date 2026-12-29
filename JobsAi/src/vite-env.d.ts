declare module "*.sql?raw" {
	const content: string;
	export default content;
}

interface Env {
	CLOUDFLARE_API_TOKEN?: string;
	CLOUDFLARE_ACCOUNT_ID?: string;
}
