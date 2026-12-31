import { resolve, join } from "node:path";
import { writeFile } from "node:fs/promises";

const root = resolve(import.meta.dirname, "../..");
const source = (name) => join(root, "pi/extensions", name, "src");
const wire = source("codex-wire");
const provider = join(root, "shared/codex-provider");
const output = join(root, "roam/plugins/codex-provider/shared");
const build = await Bun.build({
	entrypoints: [join(import.meta.dirname, "codex-transport.ts")],
	target: "node",
	external: ["ws", "https-proxy-agent", "proxy-from-env"],
	minifyWhitespace: true,
	plugins: [
		{
			name: "codex-sources",
			setup(builder) {
				// Use Durable's session cleanup registry, not a private bundled pi-ai.
				builder.onResolve({ filter: /^@earendil-works\/pi-ai$/ }, () => ({
					path: "@earendil-works/pi-roam/v1/worker",
					external: true,
				}));
				builder.onResolve({ filter: /\/node-runtime\.ts$/ }, () => ({
					path: join(output, "../scripts/worker-runtime.mjs"),
				}));
				builder.onResolve(
					{ filter: /^@howaboua\/pi-codex-wire\/audio$/ },
					() => ({ path: join(wire, "audio.ts") }),
				);
				// Hosts stage these beside the code that imports them.
				builder.onResolve(
					{ filter: /\/(codex-auth|shared)\// },
					({ path, resolveDir }) => {
						const file = resolve(resolveDir, path).replace(/\.js$/, ".ts");
						for (const [staged, authored] of [
							[join(provider, "codex-auth"), join(root, "shared/codex-auth")],
							[join(wire, "shared"), join(root, "shared/codex-audio")],
						])
							if (file.startsWith(staged))
								return { path: file.replace(staged, authored) };
					},
				);
			},
		},
	],
});
if (!build.success || build.outputs.length !== 1)
	throw new AggregateError(build.logs, "Could not bundle Codex transport");
const bundle = await build.outputs[0].text();
// Roam refuses this at load. It means an import reached the terminal app.
if (bundle.includes("import.meta.url"))
	throw new Error("The Codex transport bundle includes terminal-only code");
await writeFile(join(output, "codex-transport.js"), bundle);
await writeFile(
	join(output, "codex-transport.d.ts"),
	`import type { Provider } from "@earendil-works/pi-roam/v1";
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
`,
);
