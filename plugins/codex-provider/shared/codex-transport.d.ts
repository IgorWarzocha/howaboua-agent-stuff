import type { Provider } from "@earendil-works/pi-roam/v1";
import type { ImageProcessor, Usage } from "@earendil-works/pi-roam/v1/worker";
export declare function prepareRequestAudioInput<T>(
	input: readonly T[],
	supportsAudio: boolean,
): T[];
export declare function prepareLiteImages(
	body: unknown,
	images: ImageProcessor,
	sessionId: string | undefined,
): Promise<unknown>;
export declare function createCodexRequestId(): string;
type RunIdentity = {
	turnId: string;
	windowNumber: number;
	contextWindowId: string;
};
export declare function beginCodexRun(
	sessionId: string,
	identity: RunIdentity | undefined,
): void;
export declare function holdCodexRequest(sessionId: string): boolean;
export declare function refreshCodexCache(
	model: Parameters<Provider["stream"]>[0],
	options: NonNullable<Parameters<Provider["stream"]>[2]>,
	rewrite: (body: Record<string, unknown>) => Promise<Record<string, unknown>>,
): Promise<Usage | undefined>;
export declare function compactCodex(
	model: Parameters<Provider["stream"]>[0],
	context: Parameters<Provider["stream"]>[1],
	options: NonNullable<Parameters<Provider["streamSimple"]>[2]> & {
		requiredCompaction: boolean;
	},
	responsesLite: boolean,
	keep: { tokens: number; skip: (text: string) => boolean },
): Promise<{ usage: Usage; window: Record<string, unknown>[] }>;
export declare function inputText(item: unknown): string;
export declare function isWebSocketSseFallbackActive(
	sessionId: string | undefined,
): boolean;
export type TransportDiagnostics = {
	websocket?: boolean;
	socketReused?: boolean;
	continuation?: string;
	sse?: boolean;
	retries?: number;
	fallback?: boolean;
};
export declare function codexTransport(
	responsesLite: boolean,
	diagnostics: TransportDiagnostics | undefined,
): Pick<Provider, "stream" | "streamSimple">;
