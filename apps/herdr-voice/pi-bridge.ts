// herdr-voice-managed-bridge v1
import { type FSWatcher, watch } from "node:fs";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	unlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";

const FALLBACK_POLL_MS = 1_000;
const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function voiceBridge(pi: ExtensionAPI) {
	const agentDir = getAgentDir();
	const inbox = join(agentDir, "runtime", "herdr-voice-requests");
	const receipts = join(agentDir, "runtime", "voice-requests");
	const { HC_TERMINAL_ID: terminalId } = process.env;
	let watcher: FSWatcher | undefined;
	let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
	let draining: Promise<void> | undefined;
	let drainRequested = false;
	let generation = 0;
	let stopped = false;
	const handled = new Set<string>();

	async function stopWatching() {
		generation += 1;
		stopped = true;
		watcher?.close();
		watcher = undefined;
		clearTimeout(fallbackTimer);
		fallbackTimer = undefined;
		drainRequested = false;
		await draining;
	}

	async function start(
		provider: string,
		requestId: string,
		ctx: ExtensionContext,
	) {
		if (
			stopped ||
			!uuid.test(requestId) ||
			!["grok", "openai", "gemini"].includes(provider) ||
			handled.has(requestId)
		)
			return;
		handled.add(requestId);
		const receipt = join(receipts, `${requestId}.json`);
		// Also cleans up requests whose caller disconnected before reading the receipt.
		const cleanup = setTimeout(() => {
			handled.delete(requestId);
			void unlink(receipt).catch(() => {});
		}, 90_000);
		cleanup.unref();
		const commands = new Set(
			pi
				.getCommands()
				.filter((command) => command.source === "extension")
				.map((command) => command.name),
		);
		if (!commands.has("live-voice")) {
			await mkdir(receipts, { recursive: true, mode: 0o700 });
			const temporary = `${receipt}.tmp`;
			await writeFile(
				temporary,
				JSON.stringify({
					version: 1,
					requestId,
					sessionId: ctx.sessionManager.getSessionId(),
					terminalId,
					provider,
					running: false,
					urls: [],
					error:
						"Install @howaboua/pi-live-voice and run /reload before starting voice.",
				}),
				{ mode: 0o600 },
			);
			await rename(temporary, receipt);
			return;
		}
		// Expansion is required: without it this is model input, not a slash command.
		pi.sendUserMessage(`/live-voice server ensure ${requestId} ${provider}`, {
			expandPromptTemplates: true,
		});
	}

	pi.registerCommand("herdr-voice-start", {
		description: "Start the selected voice server for Herdr",
		handler: async (args, ctx) => {
			const [provider, requestId] = args.trim().split(/\s+/);
			if (provider && requestId) await start(provider, requestId, ctx);
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		if (!terminalId) return;
		await stopWatching();
		const currentGen = generation;
		stopped = false;
		await mkdir(inbox, { recursive: true, mode: 0o700 });
		if (currentGen !== generation || stopped) return;
		const result = await pi.exec("hc", [
			"label",
			terminalId,
			"herdr.voice=1",
			"herdr.voice.command=live-voice",
			`herdr.voice.agent-dir=${agentDir}`,
			`herdr.voice.session=${ctx.sessionManager.getSessionId()}`,
		]);
		if (currentGen !== generation || stopped) return;
		if (result.code !== 0) {
			ctx.ui.notify(
				"Herdr could not register this Pi pane. Check hc connectivity, then run /reload.",
				"error",
			);
			return;
		}
		async function drainOnce() {
			try {
				for (const name of await readdir(inbox)) {
					if (currentGen !== generation || stopped) return;
					if (!name.endsWith(".json") || !uuid.test(name.slice(0, -5)))
						continue;
					const path = join(inbox, name);
					let request: unknown;
					try {
						request = JSON.parse(await readFile(path, "utf8"));
					} catch {
						// Another pane may have consumed it; malformed owned requests cannot block the inbox.
						await unlink(path).catch(() => {});
						continue;
					}
					if (
						typeof request === "object" &&
						request &&
						"expiresAt" in request &&
						typeof request.expiresAt === "number" &&
						request.expiresAt < Date.now()
					) {
						await unlink(path).catch(() => {});
						continue;
					}
					if (
						typeof request !== "object" ||
						!request ||
						!("sessionId" in request) ||
						request.sessionId !== ctx.sessionManager.getSessionId() ||
						!("terminalId" in request) ||
						request.terminalId !== terminalId
					)
						continue;
					try {
						await unlink(path);
					} catch {
						continue;
					}
					if (
						!("expiresAt" in request) ||
						typeof request.expiresAt !== "number" ||
						request.expiresAt < Date.now() ||
						!("provider" in request) ||
						typeof request.provider !== "string"
					)
						continue;
					await start(request.provider, name.slice(0, -5), ctx);
				}
			} catch (error) {
				ctx.ui.notify(
					`Herdr voice request failed: ${error instanceof Error ? error.message : String(error)}`,
					"error",
				);
			}
		}
		function scheduleDrain() {
			if (currentGen !== generation || stopped) return;
			if (draining) {
				drainRequested = true;
				return;
			}
			draining = (async () => {
				try {
					do {
						drainRequested = false;
						await drainOnce();
					} while (drainRequested && currentGen === generation && !stopped);
				} finally {
					draining = undefined;
				}
			})();
		}
		function startFallbackPolling() {
			if (currentGen !== generation || stopped || fallbackTimer) return;
			const scheduleNext = () => {
				if (currentGen !== generation || stopped) return;
				fallbackTimer = setTimeout(() => {
					fallbackTimer = undefined;
					scheduleDrain();
					void (draining ?? Promise.resolve()).finally(scheduleNext);
				}, FALLBACK_POLL_MS);
				fallbackTimer.unref();
			};
			scheduleNext();
		}
		try {
			const nextWatcher = watch(
				inbox,
				{ persistent: false },
				(_eventType, filename) => {
					if (
						typeof filename === "string" &&
						filename.length > 0 &&
						!filename.endsWith(".json")
					)
						return;
					scheduleDrain();
				},
			);
			nextWatcher.on("error", () => {
				if (watcher === nextWatcher) {
					watcher.close();
					watcher = undefined;
				}
				startFallbackPolling();
			});
			watcher = nextWatcher;
		} catch {
			startFallbackPolling();
		}
		scheduleDrain();
	});

	pi.on("session_shutdown", async () => {
		await stopWatching();
		if (terminalId)
			await pi.exec("hc", [
				"label",
				terminalId,
				"herdr.voice=",
				"herdr.voice.command=",
				"herdr.voice.agent-dir=",
				"herdr.voice.session=",
			]);
	});
}
