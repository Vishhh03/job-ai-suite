import { decryptSecretValue } from "../auth/crypto.ts";
import {
	AiProviderIdSchema,
	BUILTIN_AI_PROVIDERS,
	type AppSettingsRow,
	type BuiltinAiProviderId,
} from "../types.ts";
import { logWarn } from "../utils/logger.ts";

export type AiSchemaMode = "json_schema" | "json_object" | "prompt_only";

export type AiKeySource = "none" | "env" | "settings";

export const DEFAULT_AI_CALL_TIMEOUT_MS = 45_000;

export interface AiChatJsonRequest {
	model: string;
	systemPrompt: string;
	userPrompt: string;
	schemaName: string;
	jsonSchema: Record<string, unknown>;
	maxTokens: number;
	schemaMode: AiSchemaMode;
	timeoutMs?: number;
}

export interface AiProviderOutput {
	rawOutput: unknown;
	promptTokens: number;
	completionTokens: number;
}

export interface AiProviderAdapter {
	readonly id: string;
	readonly consumesNeurons?: boolean;
	generateJson(request: AiChatJsonRequest): Promise<AiProviderOutput>;
}

export interface AiProviderRunResult {
	parsedJson: unknown;
	promptTokens: number;
	completionTokens: number;
	providerId: string;
	model: string;
	modelUsedLabel: string;
	estimatedNeurons: number;
}

export const JOBSAI_PROVIDER_DEFAULTS: Record<
	BuiltinAiProviderId,
	{ decision: string; extract: string; fallback: string }
> = {
	"workers-ai": {
		decision: "@cf/ibm-granite/granite-4.0-h-micro",
		extract: "@cf/meta/llama-4-scout-17b-16e-instruct",
		fallback: "@cf/meta/llama-3.2-3b-instruct",
	},
	gemini: {
		decision: "gemini-3.5-flash-lite",
		extract: "gemini-4-hydrogen",
		fallback: "gemini-3.5-flash-lite",
	},
	openai: {
		decision: "gpt-4.1-nano",
		extract: "gpt-4.1-mini",
		fallback: "gpt-4.1-nano",
	},
	anthropic: {
		decision: "claude-haiku-4-5",
		extract: "claude-sonnet-4-5",
		fallback: "claude-haiku-4-5",
	},
	"openai-compatible": {
		decision: "gpt-4.1-nano",
		extract: "gpt-4.1-mini",
		fallback: "gpt-4.1-nano",
	},
};

export function isBuiltinAiProviderId(value: string): value is BuiltinAiProviderId {
	return (BUILTIN_AI_PROVIDERS as readonly string[]).includes(value);
}

export function resolveAiProviderId(raw?: string | null): BuiltinAiProviderId {
	const parsed = AiProviderIdSchema.safeParse(raw?.trim().toLowerCase());
	return parsed.success ? parsed.data : "workers-ai";
}

export function estimateWorkersAiNeurons(
	model: string,
	promptTokens: number,
	completionTokens: number,
): number {
	const safetyFactor = 1.25;
	let inputNeuronsPer1M = 25_000;
	let outputNeuronsPer1M = 80_000;

	if (model.includes("granite-4.0-h-micro")) {
		// $0.017/M input (~1,542 Neurons/M), $0.112/M output (~10,158 Neurons/M)
		inputNeuronsPer1M = 1_542;
		outputNeuronsPer1M = 10_158;
	} else if (model.includes("llama-3.2-3b")) {
		// $0.051/M input (~4,625 Neurons/M), $0.335/M output (~30,450 Neurons/M)
		inputNeuronsPer1M = 4_625;
		outputNeuronsPer1M = 30_450;
	} else if (model.includes("glm-4.7-flash")) {
		// $0.060/M input (~5,500 Neurons/M), $0.400/M output (~36,400 Neurons/M)
		inputNeuronsPer1M = 5_500;
		outputNeuronsPer1M = 36_400;
	} else if (model.includes("llama-4-scout")) {
		// $0.270/M input (~24,545 Neurons/M), $0.850/M output (~77,273 Neurons/M)
		inputNeuronsPer1M = 24_545;
		outputNeuronsPer1M = 77_273;
	} else if (model.includes("llama-3.3-70b")) {
		// $0.293/M input (~26,637 Neurons/M), $2.253/M output (~204,819 Neurons/M)
		inputNeuronsPer1M = 26_637;
		outputNeuronsPer1M = 204_819;
	}

	const raw =
		(promptTokens / 1_000_000) * inputNeuronsPer1M +
		(completionTokens / 1_000_000) * outputNeuronsPer1M;

	return Math.max(0.25, Number((raw * safetyFactor).toFixed(2)));
}

export function parseJsonText(text: string): unknown {
	const trimmed = text.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
	const candidate = fenced ? fenced[1].trim() : trimmed;
	try {
		return JSON.parse(candidate);
	} catch {
		const start = candidate.indexOf("{");
		const end = candidate.lastIndexOf("}");
		if (start >= 0 && end > start) {
			return JSON.parse(candidate.slice(start, end + 1));
		}
		throw new Error(`Invalid JSON from AI provider: ${trimmed.slice(0, 140)}`);
	}
}

export function extractRawJsonCandidate(rawOutput: unknown): unknown {
	if (rawOutput && typeof rawOutput === "object") {
		const rec = rawOutput as Record<string, unknown>;
		if ("response" in rec && rec.response !== undefined) {
			if (typeof rec.response === "object" && rec.response !== null) return rec.response;
			if (typeof rec.response === "string") return parseJsonText(rec.response);
		}
		if (Array.isArray(rec.choices) && rec.choices.length > 0) {
			const first = rec.choices[0] as { message?: { content?: unknown } };
			const content = first?.message?.content;
			if (typeof content === "string") return parseJsonText(content);
			if (Array.isArray(content)) {
				const joined = content
					.map((part) => {
						const item = part && typeof part === "object" ? (part as { text?: unknown }) : null;
						return typeof item?.text === "string" ? item.text : "";
					})
					.join("");
				if (joined.trim()) {
					return parseJsonText(joined);
				}
			}
			if (content && typeof content === "object") return content;
		}
	}
	if (typeof rawOutput === "string") {
		return parseJsonText(rawOutput);
	}
	throw new Error("Unrecognized AI provider response shape");
}

export function extractTokenUsage(
	rawOutput: unknown,
	promptChars: number,
	defaultCompletionTokens: number,
): { promptTokens: number; completionTokens: number } {
	if (rawOutput && typeof rawOutput === "object") {
		const usage = (rawOutput as { usage?: Record<string, unknown> }).usage;
		if (
			usage &&
			typeof usage.prompt_tokens === "number" &&
			typeof usage.completion_tokens === "number"
		) {
			return {
				promptTokens: usage.prompt_tokens,
				completionTokens: usage.completion_tokens,
			};
		}
	}
	return {
		promptTokens: Math.ceil(promptChars / 4),
		completionTokens: defaultCompletionTokens,
	};
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
	const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
	return (
		msg.includes("quota") ||
		msg.includes("rate limit") ||
		msg.includes("rate_limit") ||
		msg.includes("insufficient_quota") ||
		msg.includes("resource_exhausted") ||
		msg.includes("overloaded_error") ||
		msg.includes("429") ||
		msg.includes("529") ||
		msg.includes("4006") ||
		msg.includes("free allocation") ||
		msg.includes("neurons") ||
		msg.includes("daily limit")
	);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(
				() => reject(new Error(`AI call timed out (${timeoutMs}ms) for ${label}`)),
				timeoutMs,
			);
		}),
	]).finally(() => {
		if (timer !== undefined) clearTimeout(timer);
	});
}

function appendSchemaPrompt(systemPrompt: string, jsonSchema: Record<string, unknown>): string {
	return `${systemPrompt}\n\nRespond ONLY with a single valid JSON object matching this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
}

export function createWorkersAiAdapter(ai: Ai): AiProviderAdapter {
	return {
		id: "workers-ai",
		consumesNeurons: true,
		async generateJson(request: AiChatJsonRequest): Promise<AiProviderOutput> {
			const messages = [
				{ role: "system", content: request.systemPrompt },
				{ role: "user", content: request.userPrompt },
			];

			const responseFormat =
				request.schemaMode === "json_schema"
					? { type: "json_schema", json_schema: request.jsonSchema }
					: request.schemaMode === "json_object"
						? { type: "json_object" }
						: undefined;

			const inputs: Record<string, unknown> = {
				messages,
				temperature: 0,
				max_tokens: request.maxTokens,
			};
			if (responseFormat) {
				inputs.response_format = responseFormat;
			}

			const raw = await ai.run(
				request.model as keyof AiModels,
				inputs as BaseAiTextGeneration["inputs"],
			);
			const usage = extractTokenUsage(
				raw,
				request.systemPrompt.length + request.userPrompt.length,
				Math.round(request.maxTokens * 0.45),
			);
			return {
				rawOutput: raw,
				...usage,
			};
		},
	};
}

function resolveOpenAiEndpoint(baseUrl: string | undefined, defaultBase: string): string {
	const cleaned = (baseUrl?.trim() || defaultBase).replace(/\/+$/, "");
	if (cleaned.endsWith("/chat/completions")) {
		return cleaned;
	}
	return `${cleaned}/chat/completions`;
}

export function createOpenAiAdapter(options: {
	apiKey: string;
	baseUrl?: string;
	providerId?: string;
	isCompatibleEndpoint?: boolean;
}): AiProviderAdapter {
	const id = options.providerId || (options.isCompatibleEndpoint ? "openai-compatible" : "openai");
	return {
		id,
		consumesNeurons: false,
		async generateJson(request: AiChatJsonRequest): Promise<AiProviderOutput> {
			const apiKey = options.apiKey.trim();
			if (!options.isCompatibleEndpoint && !apiKey) {
				throw new Error(`Missing API key for AI provider "${id}"`);
			}
			const endpoint = resolveOpenAiEndpoint(options.baseUrl, "https://api.openai.com/v1");
			const systemContent =
				request.schemaMode === "json_schema"
					? request.systemPrompt
					: appendSchemaPrompt(request.systemPrompt, request.jsonSchema);

			const payload: Record<string, unknown> = {
				model: request.model,
				messages: [
					{ role: "system", content: systemContent },
					{ role: "user", content: request.userPrompt },
				],
			};

			if (!options.isCompatibleEndpoint) {
				payload.max_completion_tokens = request.maxTokens;
				if (!/^(o1|o3|o4|gpt-5)/i.test(request.model)) {
					payload.temperature = 0;
				}
			} else {
				payload.max_tokens = request.maxTokens;
				payload.temperature = 0;
			}

			if (request.schemaMode === "json_schema") {
				payload.response_format = {
					type: "json_schema",
					json_schema: {
						name: request.schemaName,
						strict: true,
						schema: request.jsonSchema,
					},
				};
			} else if (request.schemaMode === "json_object") {
				payload.response_format = { type: "json_object" };
			}

			const headers: Record<string, string> = {
				"Content-Type": "application/json",
			};
			if (apiKey) {
				headers.Authorization = `Bearer ${apiKey}`;
			}

			const controller = new AbortController();
			const timeoutMs = request.timeoutMs ?? DEFAULT_AI_CALL_TIMEOUT_MS;
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			try {
				const res = await fetch(endpoint, {
					method: "POST",
					headers,
					body: JSON.stringify(payload),
					signal: controller.signal,
				});
				if (!res.ok) {
					const errBody = await res.text().catch(() => "");
					throw new Error(
						`${id} returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 220)}` : ""}`,
					);
				}
				const json = (await res.json()) as Record<string, unknown>;
				const usage = extractTokenUsage(
					json,
					systemContent.length + request.userPrompt.length,
					Math.round(request.maxTokens * 0.45),
				);
				return {
					rawOutput: json,
					...usage,
				};
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

export function normalizeGeminiModelId(model: string): string {
	const trimmed = model.trim();
	const lower = trimmed.toLowerCase();
	if (lower === "gemini-4-argon") {
		logWarn("Upgrading deprecated Gemini model id", { from: trimmed, to: "gemini-4-carbon" });
		return "gemini-4-carbon";
	}
	if (
		lower.startsWith("gemini-2.0-flash-lite") ||
		lower.startsWith("gemini-2.5-flash-lite") ||
		lower.startsWith("gemini-3.1-flash-lite")
	) {
		logWarn("Upgrading legacy Gemini flash-lite model id", {
			from: trimmed,
			to: "gemini-3.5-flash-lite",
		});
		return "gemini-3.5-flash-lite";
	}
	if (
		lower.startsWith("gemini-1.5-") ||
		lower.startsWith("gemini-2.0-") ||
		lower.startsWith("gemini-2.5-") ||
		lower === "gemini-3.5-flash" ||
		lower === "gemini-3.7-flash" ||
		lower === "gemini-3-pro-preview"
	) {
		logWarn("Upgrading deprecated Gemini model id", { from: trimmed, to: "gemini-4-hydrogen" });
		return "gemini-4-hydrogen";
	}
	return trimmed;
}

function resolveGeminiInteractionsEndpoint(baseUrl: string | undefined): string {
	const rawBase = baseUrl?.trim() || "https://generativelanguage.googleapis.com";
	const cleaned = rawBase.replace(/\/+$/, "");
	if (cleaned.endsWith("/interactions")) {
		return cleaned;
	}
	if (cleaned.endsWith("/v1") || cleaned.endsWith("/v1beta")) {
		return `${cleaned}/interactions`;
	}
	return `${cleaned}/v1/interactions`;
}

function extractGeminiResponseText(json: Record<string, unknown>): string {
	if (typeof json.output_text === "string" && json.output_text.trim()) {
		return json.output_text;
	}
	if (Array.isArray(json.steps)) {
		const chunks: string[] = [];
		for (const step of json.steps) {
			if (!step || typeof step !== "object") continue;
			const s = step as { type?: unknown; content?: unknown };
			if (s.type !== "model_output" || !Array.isArray(s.content)) continue;
			for (const item of s.content) {
				if (!item || typeof item !== "object") continue;
				const c = item as { type?: unknown; text?: unknown };
				if (c.type === "text" && typeof c.text === "string") {
					chunks.push(c.text);
				}
			}
		}
		if (chunks.length > 0) {
			return chunks.join("");
		}
	}
	if (Array.isArray(json.candidates) && json.candidates.length > 0) {
		const first = json.candidates[0] as { content?: { parts?: Array<{ text?: unknown }> } };
		const joined = (first?.content?.parts ?? [])
			.map((part) => (typeof part?.text === "string" ? part.text : ""))
			.join("");
		if (joined.trim()) {
			return joined;
		}
	}
	throw new Error("Gemini Interactions response contained no text output");
}

function toFiniteInt(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function createGeminiAdapter(options: {
	apiKey: string;
	baseUrl?: string;
}): AiProviderAdapter {
	return {
		id: "gemini",
		consumesNeurons: false,
		async generateJson(request: AiChatJsonRequest): Promise<AiProviderOutput> {
			const apiKey = options.apiKey.trim();
			if (!apiKey) {
				throw new Error('Missing API key for AI provider "gemini"');
			}
			const endpoint = resolveGeminiInteractionsEndpoint(options.baseUrl);
			const model = normalizeGeminiModelId(request.model);
			const systemInstruction =
				request.schemaMode === "json_schema"
					? request.systemPrompt
					: appendSchemaPrompt(request.systemPrompt, request.jsonSchema);

			const payload: Record<string, unknown> = {
				model,
				store: false,
				system_instruction: systemInstruction,
				input: request.userPrompt,
				generation_config: {
					thinking_level: "low",
				},
			};
			if (request.schemaMode === "json_schema") {
				payload.response_format = {
					type: "text",
					mime_type: "application/json",
					schema: request.jsonSchema,
				};
			}

			const controller = new AbortController();
			const timeoutMs = request.timeoutMs ?? DEFAULT_AI_CALL_TIMEOUT_MS;
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			try {
				const res = await fetch(endpoint, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-goog-api-key": apiKey,
						"Api-Revision": "2026-05-20",
					},
					body: JSON.stringify(payload),
					signal: controller.signal,
				});
				if (!res.ok) {
					const errBody = await res.text().catch(() => "");
					throw new Error(
						`gemini returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 220)}` : ""}`,
					);
				}
				const json = (await res.json()) as Record<string, unknown>;
				const rawText = extractGeminiResponseText(json);
				const usage = (json.usage ?? {}) as Record<string, unknown>;
				const inputTokens =
					toFiniteInt(usage.total_input_tokens) ??
					toFiniteInt(usage.input_tokens) ??
					Math.ceil((systemInstruction.length + request.userPrompt.length) / 4);
				const baseOutputTokens =
					toFiniteInt(usage.total_output_tokens) ??
					toFiniteInt(usage.output_tokens) ??
					Math.round(request.maxTokens * 0.45);
				const outputTokens = baseOutputTokens + (toFiniteInt(usage.total_thought_tokens) ?? 0);

				return {
					rawOutput: rawText,
					promptTokens: inputTokens,
					completionTokens: outputTokens,
				};
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

function resolveAnthropicEndpoint(baseUrl: string | undefined): string {
	const cleaned = (baseUrl?.trim() || "https://api.anthropic.com").replace(/\/+$/, "");
	if (cleaned.endsWith("/messages")) {
		return cleaned;
	}
	if (cleaned.endsWith("/v1")) {
		return `${cleaned}/messages`;
	}
	return `${cleaned}/v1/messages`;
}

export function createAnthropicAdapter(options: {
	apiKey: string;
	baseUrl?: string;
}): AiProviderAdapter {
	return {
		id: "anthropic",
		consumesNeurons: false,
		async generateJson(request: AiChatJsonRequest): Promise<AiProviderOutput> {
			const apiKey = options.apiKey.trim();
			if (!apiKey) {
				throw new Error('Missing API key for AI provider "anthropic"');
			}
			const endpoint = resolveAnthropicEndpoint(options.baseUrl);
			const useToolSchema = request.schemaMode === "json_schema";
			const system = useToolSchema
				? request.systemPrompt
				: appendSchemaPrompt(request.systemPrompt, request.jsonSchema);

			const payload: Record<string, unknown> = {
				model: request.model,
				system,
				messages: [{ role: "user", content: request.userPrompt }],
				max_tokens: Math.max(request.maxTokens, 512),
				temperature: 0,
			};

			if (useToolSchema) {
				payload.tools = [
					{
						name: request.schemaName,
						description: "Return structured JSON matching the schema.",
						input_schema: request.jsonSchema,
					},
				];
				payload.tool_choice = { type: "tool", name: request.schemaName };
			}

			const controller = new AbortController();
			const timeoutMs = request.timeoutMs ?? DEFAULT_AI_CALL_TIMEOUT_MS;
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			try {
				const res = await fetch(endpoint, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-api-key": apiKey,
						"anthropic-version": "2023-06-01",
					},
					body: JSON.stringify(payload),
					signal: controller.signal,
				});
				if (!res.ok) {
					const errBody = await res.text().catch(() => "");
					throw new Error(
						`anthropic returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 220)}` : ""}`,
					);
				}
				const json = (await res.json()) as Record<string, unknown>;
				const blocks = Array.isArray(json.content) ? json.content : [];
				let rawOutput: unknown = null;
				const textChunks: string[] = [];
				for (const item of blocks) {
					if (!item || typeof item !== "object") continue;
					const block = item as { type?: unknown; input?: unknown; text?: unknown };
					if (block.type === "tool_use" && block.input !== undefined) {
						rawOutput = { response: block.input };
						break;
					}
					if (block.type === "text" && typeof block.text === "string") {
						textChunks.push(block.text);
					}
				}
				if (rawOutput === null) {
					const joined = textChunks.join("");
					if (!joined.trim()) {
						throw new Error("Anthropic response contained neither tool_use nor text");
					}
					rawOutput = joined;
				}
				const usage = (json.usage ?? {}) as Record<string, unknown>;
				const promptTokens =
					toFiniteInt(usage.input_tokens) ??
					Math.ceil((system.length + request.userPrompt.length) / 4);
				const completionTokens =
					toFiniteInt(usage.output_tokens) ?? Math.round(request.maxTokens * 0.45);
				return {
					rawOutput,
					promptTokens,
					completionTokens,
				};
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

export class AiProviderRegistry {
	private readonly adapters = new Map<string, AiProviderAdapter>();
	readonly defaultProvider: string;

	constructor(defaultProvider = "workers-ai") {
		this.defaultProvider = defaultProvider;
	}

	register(adapter: AiProviderAdapter): this {
		this.adapters.set(adapter.id.trim().toLowerCase(), adapter);
		return this;
	}

	has(providerId: string): boolean {
		return this.adapters.has(providerId.trim().toLowerCase());
	}

	get(providerId: string): AiProviderAdapter {
		const normalized = providerId.trim().toLowerCase();
		const adapter = this.adapters.get(normalized);
		if (!adapter) {
			const registered = this.listProviders().join(", ") || "none";
			throw new Error(
				`AI provider "${normalized}" is not registered or missing credentials (registered: ${registered})`,
			);
		}
		return adapter;
	}

	listProviders(): string[] {
		return [...this.adapters.keys()];
	}

	parseModelSpec(rawModel: string): { providerId: string; model: string } {
		const trimmed = rawModel.trim();
		const colonIdx = trimmed.indexOf(":");
		if (colonIdx > 0) {
			const prefix = trimmed.slice(0, colonIdx).trim().toLowerCase();
			const rest = trimmed.slice(colonIdx + 1).trim();
			if (rest && (this.adapters.has(prefix) || isBuiltinAiProviderId(prefix))) {
				return { providerId: prefix, model: rest };
			}
		}
		return { providerId: this.defaultProvider, model: trimmed };
	}

	usesWorkersAi(modelSpecs: string[]): boolean {
		return modelSpecs.some((spec) => {
			if (!spec.trim()) return false;
			return this.parseModelSpec(spec).providerId === "workers-ai";
		});
	}

	async runChatJson(
		modelSpec: string,
		request: Omit<AiChatJsonRequest, "model">,
	): Promise<AiProviderRunResult> {
		const { providerId, model } = this.parseModelSpec(modelSpec);
		const adapter = this.get(providerId);
		const timeoutMs = request.timeoutMs ?? DEFAULT_AI_CALL_TIMEOUT_MS;
		const output = await withTimeout(
			adapter.generateJson({ ...request, model, timeoutMs }),
			timeoutMs,
			`${providerId}:${model}`,
		);
		const parsedJson = extractRawJsonCandidate(output.rawOutput);
		const estimatedNeurons = adapter.consumesNeurons
			? estimateWorkersAiNeurons(model, output.promptTokens, output.completionTokens)
			: 0;
		const modelUsedLabel = providerId === "workers-ai" ? model : `${providerId}:${model}`;
		return {
			parsedJson,
			promptTokens: output.promptTokens,
			completionTokens: output.completionTokens,
			providerId,
			model,
			modelUsedLabel,
			estimatedNeurons,
		};
	}
}

export function ensureAiRegistry(aiOrRegistry: Ai | AiProviderRegistry): AiProviderRegistry {
	if (aiOrRegistry instanceof AiProviderRegistry) {
		return aiOrRegistry;
	}
	return new AiProviderRegistry("workers-ai").register(createWorkersAiAdapter(aiOrRegistry));
}

export function resolveStageModel(
	settingsValue: string | null | undefined,
	envValue: string | undefined,
	activeProvider: BuiltinAiProviderId,
	providerDefault: string,
): string {
	const fromSettings = settingsValue?.trim();
	if (fromSettings) {
		return fromSettings;
	}
	const fromEnv = envValue?.trim();
	if (fromEnv) {
		if (activeProvider === "workers-ai") {
			return fromEnv;
		}
		if (fromEnv.startsWith("@cf/") || fromEnv.startsWith("@hf/")) {
			return providerDefault;
		}
		return fromEnv;
	}
	return providerDefault;
}

export async function resolveProviderApiKey(
	providerId: BuiltinAiProviderId,
	env: Env,
	settings: AppSettingsRow,
): Promise<{ apiKey: string; source: AiKeySource; decryptError?: string }> {
	if (providerId === "workers-ai") {
		return { apiKey: "", source: "none" };
	}

	const envKey =
		providerId === "gemini"
			? env.GEMINI_API_KEY?.trim() || env.AI_API_KEY?.trim()
			: providerId === "openai"
				? env.OPENAI_API_KEY?.trim() || env.AI_API_KEY?.trim()
				: providerId === "anthropic"
					? env.ANTHROPIC_API_KEY?.trim() || env.AI_API_KEY?.trim()
					: env.AI_API_KEY?.trim() || env.OPENAI_API_KEY?.trim();

	if (envKey) {
		return { apiKey: envKey, source: "env" };
	}

	if (!settings.encrypted_ai_api_key) {
		return { apiKey: "", source: "none" };
	}

	try {
		const decrypted = await decryptSecretValue(settings.encrypted_ai_api_key, env.SESSION_SECRET);
		const trimmed = decrypted.trim();
		return trimmed ? { apiKey: trimmed, source: "settings" } : { apiKey: "", source: "none" };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		logWarn("Failed to decrypt stored AI provider API key", { providerId, error: message });
		return { apiKey: "", source: "none", decryptError: message };
	}
}

export interface JobsAiRuntime {
	providerId: BuiltinAiProviderId;
	baseUrl: string | null;
	decisionModel: string;
	extractModel: string;
	fallbackModel: string;
	keySource: AiKeySource;
	registry: AiProviderRegistry;
	usesWorkersAi: boolean;
	configured: boolean;
	configError?: string;
}

export async function resolveJobsAiRuntime(
	env: Env,
	settings: AppSettingsRow,
): Promise<JobsAiRuntime> {
	const providerId = resolveAiProviderId(
		settings.ai_provider && settings.ai_provider !== "workers-ai"
			? settings.ai_provider
			: env.AI_PROVIDER || settings.ai_provider,
	);
	const baseUrl = settings.ai_base_url?.trim() || env.AI_BASE_URL?.trim() || null;
	const defaults = JOBSAI_PROVIDER_DEFAULTS[providerId];
	const decisionModel = resolveStageModel(
		settings.ai_decision_model,
		env.AI_DECISION_MODEL,
		providerId,
		defaults.decision,
	);
	const extractModel = resolveStageModel(
		settings.ai_extract_model,
		env.AI_EXTRACT_MODEL,
		providerId,
		defaults.extract,
	);
	const fallbackModel = resolveStageModel(
		settings.ai_fallback_model,
		env.AI_FALLBACK_MODEL,
		providerId,
		defaults.fallback,
	);

	const registry = new AiProviderRegistry(providerId);
	if (env.AI) {
		registry.register(createWorkersAiAdapter(env.AI));
	}

	const keyRes = await resolveProviderApiKey(providerId, env, settings);
	const customBaseUrl = baseUrl || undefined;

	const geminiKey = providerId === "gemini" ? keyRes.apiKey : env.GEMINI_API_KEY?.trim() || "";
	if (geminiKey) {
		registry.register(
			createGeminiAdapter({
				apiKey: geminiKey,
				baseUrl: providerId === "gemini" ? customBaseUrl : undefined,
			}),
		);
	}

	const openaiKey = providerId === "openai" ? keyRes.apiKey : env.OPENAI_API_KEY?.trim() || "";
	if (openaiKey) {
		registry.register(
			createOpenAiAdapter({
				apiKey: openaiKey,
				baseUrl: providerId === "openai" ? customBaseUrl : undefined,
				providerId: "openai",
				isCompatibleEndpoint: false,
			}),
		);
	}

	const anthropicKey =
		providerId === "anthropic" ? keyRes.apiKey : env.ANTHROPIC_API_KEY?.trim() || "";
	if (anthropicKey) {
		registry.register(
			createAnthropicAdapter({
				apiKey: anthropicKey,
				baseUrl: providerId === "anthropic" ? customBaseUrl : undefined,
			}),
		);
	}

	const compatBase = providerId === "openai-compatible" ? baseUrl : env.AI_BASE_URL?.trim() || null;
	if (compatBase) {
		const compatKey =
			providerId === "openai-compatible" ? keyRes.apiKey : env.AI_API_KEY?.trim() || "";
		registry.register(
			createOpenAiAdapter({
				apiKey: compatKey,
				baseUrl: compatBase,
				providerId: "openai-compatible",
				isCompatibleEndpoint: true,
			}),
		);
	}

	const usesWorkersAi = registry.usesWorkersAi([decisionModel, extractModel, fallbackModel]);
	const referencedProviders = new Set<string>([
		registry.parseModelSpec(decisionModel).providerId,
		registry.parseModelSpec(extractModel).providerId,
		...(fallbackModel.trim() ? [registry.parseModelSpec(fallbackModel).providerId] : []),
	]);

	let configured = true;
	let configError: string | undefined;
	for (const refProvider of referencedProviders) {
		if (!registry.has(refProvider)) {
			configured = false;
			if (refProvider === "openai-compatible") {
				configError =
					"OpenAI-Compatible provider requires a Base URL in Admin Settings or AI_BASE_URL.";
			} else if (refProvider === "workers-ai") {
				configError = "Workers AI binding (env.AI) is not available.";
			} else {
				configError = `AI provider "${refProvider}" is selected without an API key. Add one in Admin Settings or Worker secrets.`;
			}
			break;
		}
	}

	return {
		providerId,
		baseUrl,
		decisionModel,
		extractModel,
		fallbackModel,
		keySource: keyRes.source,
		registry,
		usesWorkersAi,
		configured,
		configError,
	};
}
