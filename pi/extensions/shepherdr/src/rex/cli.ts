import { spawn } from "node:child_process";

const MIN_REX_API_REVISION = 31;
const DEFAULT_REX_TIMEOUT_MS = 10_000;
const MAX_CLI_OUTPUT_BYTES = 8 * 1024 * 1024;

export type RexErrorKind = "not_found" | "session_not_found" | "unavailable";

export class RexError extends Error {
	readonly kind: RexErrorKind | undefined;
	constructor(message: string, kind?: RexErrorKind, options?: ErrorOptions) {
		super(message, options);
		this.name = "RexError";
		this.kind = kind;
	}
}

export interface RexServerStatus {
	host_id: string;
	api_revision: number;
}

export interface RexHostCatalogueEntry {
	id: string;
	label: string;
	endpoints: string[];
	host_id?: string;
}

export interface RexSessionSummary {
	session_id: string;
	label: string;
}

export interface RexBlockSummary {
	block_id: string;
	label?: string;
	creator_name?: string;
	flavor?: string;
	host_id?: string;
	placement?: string;
	window_id?: string;
}

interface RexViewWindow {
	window_id: string;
	label?: string;
	tiled_zoomed_block_id?: string;
	tiled_blocks: RexViewBlock[];
	layers: Array<{
		layer_id: string;
		kind: string;
		blocks: Array<{
			block_id: string;
			label?: string;
			creator_name?: string;
			flavor?: string;
			host_id?: string;
		}>;
	}>;
}

interface RexViewBlock {
	block_id: string;
	rect: [number, number, number, number];
}

export interface RexSessionView {
	session_id: string;
	label?: string;
	windows?: RexViewWindow[] | null;
}

export interface RexProgramStatusRecord {
	id?: string;
	state: string;
	app?: string;
	effective_app?: string;
	title?: string;
	msg?: string;
	updated_at?: string;
}

export interface RexEventEnvelope {
	type: string;
	sessionId?: string;
	blockId?: string;
	creatorName?: string;
	name?: string;
	payload: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return value as Record<string, unknown>;
}

function readRect(
	value: unknown,
): [number, number, number, number] | undefined {
	if (!Array.isArray(value) || value.length < 4) return undefined;
	const rect = value.slice(0, 4).map(Number);
	if (rect.some((part) => !Number.isFinite(part))) return undefined;
	return [rect[0]!, rect[1]!, rect[2]!, rect[3]!];
}

function walkLayout(node: unknown, blocks: RexViewBlock[]): void {
	const record = asRecord(node);
	const blockId = record["block_id"];
	if (typeof blockId === "string" && blockId) {
		blocks.push({
			block_id: blockId,
			rect: readRect(record["rect"]) ?? [0, 0, 1, 1],
		});
		return;
	}
	const split = asRecord(record["split"]);
	if (!split["before"] && !split["after"]) return;
	walkLayout(split["before"], blocks);
	walkLayout(split["after"], blocks);
}

function tiledBlocks(layersRaw: unknown): RexViewBlock[] {
	if (!Array.isArray(layersRaw) || layersRaw.length === 0) return [];
	const layers = layersRaw.map(asRecord);
	const tiled = layers.find((layer) => layer["kind"] === "tiled") ?? layers[0]!;
	const blocks: RexViewBlock[] = [];
	walkLayout(tiled["layout"], blocks);
	return blocks;
}

function classifyRexFailure(stderr: string): RexErrorKind | undefined {
	if (/\bcode=session_not_found\b/.test(stderr)) return "session_not_found";
	if (/\bcode=not_found\b/.test(stderr)) return "not_found";
	if (
		/ENOENT|ECONNREFUSED|connection refused|could not be reached|connecting to rex server|no such host|dial (?:unix|tcp)|no such file|not running|could not connect|autostart/i.test(
			stderr,
		)
	)
		return "unavailable";
	return undefined;
}

function formatTimeoutArg(timeoutMs: number): string {
	const seconds = Math.max(1, Math.ceil(timeoutMs / 1000));
	return `--timeout=${seconds}s`;
}

function formatServerArg(server: string): string {
	const trimmed = server.trim();
	// oxlint-disable-next-line no-control-regex -- Reject control characters in Rex server selectors.
	if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
		throw new RexError("Invalid Rex server selector", "unavailable");
	}
	return `--server=${trimmed}`;
}

function runRex(
	args: string[],
	options: {
		server?: string;
		timeoutMs?: number;
		signal?: AbortSignal;
		input?: string;
	} = {},
): Promise<string> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_REX_TIMEOUT_MS;
	const fullArgs = [
		...(options.server ? [formatServerArg(options.server)] : []),
		...args,
		"--autostart=false",
		formatTimeoutArg(timeoutMs),
	];
	return new Promise((resolve, reject) => {
		if (options.signal?.aborted) {
			reject(options.signal.reason ?? new RexError("Rex command cancelled"));
			return;
		}
		const child = spawn("rex", fullArgs, {
			stdio: ["pipe", "pipe", "pipe"],
			env: process.env,
		});
		let stdout = "";
		let stderr = "";
		let stdoutBytes = 0;
		let settled = false;
		const finish = (error?: Error, result?: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			options.signal?.removeEventListener("abort", onAbort);
			if (error) reject(error);
			else resolve(result ?? "");
		};
		const killChild = () => {
			try {
				child.kill("SIGTERM");
			} catch {
				// Process already exited.
			}
		};
		const onAbort = () => {
			killChild();
			finish(
				options.signal?.reason instanceof Error
					? options.signal.reason
					: new RexError("Rex command cancelled"),
			);
		};
		const timer = setTimeout(() => {
			killChild();
			finish(
				new RexError(
					`Rex command timed out after ${Math.ceil(timeoutMs / 1000)}s: rex ${args[0] ?? ""}`,
					"unavailable",
				),
			);
		}, timeoutMs + 2_000);
		timer.unref();
		options.signal?.addEventListener("abort", onAbort, { once: true });
		child.stdin.on("error", (error) => {
			if (!("code" in error && error.code === "EPIPE")) finish(error);
		});
		child.stdin.end(options.input);
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			stdoutBytes += Buffer.byteLength(chunk);
			if (stdoutBytes > MAX_CLI_OUTPUT_BYTES) {
				killChild();
				finish(new RexError("Rex command output exceeded size limit"));
				return;
			}
			stdout += chunk;
		});
		child.stderr.on("data", (chunk: string) => {
			if (stderr.length < 16_384) stderr += chunk;
		});
		child.on("error", (error: NodeJS.ErrnoException) => {
			finish(
				new RexError(
					error.code === "ENOENT"
						? "Rex CLI is not installed or not on PATH"
						: `Failed to run Rex CLI: ${error.message}`,
					"unavailable",
					{ cause: error },
				),
			);
		});
		child.on("close", (code, sig) => {
			if (code === 0) {
				finish(undefined, stdout);
				return;
			}
			const detail = stderr.trim() || `exit ${sig ?? code ?? "unknown"}`;
			finish(
				new RexError(
					`Rex command failed (${args.slice(0, 3).join(" ")}): ${detail}`,
					classifyRexFailure(detail),
				),
			);
		});
	});
}

async function runRexJson(
	args: string[],
	options: {
		server?: string;
		timeoutMs?: number;
		signal?: AbortSignal;
		input?: string;
	} = {},
): Promise<unknown> {
	const raw = await runRex(args, options);
	const trimmed = raw.trim();
	if (!trimmed) return {};
	try {
		return JSON.parse(trimmed);
	} catch (error) {
		throw new RexError(
			`Rex CLI returned invalid JSON for ${args.slice(0, 3).join(" ")}`,
			undefined,
			{ cause: error },
		);
	}
}

export async function rexApiCall(
	method: string,
	params?: Record<string, unknown>,
	options: {
		server?: string;
		sessionId?: string;
		timeoutMs?: number;
		signal?: AbortSignal;
	} = {},
): Promise<Record<string, unknown>> {
	const args = ["api", "call"];
	if (options.sessionId) args.push("-s", options.sessionId);
	args.push(method);
	if (params === undefined) return asRecord(await runRexJson(args, options));
	return asRecord(
		await runRexJson([...args, "-"], {
			...options,
			input: JSON.stringify(params),
		}),
	);
}

export async function rexBlockCall(
	sessionId: string,
	blockId: string,
	method: string,
	params?: Record<string, unknown>,
	options: { server?: string; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Record<string, unknown>> {
	const args = ["block", "call", "-s", sessionId, "-b", blockId, method];
	if (params === undefined) return asRecord(await runRexJson(args, options));
	return asRecord(
		await runRexJson([...args, "-"], {
			...options,
			input: JSON.stringify(params),
		}),
	);
}

export async function rexCapture(
	sessionId: string,
	blockId: string,
	options: { server?: string; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
	return runRex(["capture", "-s", sessionId, "-b", blockId, "--trim"], options);
}

export async function rexHostsList(
	signal?: AbortSignal,
): Promise<RexHostCatalogueEntry[]> {
	const result = asRecord(
		await runRexJson(["hosts", "list", "--json"], {
			timeoutMs: 5_000,
			...(signal ? { signal } : {}),
		}),
	);
	const hosts = result["hosts"];
	if (!Array.isArray(hosts)) return [];
	return hosts.flatMap((entry) => {
		const wrapper = asRecord(entry);
		const host = asRecord(wrapper["host"]);
		const id = host["id"];
		const label = host["label"];
		if (
			typeof id !== "string" ||
			!id.trim() ||
			typeof label !== "string" ||
			!label.trim()
		)
			return [];
		const endpointsRaw = host["endpoints"];
		const endpoints = Array.isArray(endpointsRaw)
			? endpointsRaw.filter(
					(value): value is string =>
						typeof value === "string" && value.trim().length > 0,
				)
			: [];
		return [
			{
				id: id.trim(),
				label: label.trim(),
				endpoints,
				...(typeof host["host_id"] === "string" && host["host_id"].trim()
					? { host_id: host["host_id"].trim() }
					: {}),
			},
		];
	});
}

export async function rexServerStatus(
	signal?: AbortSignal,
	server?: string,
	timeoutMs = 5_000,
): Promise<RexServerStatus> {
	let status: Record<string, unknown>;
	try {
		status = await rexApiCall("server.status", undefined, {
			timeoutMs,
			...(server ? { server } : {}),
			...(signal ? { signal } : {}),
		});
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new RexError(
			server
				? `Shepherdr could not connect to Rex host ${JSON.stringify(server)}: ${reason}.`
				: `Shepherdr could not connect to Rex: ${reason}. Start Rex and run /herdr to retry.`,
			"unavailable",
			{ cause: error },
		);
	}
	const revision = status["api_revision"];
	if (typeof revision !== "number" || revision < MIN_REX_API_REVISION) {
		throw new RexError(
			server
				? `Rex host ${JSON.stringify(server)} requires Rex API revision ${MIN_REX_API_REVISION} or newer (found ${typeof revision === "number" ? revision : "none"}).`
				: `Shepherdr requires Rex API revision ${MIN_REX_API_REVISION} or newer (found ${typeof revision === "number" ? revision : "none"}). Update Rex and restart Pi.`,
			"unavailable",
		);
	}
	const hostId = status["host_id"];
	if (typeof hostId !== "string" || !hostId.trim()) {
		throw new RexError(
			server
				? `Rex host ${JSON.stringify(server)} did not report host_id. Ensure the remote Rex server has a state directory.`
				: "Shepherdr requires Rex to report host_id. Ensure the local Rex server has a state directory and restart Rex.",
			"unavailable",
		);
	}
	return { host_id: hostId, api_revision: revision };
}

export async function rexResolveBlockSession(
	blockId: string,
	signal?: AbortSignal,
	server?: string,
): Promise<string | undefined> {
	const result = await rexApiCall(
		"target.resolve",
		{ kinds: ["session"], queries: [blockId] },
		{
			timeoutMs: 5_000,
			...(server ? { server } : {}),
			...(signal ? { signal } : {}),
		},
	);
	const results = result["results"];
	if (!Array.isArray(results) || results.length === 0) return undefined;
	const first = asRecord(results[0]);
	if (first["status"] !== "resolved") return undefined;
	const target = asRecord(first["target"]);
	const sessionId = target["session_id"];
	return typeof sessionId === "string" && sessionId ? sessionId : undefined;
}

export async function rexSessionList(
	signal?: AbortSignal,
	server?: string,
): Promise<RexSessionSummary[]> {
	const result = await rexApiCall("session.list", undefined, {
		timeoutMs: 5_000,
		...(server ? { server } : {}),
		...(signal ? { signal } : {}),
	});
	const sessions = result["sessions"];
	if (!Array.isArray(sessions)) return [];
	return sessions.flatMap((entry) => {
		const record = asRecord(entry);
		const session_id = record["session_id"];
		const label = record["label"];
		if (typeof session_id !== "string" || !session_id) return [];
		return [
			{ session_id, label: typeof label === "string" ? label : session_id },
		];
	});
}

export async function rexSessionView(
	sessionId: string,
	signal?: AbortSignal,
	server?: string,
): Promise<RexSessionView> {
	const result = await rexApiCall("session.view", undefined, {
		sessionId,
		timeoutMs: 5_000,
		...(server ? { server } : {}),
		...(signal ? { signal } : {}),
	});
	const windowsRaw = result["windows"];
	const windows: RexViewWindow[] = Array.isArray(windowsRaw)
		? windowsRaw.flatMap((entry) => {
				const win = asRecord(entry);
				const window_id = win["window_id"];
				if (typeof window_id !== "string" || !window_id) return [];
				const layersRaw = win["layers"];
				const layers = Array.isArray(layersRaw)
					? layersRaw.flatMap((layerEntry) => {
							const layer = asRecord(layerEntry);
							const layer_id = layer["layer_id"];
							const kind = layer["kind"];
							if (typeof layer_id !== "string") return [];
							const blocksRaw = layer["blocks"];
							const blocks = Array.isArray(blocksRaw)
								? blocksRaw.flatMap((blockEntry) => {
										const block = asRecord(blockEntry);
										const block_id = block["block_id"];
										if (typeof block_id !== "string" || !block_id) return [];
										return [
											{
												block_id,
												...(typeof block["label"] === "string"
													? { label: block["label"] }
													: {}),
												...(typeof block["creator_name"] === "string"
													? { creator_name: block["creator_name"] }
													: {}),
												...(typeof block["flavor"] === "string"
													? { flavor: block["flavor"] }
													: {}),
												...(typeof block["host_id"] === "string"
													? { host_id: block["host_id"] }
													: {}),
											},
										];
									})
								: [];
							return [
								{
									layer_id,
									kind: typeof kind === "string" ? kind : "tiled",
									blocks,
								},
							];
						})
					: [];
				return [
					{
						window_id,
						...(typeof win["label"] === "string"
							? { label: win["label"] }
							: {}),
						...(typeof win["tiled_zoomed_block_id"] === "string"
							? { tiled_zoomed_block_id: win["tiled_zoomed_block_id"] }
							: {}),
						tiled_blocks: tiledBlocks(layersRaw),
						layers,
					},
				];
			})
		: [];
	return {
		session_id:
			typeof result["session_id"] === "string"
				? result["session_id"]
				: sessionId,
		...(typeof result["label"] === "string" ? { label: result["label"] } : {}),
		windows,
	};
}

export async function rexSessionListBlocks(
	sessionId: string,
	signal?: AbortSignal,
	server?: string,
): Promise<RexBlockSummary[]> {
	const result = await rexApiCall("session.list_blocks", undefined, {
		sessionId,
		timeoutMs: 5_000,
		...(server ? { server } : {}),
		...(signal ? { signal } : {}),
	});
	const blocks = result["blocks"];
	if (!Array.isArray(blocks)) return [];
	return blocks.flatMap((entry) => {
		const block = asRecord(entry);
		const block_id = block["block_id"];
		if (typeof block_id !== "string" || !block_id) return [];
		return [
			{
				block_id,
				...(typeof block["label"] === "string"
					? { label: block["label"] }
					: {}),
				...(typeof block["creator_name"] === "string"
					? { creator_name: block["creator_name"] }
					: {}),
				...(typeof block["flavor"] === "string"
					? { flavor: block["flavor"] }
					: {}),
				...(typeof block["host_id"] === "string"
					? { host_id: block["host_id"] }
					: {}),
				...(typeof block["placement"] === "string"
					? { placement: block["placement"] }
					: {}),
				...(typeof block["window_id"] === "string"
					? { window_id: block["window_id"] }
					: {}),
			},
		];
	});
}

export async function rexCloseBlock(
	sessionId: string,
	blockId: string,
	signal?: AbortSignal,
	server?: string,
): Promise<void> {
	try {
		await rexApiCall(
			"block.close",
			{ session_id: sessionId, block_id: blockId, undoable: false },
			{
				sessionId,
				timeoutMs: 5_000,
				...(server ? { server } : {}),
				...(signal ? { signal } : {}),
			},
		);
	} catch (error) {
		if (
			error instanceof RexError &&
			(error.kind === "not_found" || error.kind === "session_not_found")
		)
			return;
		throw error;
	}
}

function parseRexEventLine(line: string): RexEventEnvelope | undefined {
	const trimmed = line.trim();
	if (!trimmed) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch {
		return undefined;
	}
	const root = asRecord(parsed);
	const rootType = root["type"];
	if (typeof rootType !== "string") return undefined;
	const rootPayload = asRecord(root["payload"]);
	if (rootType === "session_event") {
		const sessionId =
			typeof rootPayload["session_id"] === "string"
				? rootPayload["session_id"]
				: undefined;
		const inner = asRecord(rootPayload["event"]);
		const innerType = inner["type"];
		if (typeof innerType !== "string") return undefined;
		const innerPayload = asRecord(inner["payload"]);
		if (innerType === "block_event") {
			const blockId =
				typeof innerPayload["block_id"] === "string"
					? innerPayload["block_id"]
					: undefined;
			const creatorName =
				typeof innerPayload["creator_name"] === "string"
					? innerPayload["creator_name"]
					: undefined;
			const name =
				typeof innerPayload["name"] === "string"
					? innerPayload["name"]
					: undefined;
			return {
				type: "block_event",
				...(sessionId ? { sessionId } : {}),
				...(blockId ? { blockId } : {}),
				...(creatorName ? { creatorName } : {}),
				...(name ? { name } : {}),
				payload: asRecord(innerPayload["payload"]),
			};
		}
		const blockId =
			typeof innerPayload["block_id"] === "string"
				? innerPayload["block_id"]
				: undefined;
		return {
			type: innerType,
			...(sessionId ? { sessionId } : {}),
			...(blockId ? { blockId } : {}),
			payload: innerPayload,
		};
	}
	return {
		type: rootType,
		payload: rootPayload,
	};
}

export interface RexEventStream {
	closed: Promise<Error | undefined>;
	close(): void;
}

export function spawnRexEvents(options: {
	server?: string;
	sessionId?: string;
	signal?: AbortSignal;
	onEvent: (event: RexEventEnvelope) => void;
}): RexEventStream {
	const args = [
		...(options.server ? [formatServerArg(options.server)] : []),
		"events",
		"--json",
		"--autostart=false",
		"--timeout=10s",
	];
	if (options.sessionId) args.push("-s", options.sessionId);
	else args.push("--all");
	const child = spawn("rex", args, {
		stdio: ["ignore", "pipe", "pipe"],
		env: process.env,
	});
	let buffer = "";
	let stderr = "";
	let stopped = false;
	const stop = () => {
		if (stopped) return;
		stopped = true;
		options.signal?.removeEventListener("abort", stop);
		try {
			child.kill("SIGTERM");
		} catch {
			// Process already exited.
		}
	};
	options.signal?.addEventListener("abort", stop, { once: true });
	if (options.signal?.aborted) stop();
	child.stdout.setEncoding("utf8");
	child.stderr.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		buffer += chunk;
		if (buffer.length > MAX_CLI_OUTPUT_BYTES) {
			stop();
			return;
		}
		let newline = buffer.indexOf("\n");
		while (newline >= 0) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			const event = parseRexEventLine(line);
			if (event) options.onEvent(event);
			newline = buffer.indexOf("\n");
		}
	});
	child.stderr.on("data", (chunk: string) => {
		if (stderr.length < 4096) stderr += chunk;
	});
	const closed = new Promise<Error | undefined>((resolve) => {
		let done = false;
		const finish = (error?: Error) => {
			if (done) return;
			done = true;
			options.signal?.removeEventListener("abort", stop);
			resolve(error);
		};
		child.on("error", (error) => {
			if (stopped) finish(undefined);
			else
				finish(
					new RexError(
						`Rex event stream failed: ${error.message}`,
						"unavailable",
						{ cause: error },
					),
				);
		});
		child.on("close", (code, sig) => {
			if (stopped) finish(undefined);
			else {
				const detail = stderr.trim() || `exit ${sig ?? code ?? "unknown"}`;
				finish(
					new RexError(
						`Rex event stream closed: ${detail}`,
						classifyRexFailure(detail),
					),
				);
			}
		});
	});
	return { closed, close: stop };
}
