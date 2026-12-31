import type * as NodeZlib from "node:zlib";
import type { StreamEventShape } from "./types.ts";

const REQUEST_COMPRESSION_ZSTD_LEVEL = 3;

type ProcessWithBuiltinModule = typeof process & {
	getBuiltinModule?: (id: "node:zlib") => typeof NodeZlib;
};

export function compressRequestBodyZstd(bodyJson: string): Uint8Array | null {
	const zlib = (process as ProcessWithBuiltinModule).getBuiltinModule?.(
		"node:zlib",
	);
	if (!zlib || typeof zlib.zstdCompressSync !== "function") return null;
	try {
		const compressed = zlib.zstdCompressSync(bodyJson, {
			params: {
				[zlib.constants.ZSTD_c_compressionLevel]:
					REQUEST_COMPRESSION_ZSTD_LEVEL,
			},
		});
		return new Uint8Array(
			compressed.buffer,
			compressed.byteOffset,
			compressed.byteLength,
		);
	} catch {
		return null;
	}
}

export function sleep(
	ms: number,
	signal: AbortSignal | undefined,
): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new Error("Request was aborted"));
			return;
		}

		let settled = false;
		const onAbort = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			signal?.removeEventListener("abort", onAbort);
			reject(new Error("Request was aborted"));
		};
		const timeout = setTimeout(() => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
		if (signal?.aborted) onAbort();
	});
}

export function normalizeTimeoutMs(
	value: number | undefined,
	optionName: string,
): number | undefined {
	if (value === undefined) return undefined;
	if (!Number.isFinite(value) || value < 0) {
		throw new Error(`Invalid ${optionName}: ${String(value)}`);
	}
	return Math.floor(value);
}

export function combineAbortSignals(signals: Array<AbortSignal | undefined>): {
	signal: AbortSignal;
	cleanup: () => void;
} {
	const controller = new AbortController();
	const listeners: Array<{ signal: AbortSignal; listener: () => void }> = [];
	for (const signal of signals) {
		if (!signal) continue;
		if (signal.aborted) {
			controller.abort(signal.reason);
			break;
		}
		const listener = () => controller.abort(signal.reason);
		signal.addEventListener("abort", listener);
		listeners.push({ signal, listener });
	}
	return {
		signal: controller.signal,
		cleanup: () => {
			for (const { signal, listener } of listeners)
				signal.removeEventListener("abort", listener);
		},
	};
}

export function createSSESetupTimeout(timeoutMs: number): {
	signal: AbortSignal;
	clear: () => void;
	error: () => Error | undefined;
} {
	const controller = new AbortController();
	let error: Error | undefined;
	const timeout = setTimeout(() => {
		error = new Error(`Codex SSE setup timed out after ${timeoutMs}ms`);
		controller.abort(error);
	}, timeoutMs);
	return {
		signal: controller.signal,
		clear: () => clearTimeout(timeout),
		error: () => error,
	};
}

// A chunked HTTP/1.1 response may still owe the pool its final terminator.
// Never make the completed generation wait for that cleanup.
async function finishChunkedBody(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	signal?: AbortSignal,
) {
	const cancel = () => {
		void reader.cancel().catch(() => {});
	};
	const timer = setTimeout(cancel, 100);
	signal?.addEventListener("abort", cancel, { once: true });
	try {
		let remaining = "data: [DONE]\r\n\r\n".length;
		while (!signal?.aborted) {
			const { done, value } = await reader.read();
			if (done) return;
			if (!value.length || value.length > remaining) break;
			remaining -= value.length;
		}
		cancel();
	} catch {
		// Cleanup cannot change the completed response.
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", cancel);
		reader.releaseLock();
	}
}

export async function* parseSSE(
	response: Response,
	signal?: AbortSignal,
	idleTimeoutMs?: number,
): AsyncIterable<StreamEventShape> {
	if (!response.body) return;

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let offset = 0;
	let pendingCR = false;
	let completed = false;
	let waitingSince = performance.now();
	const onAbort = () => {
		void reader.cancel().catch(() => {});
	};
	signal?.addEventListener("abort", onAbort, { once: true });

	try {
		while (true) {
			if (signal?.aborted) {
				throw new Error("Request was aborted");
			}
			let idleTimer: ReturnType<typeof setTimeout> | undefined;
			const read = reader.read();
			const { done, value } =
				idleTimeoutMs === undefined || idleTimeoutMs <= 0
					? await read
					: await Promise.race([
							read,
							new Promise<never>((_resolve, reject) => {
								idleTimer = setTimeout(
									() =>
										reject(
											new Error(
												`Codex SSE stream idle timeout after ${idleTimeoutMs}ms`,
											),
										),
									Math.max(
										0,
										idleTimeoutMs - (performance.now() - waitingSince),
									),
								);
							}),
						]).finally(() => {
							if (idleTimer) clearTimeout(idleTimer);
						});
			if (signal?.aborted) {
				throw new Error("Request was aborted");
			}
			let incoming = done
				? decoder.decode()
				: decoder.decode(value, { stream: true });
			if (pendingCR) {
				if (incoming.length > 0) {
					incoming =
						incoming.charCodeAt(0) === 10
							? `\n${incoming.slice(1)}`
							: `\n${incoming}`;
					pendingCR = false;
				} else if (done) {
					incoming = "\n";
					pendingCR = false;
				}
			}
			if (incoming.length > 0) {
				if (!done && incoming.charCodeAt(incoming.length - 1) === 13) {
					pendingCR = true;
					incoming = incoming.slice(0, -1);
				}
				if (incoming.includes("\r")) {
					incoming = incoming.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
				}
				if (incoming.length > 0) {
					if (offset > 0 && offset === buffer.length) {
						buffer = incoming;
						offset = 0;
					} else {
						buffer += incoming;
					}
				}
			}
			if (done) {
				if (pendingCR) {
					buffer += "\n";
					pendingCR = false;
				}
				if (offset < buffer.length && buffer.slice(offset).trim()) {
					buffer += "\n\n";
				}
			}
			let idx = buffer.indexOf("\n\n", offset);
			while (idx !== -1) {
				const chunk = buffer.slice(offset, idx);
				offset = idx + 2;
				let singleData: string | undefined;
				let dataLines: string[] | undefined;
				let lineStart = 0;
				while (lineStart <= chunk.length) {
					const lineEnd = chunk.indexOf("\n", lineStart);
					const end = lineEnd === -1 ? chunk.length : lineEnd;
					if (end - lineStart >= 5 && chunk.startsWith("data:", lineStart)) {
						const lineData = chunk.slice(lineStart + 5, end).trim();
						if (dataLines) {
							dataLines.push(lineData);
						} else if (singleData !== undefined) {
							dataLines = [singleData, lineData];
						} else {
							singleData = lineData;
						}
					}
					if (lineEnd === -1) break;
					lineStart = lineEnd + 1;
				}
				const data = dataLines
					? dataLines.join("\n").trim()
					: singleData?.trim();
				if (data && data !== "[DONE]") {
					try {
						const event = JSON.parse(data) as StreamEventShape;
						completed = event?.type === "response.completed";
						yield event;
					} catch {
						// Codex ignores malformed individual events and keeps the live stream.
					}
					waitingSince = performance.now();
				}
				idx = buffer.indexOf("\n\n", offset);
			}
			if (offset === buffer.length) {
				buffer = "";
				offset = 0;
			} else if (offset >= 64 * 1024) {
				buffer = buffer.slice(offset);
				offset = 0;
			}
			if (done) break;
		}
	} finally {
		signal?.removeEventListener("abort", onAbort);
		if (
			completed &&
			!signal?.aborted &&
			response.headers.get("transfer-encoding")?.toLowerCase() === "chunked"
		) {
			void finishChunkedBody(reader, signal);
		} else {
			onAbort();
			reader.releaseLock();
		}
	}
}
