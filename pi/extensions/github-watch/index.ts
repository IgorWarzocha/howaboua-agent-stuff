import {
	defineTool,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { compile, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { deliver } from "./src/delivery.js";
import {
	WATCH_DESCRIPTION,
	watchGuidance,
	WATCH_PR_GUIDANCE,
	WATCH_USAGE,
} from "./src/shared/tool-copy.js";
import type { Snapshot } from "./src/shared/feedback.js";
import { changes, feedback } from "./src/shared/notifications.js";
import type { Target } from "./src/shared/targets.js";
import { retryDelay, TemporaryGitHubFailure } from "./src/shared/retries.js";
import { githubClient } from "./src/github.js";

const WatchParameters = obj({
	action: opt({
		...oneOf(["watch", "status", "cancel"]),
		type: "string",
	}),
	thread: opt(str()),
});
const checkParameters = compile(WatchParameters).check;
interface Watch {
	thread: Target;
	seen: Snapshot;
	controller: AbortController;
	timer?: ReturnType<typeof setTimeout>;
	state: "watching" | "paused";
	nextCheck: number;
}
const MINUTE = 60000;

export default async function (pi: ExtensionAPI) {
	const watches = new Map<string, Watch>();
	let generation = 0;
	const clear = () => {
		generation++;
		for (const watch of watches.values()) {
			clearTimeout(watch.timer);
			watch.controller.abort();
		}
		watches.clear();
	};
	pi.on("session_start", clear);
	pi.on("session_shutdown", clear);

	function schedule(
		watch: Watch,
		ctx: ExtensionContext,
		delay: number,
		retries = 0,
	) {
		watch.nextCheck = Date.now() + delay;
		// oxlint-disable-next-line typescript/no-misused-promises -- Polling catches failures, pauses the watch and reports recovery instructions.
		watch.timer = setTimeout(async () => {
			try {
				const client = githubClient(pi, ctx.cwd, watch.controller.signal);
				const { snapshot, terminal } = await client.inspect(watch.thread);
				if (watch.controller.signal.aborted) return;
				if (terminal) {
					deliver(pi, terminal.text + " Watch stopped.");
					watches.delete(watch.thread.url);
					watch.controller.abort();
					return;
				}
				if (changes(watch.seen.reviewQuota, snapshot.reviewQuota))
					ctx.ui.notify(
						`Automated review reached a usage limit: ${watch.thread.url}`,
						"warning",
					);
				const update = feedback(watch.thread, watch.seen, snapshot);
				if (update) deliver(pi, update.text + watchGuidance(watch.thread.url));
				watch.seen = snapshot;
				schedule(watch, ctx, MINUTE);
			} catch (error) {
				if (watch.controller.signal.aborted) return;
				const temporary = error instanceof TemporaryGitHubFailure;
				const retry = temporary ? retryDelay(retries) : undefined;
				if (retry !== undefined) {
					schedule(watch, ctx, retry, retries + 1);
					return;
				}
				watch.state = "paused";
				const reason = temporary
					? "GitHub unavailable or rate limited after repeated checks."
					: "Check or delivery failed. Check gh auth status and URL access.";
				const message =
					"GitHub watch paused: " +
					watch.thread.url +
					". " +
					reason +
					" Watch again to resume.";
				try {
					deliver(pi, message);
				} catch {
					/* UI remains available when turn delivery fails. */
				}
				ctx.ui.notify(message, "error");
			}
		}, delay);
		watch.timer.unref();
	}
	const tool = defineTool({
		name: "github_watch",
		label: "GitHub watch",
		description: WATCH_DESCRIPTION,
		promptGuidelines: ["github_watch: " + WATCH_PR_GUIDANCE],
		parameters: WatchParameters,
		async execute(_id, args, signal, _update, ctx) {
			if (!checkParameters(args))
				throw new Error("Invalid arguments. Call github_watch({}) for usage.");
			const result = (text: string) => ({
				content: [{ type: "text" as const, text }],
				details: {},
			});
			const { action } = args;
			if (action === undefined) {
				if (args.thread !== undefined)
					throw new Error(
						"Specify watch or cancel with thread. Call github_watch({}) for usage.",
					);
				return result(
					WATCH_USAGE +
						"\nScope: current session. Session exit stops all watches. Rate limits and server errors retry after 1, 2, 4 and 8 minutes before pausing",
				);
			}
			if (action === "status") {
				if (!watches.size) return result("No active watches.");
				const lines = [...watches.values()].map(
					(w) =>
						`${w.thread.url} ${w.state}${w.state === "watching" ? `; next check ${new Date(w.nextCheck).toISOString().slice(0, 16)}Z` : "; watch again to resume"}`,
				);
				return result(lines.join("\n"));
			}
			if (action === "cancel" && !args.thread?.trim()) {
				clear();
				return result("All watches cancelled.");
			}
			if (!args.thread?.trim())
				throw new Error(
					"thread required: issue/PR or Actions run URL, owner/repo#123, or issue/PR number.",
				);
			const epoch = generation;
			const client = githubClient(pi, ctx.cwd, signal);
			const thread = await client.resolve(args.thread);
			if (generation !== epoch)
				throw new Error("Session changed. Retry in the current session.");
			const previous = watches.get(thread.url);
			if (action === "cancel") {
				if (previous) {
					clearTimeout(previous.timer);
					previous.controller.abort();
					watches.delete(thread.url);
				}
				return result(
					`${thread.url}: ${previous ? "cancelled" : "not watched"}`,
				);
			}
			if (previous?.state === "watching")
				return result(
					`${thread.url}: already watching` + watchGuidance(thread.url),
				);
			const { snapshot, terminal } = await client.inspect(thread);
			if (generation !== epoch || signal?.aborted)
				throw new Error("Watch setup interrupted. Retry in this session.");
			if (watches.get(thread.url)?.state === "watching")
				return result(
					`${thread.url}: already watching` + watchGuidance(thread.url),
				);
			if (watches.get(thread.url) !== previous)
				throw new Error("Watch changed during setup. Check status.");
			previous?.controller.abort();
			if (terminal) {
				watches.delete(thread.url);
				return result(terminal.text + " No watch started.");
			}
			const watch: Watch = {
				thread,
				// Existing unresolved threads surface once, unlike conversation history.
				seen: previous?.seen ?? { ...snapshot, unresolved: [] },
				controller: new AbortController(),
				state: "watching",
				nextCheck: 0,
			};
			watches.set(thread.url, watch);
			schedule(
				watch,
				ctx,
				previous ? 0 : thread.kind === "pr" ? 7 * MINUTE : MINUTE,
			);
			return result(
				`${thread.url}: watching; first check ${new Date(watch.nextCheck).toISOString().slice(0, 16)}Z` +
					watchGuidance(thread.url),
			);
		},
	});
	pi.registerTool(tool);
	try {
		const { adaptToolForCodeMode, registerCodeModeExtensionTools } =
			await import("@howaboua/pi-codex-conversion/code-mode");
		const registration = registerCodeModeExtensionTools(pi, () => [
			adaptToolForCodeMode(tool, { discovery: "empty" }),
		]);
		pi.on("session_shutdown", () => registration.unregister());
	} catch (error) {
		if (
			!(error instanceof Error) ||
			!("code" in error) ||
			!["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(
				String(error.code),
			) ||
			!error.message.includes("@howaboua/pi-codex-conversion")
		)
			throw error;
	}
}
