import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			remoteBindings: false,
			miniflare: {
				bindings: {
					GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
					GOOGLE_CLIENT_SECRET: "test-google-client-secret",
					SESSION_SECRET: "test-session-secret-with-plenty-of-entropy-0123456789",
					ALLOWED_EMAIL: "admin@vishalshaji.com",
					CLOUDFLARE_ACCOUNT_ID: "test-cloudflare-account-id",
				},
			},
		}),
	],
});
