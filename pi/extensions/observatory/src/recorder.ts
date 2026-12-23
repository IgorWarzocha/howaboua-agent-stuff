import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type SlashCommandInfo,
} from "@earendil-works/pi-coding-agent";
import { stateDirectory } from "./config.ts";
import {
	type ObservationOrigin,
	recordToolObservations,
} from "./tool-recorder.ts";

type EditorFactory = NonNullable<
	ReturnType<ExtensionContext["ui"]["getEditorComponent"]>
>;
type Command = Pick<SlashCommandInfo, "name" | "source" | "sourceInfo">;

const MAX_RECORD_BYTES = 1024 * 1024;
const MAX_PENDING_BYTES = 8 * 1024 * 1024;

interface ObservationFile {
	path: string;
	header: string;
	created: boolean;
	inventory: string;
	covered: boolean;
	pending: string[];
	pendingBytes: number;
	flushing: Promise<void> | null;
	lastContext: ExtensionContext;
}

// Pi's public inventory scopes recording to extensions, skills and templates.
// Builtin controls and unlisted slash text are outside the usage audit.
export function recordObservations(pi: ExtensionAPI): void {
	const files = new Map<string, ObservationFile>();
	let detach: (() => void) | undefined;
	let factory: EditorFactory | undefined;
	let currentContext: ExtensionContext;
	let attached = false;
	let reportedWriteError = false;
	let directoryReady: Promise<void> | null = null;
	let cachedCommands: Command[] | undefined;
	let inventoryDirty = true;

	function notifyFailure(ctx: ExtensionContext): void {
		if (reportedWriteError) return;
		reportedWriteError = true;
		ctx.ui.notify(
			"Observatory could not save an observation. Your session will continue. Check free space and Observatory storage permissions.",
			"warning",
		);
	}

	function ensureDirectory(): Promise<void> {
		if (!directoryReady) {
			const directory = join(stateDirectory(), "events");
			directoryReady = mkdir(directory, { recursive: true, mode: 0o700 })
				.then(() => undefined)
				.catch((error) => {
					directoryReady = null;
					throw error;
				});
		}
		return directoryReady;
	}

	function scheduleFlush(file: ObservationFile): void {
		if (file.flushing) return;
		file.flushing = Promise.resolve().then(async () => {
			try {
				while (file.pending.length > 0) {
					const batch = file.pending.join("");
					file.pending = [];
					file.pendingBytes = 0;
					if (!file.created) {
						await ensureDirectory();
						await appendFile(file.path, `${file.header}${batch}`, {
							flag: "wx",
							mode: 0o600,
						});
						file.created = true;
					} else {
						await appendFile(file.path, batch, { mode: 0o600 });
					}
					reportedWriteError = false;
				}
			} catch {
				if (!file.created) {
					file.covered = false;
					file.inventory = "";
				}
				notifyFailure(file.lastContext);
			} finally {
				file.flushing = null;
				if (file.pending.length > 0) scheduleFlush(file);
			}
		});
	}

	async function flushAll(): Promise<void> {
		for (;;) {
			const active: Promise<void>[] = [];
			for (const file of files.values()) {
				if (file.pending.length > 0 && !file.flushing) scheduleFlush(file);
				if (file.flushing) active.push(file.flushing);
			}
			if (!active.length) return;
			await Promise.allSettled(active);
		}
	}

	function append(
		ctx: ExtensionContext,
		customType: string,
		data: object,
		origin?: ObservationOrigin,
	): boolean {
		try {
			const sessionId = origin?.sessionId ?? ctx.sessionManager.getSessionId();
			const timestamp = new Date().toISOString();
			const record = `${JSON.stringify({
				id: randomUUID(),
				timestamp,
				type: "custom",
				customType,
				data,
			})}\n`;
			const bytes = Buffer.byteLength(record);
			// Bound each record and buffered queue; never let telemetry retain unbounded data.
			if (bytes > MAX_RECORD_BYTES)
				throw new Error("Observation exceeds the write limit");
			let file = files.get(sessionId);
			if (!file) {
				const directory = join(stateDirectory(), "events");
				file = {
					path: join(directory, `${randomUUID()}.jsonl`),
					header: `${JSON.stringify({
						type: "session",
						version: 3,
						id: sessionId,
						cwd: origin?.cwd ?? ctx.sessionManager.getCwd(),
						timestamp,
					})}\n`,
					created: false,
					inventory: "",
					covered: false,
					pending: [],
					pendingBytes: 0,
					flushing: null,
					lastContext: ctx,
				};
				files.set(sessionId, file);
			}
			if (file.pendingBytes + bytes > MAX_PENDING_BYTES)
				throw new Error("Observation queue exceeds the buffer limit");
			file.lastContext = ctx;
			file.pending.push(record);
			file.pendingBytes += bytes;
			scheduleFlush(file);
			return true;
		} catch {
			notifyFailure(ctx);
			return false;
		}
	}

	function coverage(ctx: ExtensionContext): void {
		if (
			attached &&
			!files.get(ctx.sessionManager.getSessionId())?.covered &&
			append(ctx, "pi-observatory:recorder", {
				version: 1,
				inputSource: "interactive",
			})
		) {
			const file = files.get(ctx.sessionManager.getSessionId());
			if (file) file.covered = true;
		}
	}

	function inventory(ctx: ExtensionContext): Command[] {
		const commands = pi
			.getCommands()
			.filter(({ sourceInfo }) => sourceInfo.source !== "builtin")
			.map(({ name, source, sourceInfo }) => ({ name, source, sourceInfo }));
		cachedCommands = commands;
		const signature = JSON.stringify(commands);
		const file = files.get(ctx.sessionManager.getSessionId());
		if (
			signature !== file?.inventory &&
			append(ctx, "pi-observatory:inventory", { version: 1, commands })
		) {
			const written = files.get(ctx.sessionManager.getSessionId());
			if (written) written.inventory = signature;
		}
		return commands;
	}

	function capture(ctx: ExtensionContext, text: string): void {
		const name = /^\/([^\s]+)(?=\s|$)/u.exec(text.trim())?.[1];
		if (!name) return;
		coverage(ctx);
		let command =
			!inventoryDirty && cachedCommands
				? cachedCommands.find((item) => item.name === name)
				: undefined;
		if (!command) {
			command = inventory(ctx).find((item) => item.name === name);
			inventoryDirty = false;
		}
		if (!command) return;
		append(ctx, "pi-observatory:command_submission", {
			version: 1,
			name,
			source: command.source,
			inputSource: "interactive",
			sourceInfo: command.sourceInfo,
		});
	}

	function attach(ctx: ExtensionContext, refreshInventory: boolean): void {
		if (!ctx.hasUI) return;
		currentContext = ctx;
		if (factory && ctx.ui.getEditorComponent() === factory) {
			try {
				coverage(ctx);
				if (refreshInventory || inventoryDirty) {
					inventory(ctx);
					inventoryDirty = false;
				}
			} catch {
				notifyFailure(ctx);
			}
			return;
		}
		detach?.();
		const previous = ctx.ui.getEditorComponent();
		let active = true;
		const restores: (() => void)[] = [];
		const observed: EditorFactory = (tui, theme, keybindings) => {
			const editor =
				previous?.(tui, theme, keybindings) ??
				new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
			// Pi wires onSubmit after the factory returns. Observe that public callback,
			// not raw Enter, which may only accept an autocomplete/menu selection.
			queueMicrotask(() => {
				// A later factory may legitimately compose this one.
				if (!active) return;
				const submit = editor.onSubmit;
				if (!submit) return;
				const onSubmit: typeof submit = function (text) {
					// Save origin before /new, /resume, /reload or /quit can change it.
					try {
						capture(currentContext, text);
					} catch {
						notifyFailure(currentContext);
					} finally {
						// oxlint-disable-next-line no-unsafe-finally -- Forward editor submission even when command recording fails.
						return submit.call(editor, text);
					}
				};
				editor.onSubmit = onSubmit;
				restores.push(() => {
					if (editor.onSubmit === onSubmit) editor.onSubmit = submit;
				});
				attached = true;
				coverage(currentContext);
				try {
					inventory(currentContext);
					inventoryDirty = false;
				} catch {
					notifyFailure(ctx);
				}
			});
			return editor;
		};
		factory = observed;
		detach = () => {
			active = false;
			attached = false;
			for (const restore of restores) restore();
			if (ctx.ui.getEditorComponent() === observed)
				ctx.ui.setEditorComponent(previous);
			factory = undefined;
			detach = undefined;
		};
		ctx.ui.setEditorComponent(observed);
	}

	recordToolObservations(pi, append, notifyFailure);
	pi.on("session_start", (_event, ctx) => {
		inventoryDirty = true;
		attach(ctx, true);
	});
	pi.on("resources_discover", (_event, ctx) => {
		inventoryDirty = true;
		cachedCommands = undefined;
		if (!ctx.hasUI) return;
		currentContext = ctx;
		try {
			coverage(ctx);
			inventory(ctx);
		} catch {
			notifyFailure(ctx);
		}
	});
	pi.on("before_agent_start", (_event, ctx) => attach(ctx, false));
	pi.on("session_shutdown", async () => {
		detach?.();
		cachedCommands = undefined;
		inventoryDirty = true;
		await flushAll();
	});
}
