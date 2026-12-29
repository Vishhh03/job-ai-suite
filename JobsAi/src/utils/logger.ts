export function logInfo(message: string, details?: Record<string, unknown>): void {
	console.log(
		JSON.stringify({
			level: "info",
			message,
			timestamp: new Date().toISOString(),
			...details,
		}),
	);
}

export function logWarn(message: string, details?: Record<string, unknown>): void {
	console.warn(
		JSON.stringify({
			level: "warn",
			message,
			timestamp: new Date().toISOString(),
			...details,
		}),
	);
}

export function logError(message: string, error: unknown, details?: Record<string, unknown>): void {
	console.error(
		JSON.stringify({
			level: "error",
			message,
			timestamp: new Date().toISOString(),
			error: error instanceof Error ? error.message : String(error),
			...details,
		}),
	);
}
