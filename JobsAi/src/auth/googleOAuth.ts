import { getOrCreateSettings, updateSettings } from "../db/repository.ts";
import { logWarn } from "../utils/logger.ts";
import {
	parseCookies,
	randomBase64Url,
	serializeCookie,
	sha256Base64Url,
	signPayload,
	timingSafeStringEqual,
	verifySignedPayload,
} from "./crypto.ts";

export const GOOGLE_OAUTH_SCOPES = ["openid", "email"] as const;
export const SESSION_COOKIE_NAME = "jobsai_session";
export const OAUTH_TX_COOKIE_NAME = "jobsai_oauth_tx";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_TX_TTL_MS = 10 * 60 * 1000;

export interface SessionData {
	email: string;
	exp: number;
}

interface OAuthTxData {
	state: string;
	codeVerifier: string;
	exp: number;
}

interface GoogleTokenResponse {
	access_token: string;
	expires_in: number;
	token_type: string;
}

interface GoogleUserInfoResponse {
	sub: string;
	email: string;
	email_verified: boolean;
}

export function getAuthConfigStatus(env: Env): { configured: boolean; missing: string[] } {
	const missing: string[] = [];
	if (!env.GOOGLE_CLIENT_ID?.trim()) missing.push("GOOGLE_CLIENT_ID");
	if (!env.GOOGLE_CLIENT_SECRET?.trim()) missing.push("GOOGLE_CLIENT_SECRET");
	if (!env.SESSION_SECRET?.trim()) missing.push("SESSION_SECRET");
	if (!env.ALLOWED_EMAIL?.trim()) missing.push("ALLOWED_EMAIL");
	return { configured: missing.length === 0, missing };
}

export async function isAllowedEmail(email: string, allowedEmail: string): Promise<boolean> {
	const provided = email.trim().toLowerCase();
	const allowed = allowedEmail.trim().toLowerCase();
	if (!provided || !allowed) return false;
	return timingSafeStringEqual(provided, allowed);
}

export function isHttpsRequest(request: Request): boolean {
	return new URL(request.url).protocol === "https:";
}

export function getRedirectUri(request: Request): string {
	return `${new URL(request.url).origin}/auth/callback`;
}

export async function startGoogleOAuth(
	request: Request,
	env: Env,
): Promise<{ redirectUrl: string; txCookie: string }> {
	const state = randomBase64Url(24);
	const codeVerifier = randomBase64Url(32);
	const codeChallenge = await sha256Base64Url(codeVerifier);

	const tx: OAuthTxData = { state, codeVerifier, exp: Date.now() + OAUTH_TX_TTL_MS };
	const signedTx = await signPayload(tx, env.SESSION_SECRET);
	const txCookie = serializeCookie(OAUTH_TX_COOKIE_NAME, signedTx, {
		maxAge: Math.floor(OAUTH_TX_TTL_MS / 1000),
		httpOnly: true,
		secure: isHttpsRequest(request),
		sameSite: "Lax",
	});

	const params = new URLSearchParams({
		client_id: env.GOOGLE_CLIENT_ID,
		redirect_uri: getRedirectUri(request),
		response_type: "code",
		scope: GOOGLE_OAUTH_SCOPES.join(" "),
		state,
		code_challenge: codeChallenge,
		code_challenge_method: "S256",
	});
	if (env.ALLOWED_EMAIL?.trim()) {
		params.set("login_hint", env.ALLOWED_EMAIL.trim());
	}

	return {
		redirectUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
		txCookie,
	};
}

export async function completeGoogleOAuth(
	request: Request,
	env: Env,
): Promise<
	| { ok: true; email: string; sessionCookie: string; clearTxCookie: string }
	| { ok: false; status: number; error: string; clearTxCookie: string }
> {
	const url = new URL(request.url);
	const secure = isHttpsRequest(request);
	const clearTxCookie = serializeCookie(OAUTH_TX_COOKIE_NAME, "", {
		maxAge: 0,
		httpOnly: true,
		secure,
		sameSite: "Lax",
	});

	const oauthError = url.searchParams.get("error");
	if (oauthError) {
		return { ok: false, status: 400, error: `Google OAuth denied: ${oauthError}`, clearTxCookie };
	}

	const code = url.searchParams.get("code");
	const state = url.searchParams.get("state");
	if (!code || !state) {
		return { ok: false, status: 400, error: "Missing OAuth code or state.", clearTxCookie };
	}

	const cookies = parseCookies(request.headers.get("Cookie"));
	const rawTx = cookies[OAUTH_TX_COOKIE_NAME];
	if (!rawTx) {
		return { ok: false, status: 400, error: "Missing OAuth transaction cookie.", clearTxCookie };
	}

	const tx = await verifySignedPayload<OAuthTxData>(rawTx, env.SESSION_SECRET);
	if (!tx || tx.exp < Date.now() || !(await timingSafeStringEqual(state, tx.state))) {
		return { ok: false, status: 400, error: "Invalid or expired OAuth state.", clearTxCookie };
	}

	const tokenBody = new URLSearchParams({
		code,
		client_id: env.GOOGLE_CLIENT_ID,
		client_secret: env.GOOGLE_CLIENT_SECRET,
		redirect_uri: getRedirectUri(request),
		grant_type: "authorization_code",
		code_verifier: tx.codeVerifier,
	});

	const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: tokenBody.toString(),
	});
	if (!tokenRes.ok) {
		const errText = await tokenRes.text();
		return {
			ok: false,
			status: 502,
			error: `OAuth token exchange failed (${tokenRes.status}): ${errText.slice(0, 200)}`,
			clearTxCookie,
		};
	}

	const tokens = (await tokenRes.json()) as GoogleTokenResponse;
	const userInfoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
		headers: { Authorization: `Bearer ${tokens.access_token}` },
	});
	if (!userInfoRes.ok) {
		return {
			ok: false,
			status: 502,
			error: `Failed to verify Google identity (${userInfoRes.status}).`,
			clearTxCookie,
		};
	}

	const userInfo = (await userInfoRes.json()) as GoogleUserInfoResponse;
	if (!userInfo.email_verified || !(await isAllowedEmail(userInfo.email, env.ALLOWED_EMAIL))) {
		logWarn("Unauthorized admin sign-in attempt", { email: userInfo.email });
		return {
			ok: false,
			status: 403,
			error: "This Google account is not authorized to administer JobsAi.",
			clearTxCookie,
		};
	}

	await getOrCreateSettings(env.DB);
	await updateSettings(env.DB, { owner_email: userInfo.email.trim().toLowerCase() });

	const session: SessionData = {
		email: userInfo.email.trim().toLowerCase(),
		exp: Date.now() + SESSION_TTL_MS,
	};
	const signedSession = await signPayload(session, env.SESSION_SECRET);
	const sessionCookie = serializeCookie(SESSION_COOKIE_NAME, signedSession, {
		maxAge: Math.floor(SESSION_TTL_MS / 1000),
		httpOnly: true,
		secure,
		sameSite: "Lax",
	});

	return { ok: true, email: session.email, sessionCookie, clearTxCookie };
}

export async function getAuthenticatedSession(
	request: Request,
	env: Env,
): Promise<SessionData | null> {
	if (!env.SESSION_SECRET?.trim() || !env.ALLOWED_EMAIL?.trim()) {
		return null;
	}
	const cookies = parseCookies(request.headers.get("Cookie"));
	const token = cookies[SESSION_COOKIE_NAME];
	if (!token) return null;

	const session = await verifySignedPayload<SessionData>(token, env.SESSION_SECRET);
	if (!session || session.exp < Date.now()) return null;
	if (!(await isAllowedEmail(session.email, env.ALLOWED_EMAIL))) return null;
	return session;
}

export function buildLogoutCookie(request: Request): string {
	return serializeCookie(SESSION_COOKIE_NAME, "", {
		maxAge: 0,
		httpOnly: true,
		secure: isHttpsRequest(request),
		sameSite: "Lax",
	});
}
