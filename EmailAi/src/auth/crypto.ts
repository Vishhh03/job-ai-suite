const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(value: string): Uint8Array {
	const padded =
		value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

export function randomBase64Url(byteLength = 32): string {
	const bytes = new Uint8Array(byteLength);
	crypto.getRandomValues(bytes);
	return toBase64Url(bytes);
}

export async function sha256Base64Url(input: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
	return toBase64Url(new Uint8Array(digest));
}

export async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
	const [hashA, hashB] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(a)),
		crypto.subtle.digest("SHA-256", encoder.encode(b)),
	]);
	return crypto.subtle.timingSafeEqual(hashA, hashB);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign", "verify"],
	);
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
	const keyMaterial = await crypto.subtle.digest(
		"SHA-256",
		encoder.encode(`emailai-token-encryption-v1:${secret}`),
	);
	return crypto.subtle.importKey("raw", keyMaterial, { name: "AES-GCM" }, false, [
		"encrypt",
		"decrypt",
	]);
}

export async function signPayload(payload: unknown, secret: string): Promise<string> {
	const payloadBytes = encoder.encode(JSON.stringify(payload));
	const payloadB64 = toBase64Url(payloadBytes);
	const key = await importHmacKey(secret);
	const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
	return `${payloadB64}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySignedPayload<T>(token: string, secret: string): Promise<T | null> {
	const dotIndex = token.indexOf(".");
	if (dotIndex <= 0) {
		return null;
	}
	const payloadB64 = token.slice(0, dotIndex);
	const sigB64 = token.slice(dotIndex + 1);
	if (!payloadB64 || !sigB64) {
		return null;
	}

	try {
		const key = await importHmacKey(secret);
		const sigBytes = fromBase64Url(sigB64);
		const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payloadB64));
		if (!valid) {
			return null;
		}
		const json = decoder.decode(fromBase64Url(payloadB64));
		return JSON.parse(json) as T;
	} catch {
		return null;
	}
}

export async function encryptSecretValue(plaintext: string, secret: string): Promise<string> {
	const iv = new Uint8Array(12);
	crypto.getRandomValues(iv);
	const key = await deriveAesKey(secret);
	const ciphertext = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv },
		key,
		encoder.encode(plaintext),
	);
	return `v1:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptSecretValue(stored: string, secret: string): Promise<string> {
	const parts = stored.split(":");
	if (parts.length !== 3 || parts[0] !== "v1") {
		throw new Error("Unsupported encrypted token format");
	}
	const iv = fromBase64Url(parts[1]);
	const ciphertext = fromBase64Url(parts[2]);
	const key = await deriveAesKey(secret);
	const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
	return decoder.decode(plaintext);
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
	const out: Record<string, string> = {};
	if (!cookieHeader) {
		return out;
	}
	for (const part of cookieHeader.split(";")) {
		const idx = part.indexOf("=");
		if (idx <= 0) {
			continue;
		}
		const name = part.slice(0, idx).trim();
		const value = part.slice(idx + 1).trim();
		if (name) {
			try {
				out[name] = decodeURIComponent(value);
			} catch {
				out[name] = value;
			}
		}
	}
	return out;
}

export interface CookieOptions {
	maxAge?: number;
	httpOnly?: boolean;
	secure?: boolean;
	sameSite?: "Lax" | "Strict" | "None";
	path?: string;
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
	const segments = [`${name}=${encodeURIComponent(value)}`];
	segments.push(`Path=${options.path ?? "/"}`);
	if (options.maxAge !== undefined) {
		segments.push(`Max-Age=${options.maxAge}`);
	}
	if (options.httpOnly !== false) {
		segments.push("HttpOnly");
	}
	if (options.secure) {
		segments.push("Secure");
	}
	segments.push(`SameSite=${options.sameSite ?? "Lax"}`);
	return segments.join("; ");
}
