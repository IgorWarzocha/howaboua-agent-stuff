import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	isKeyRelease,
	isKeyRepeat,
	type KeyId,
	matchesKey,
	parseKey,
} from "@earendil-works/pi-tui";
import type { UnifiedLanControllerHandle } from "./lan/bridge.ts";
import { toggleVoiceLan } from "./lan/commands.ts";
import type { LazyVoiceRuntime } from "./lazy-runtime.ts";
import { manageNativeAudio } from "./native-audio/editor.ts";
import type { VoiceConfig } from "./types.ts";

const INITIAL_RELEASE_FALLBACK_MS = 650;
const REPEAT_RELEASE_FALLBACK_MS = 120;

function keyIdentity(key: string | undefined): string | undefined {
	return key?.replace(/^(?:(?:ctrl|shift|alt|super)\+)+/, "");
}

interface VoiceShortcutDeps {
	getCachedConfig(): VoiceConfig;
	getEffectiveConfig(ctx: ExtensionContext): VoiceConfig;
	setContext(ctx: ExtensionContext): void;
	lazyRuntime: Pick<
		LazyVoiceRuntime,
		"current" | "getRuntime" | "dictation" | "nativeAudio"
	>;
	lanProxy: UnifiedLanControllerHandle;
}

export function registerVoiceShortcuts(
	pi: ExtensionAPI,
	{
		getCachedConfig,
		getEffectiveConfig,
		setContext,
		lazyRuntime,
		lanProxy,
	}: VoiceShortcutDeps,
) {
	// Shortcuts (read once at startup; /reload applies edits)
	const initialShortcuts = getCachedConfig().shortcuts;
	const voiceShortcut = initialShortcuts.voice as KeyId | "";
	const dictationShortcut = initialShortcuts.dictation as KeyId | "";
	const muteShortcut = initialShortcuts.mute as KeyId | "";
	const serverShortcut = initialShortcuts.server as KeyId | "";
	const clipsShortcut = initialShortcuts.clips as KeyId | "";

	let shortcutQueue = Promise.resolve();
	let clipAction:
		| { controller: AbortController; done: Promise<void> }
		| undefined;
	let removeTerminalInput: (() => void) | undefined;
	let dictationKeyDown: string | undefined;
	let dictationSessionSeq = 0;
	let activePushSeq: number | undefined;
	let pushOwner: Awaited<ReturnType<LazyVoiceRuntime["dictation"]>> | undefined;
	let releaseFallbackTimer: ReturnType<typeof setTimeout> | undefined;

	const runClipAction = async (ctx: ExtensionContext): Promise<void> => {
		if (clipAction) return;
		setContext(ctx);
		const controller = new AbortController();
		const done = manageNativeAudio(
			ctx,
			getEffectiveConfig(ctx),
			controller.signal,
		)
			.catch((error: unknown) => {
				if (!controller.signal.aborted)
					ctx.ui.notify(
						error instanceof Error ? error.message : String(error),
						"error",
					);
			})
			.finally(() => {
				clipAction = undefined;
			});
		clipAction = { controller, done };
		await done;
	};

	const enqueueShortcut = (
		ctx: ExtensionContext,
		action: () => Promise<void>,
	): Promise<void> => {
		setContext(ctx);
		const next = shortcutQueue.then(action, action);
		shortcutQueue = next.catch((error: unknown) => {
			ctx.ui.notify(
				error instanceof Error ? error.message : String(error),
				"error",
			);
		});
		return shortcutQueue;
	};

	const clearReleaseFallback = (): void => {
		if (releaseFallbackTimer) clearTimeout(releaseFallbackTimer);
		releaseFallbackTimer = undefined;
	};

	const resetPushDictationState = (): void => {
		dictationKeyDown = undefined;
		activePushSeq = undefined;
		pushOwner = undefined;
		clearReleaseFallback();
	};

	const finishPushDictation = (ctx: ExtensionContext): void => {
		if (!dictationKeyDown && activePushSeq === undefined) return;
		const owner = pushOwner;
		dictationKeyDown = undefined;
		activePushSeq = undefined;
		clearReleaseFallback();
		// A release during startup is handled once by that press's start action.
		if (owner) {
			pushOwner = undefined;
			void enqueueShortcut(ctx, async () => {
				await owner.handleShortcut("dictate-finish", ctx);
			});
		}
	};

	const armReleaseFallback = (ctx: ExtensionContext, delay: number): void => {
		clearReleaseFallback();
		releaseFallbackTimer = setTimeout(() => finishPushDictation(ctx), delay);
	};

	if (voiceShortcut) {
		pi.registerShortcut(voiceShortcut, {
			description: "Toggle voice call",
			handler: (ctx) =>
				enqueueShortcut(ctx, async () => {
					const config = getEffectiveConfig(ctx);
					const runtime = await lazyRuntime.getRuntime(config.provider);
					await runtime.handleShortcut("voice", ctx);
				}),
		});
	}

	if (dictationShortcut) {
		pi.registerShortcut(dictationShortcut, {
			description: "Voice dictation (push or toggle)",
			handler: (ctx) => {
				setContext(ctx);
				const config = getEffectiveConfig(ctx);
				if (config.shortcuts.dictationMode === "toggle") {
					resetPushDictationState();
					return enqueueShortcut(ctx, async () => {
						const runtime = await lazyRuntime.dictation(ctx);
						await runtime.handleShortcut("dictate-toggle", ctx);
					});
				}
				// Arm push-to-dictate state synchronously BEFORE awaiting lazy provider load
				// so a quick key release during dynamic import cancels cleanly instead of dropping.
				const seq = ++dictationSessionSeq;
				activePushSeq = seq;
				pushOwner = undefined;
				dictationKeyDown = keyIdentity(dictationShortcut);
				armReleaseFallback(ctx, INITIAL_RELEASE_FALLBACK_MS);
				return enqueueShortcut(ctx, async () => {
					const runtime = await lazyRuntime.dictation(ctx);
					if (activePushSeq !== seq) return;
					await runtime.handleShortcut("dictate-start", ctx);
					if (activePushSeq === seq) pushOwner = runtime;
					else await runtime.handleShortcut("dictate-finish", ctx);
				});
			},
		});
	}

	if (clipsShortcut) {
		pi.registerShortcut(clipsShortcut, {
			description: "Manage audio clips in the draft",
			handler: runClipAction,
		});
	}

	if (muteShortcut) {
		pi.registerShortcut(muteShortcut, {
			description: "Toggle voice microphone mute",
			handler: (ctx) =>
				enqueueShortcut(ctx, async () => {
					const runtime = lazyRuntime.current();
					if (!runtime) return;
					await runtime.handleShortcut("mute", ctx);
				}),
		});
	}

	if (serverShortcut) {
		pi.registerShortcut(serverShortcut, {
			description: "Toggle voice browser control server",
			handler: (ctx) =>
				enqueueShortcut(ctx, async () => {
					await toggleVoiceLan(
						ctx,
						lanProxy,
						() => getEffectiveConfig(ctx).provider,
					);
				}),
		});
	}

	return {
		clipsShortcut,
		attach(ctx: ExtensionContext): void {
			removeTerminalInput?.();
			resetPushDictationState();
			if (ctx.hasUI) {
				removeTerminalInput = ctx.ui.onTerminalInput((data) => {
					if (clipAction && matchesKey(data, "escape")) {
						clipAction.controller.abort();
						return { consume: true };
					}
					if (lazyRuntime.nativeAudio.active && matchesKey(data, "escape")) {
						resetPushDictationState();
						void lazyRuntime.nativeAudio
							.cancel()
							.catch((error) => ctx.ui.notify(String(error), "error"));
						return { consume: true };
					}
					if (
						((voiceShortcut && matchesKey(data, voiceShortcut)) ||
							(clipsShortcut && matchesKey(data, clipsShortcut)) ||
							(muteShortcut && matchesKey(data, muteShortcut)) ||
							(serverShortcut && matchesKey(data, serverShortcut))) &&
						isKeyRepeat(data)
					) {
						return { consume: true };
					}
					const mode = getCachedConfig().shortcuts.dictationMode;
					if (mode !== "push") {
						resetPushDictationState();
					}
					if (
						mode === "push" &&
						dictationKeyDown &&
						keyIdentity(parseKey(data)) === dictationKeyDown
					) {
						if (isKeyRelease(data)) finishPushDictation(ctx);
						else if (dictationShortcut && matchesKey(data, dictationShortcut)) {
							armReleaseFallback(ctx, REPEAT_RELEASE_FALLBACK_MS);
						}
						return { consume: true };
					}
					if (dictationShortcut && matchesKey(data, dictationShortcut)) {
						if (isKeyRepeat(data) || isKeyRelease(data)) {
							return { consume: true };
						}
					}
					return lazyRuntime.current()?.handleTerminalInput?.(data, ctx);
				});
			}
		},
		async dispose(): Promise<void> {
			clipAction?.controller.abort();
			removeTerminalInput?.();
			removeTerminalInput = undefined;
			resetPushDictationState();
			await Promise.all([clipAction?.done, lazyRuntime.nativeAudio.cancel()]);
		},
	};
}
