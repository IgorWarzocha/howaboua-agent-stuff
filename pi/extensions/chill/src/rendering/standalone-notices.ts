import type {
	EntryRenderer,
	MessageRenderer,
	Theme,
} from "@earendil-works/pi-coding-agent";
import {
	Box,
	type Component,
	Container,
	Text,
	TruncatedText,
	type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { compact } from "../activity/evidence.js";
import { createCompactNoticeRenderer } from "./compact-notice.js";

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

interface StandaloneNoticeSpec {
	label: string;
	colour: "muted" | "warning";
	createBody: () => Component;
	createOff: () => Component;
}

class StandaloneNoticeComponent {
	private cached:
		| {
				width: number;
				open: boolean;
				enabled: boolean;
				lines: readonly string[];
		  }
		| undefined;
	private closed: Component | undefined;
	private opened: Container | undefined;
	private off: Component | undefined;
	private readonly isEnabled: () => boolean;
	private readonly state: { expanded: boolean; open: boolean };
	private readonly spec: StandaloneNoticeSpec;
	private readonly theme: Theme;
	private readonly outputPad: number;

	constructor(
		isEnabled: () => boolean,
		state: { expanded: boolean; open: boolean },
		spec: StandaloneNoticeSpec,
		theme: Theme,
		outputPad: number,
	) {
		this.isEnabled = isEnabled;
		this.state = state;
		this.spec = spec;
		this.theme = theme;
		this.outputPad = outputPad;
	}

	private heading(open: boolean): Component {
		return new TruncatedText(
			this.theme.fg(this.spec.colour, `${open ? "▾" : "▸"} ${this.spec.label}`),
			this.outputPad,
			0,
		);
	}

	private getClosed(): Component {
		return (this.closed ??= this.heading(false));
	}

	private getOpened(): Container {
		if (!this.opened) {
			this.opened = new Container();
			this.opened.addChild(this.heading(true));
			this.opened.addChild(this.spec.createBody());
		}
		return this.opened;
	}

	private getOff(): Component {
		return (this.off ??= this.spec.createOff());
	}

	invalidate(): void {
		this.cached = undefined;
		this.closed?.invalidate();
		this.opened?.invalidate();
		this.off?.invalidate();
	}

	render(width: number): readonly string[] {
		const enabled = this.isEnabled();
		const open = this.state.open;
		if (
			this.cached?.width !== width ||
			this.cached.open !== open ||
			this.cached.enabled !== enabled
		) {
			const lines = enabled
				? (open ? this.getOpened() : this.getClosed()).render(width)
				: this.getOff().render(width);
			this.cached = { width, open, enabled, lines };
		}
		return this.cached.lines;
	}

	handleMouse(event: TuiMouseEvent) {
		if (!this.isEnabled()) {
			const result = this.getOff().handleMouse?.(event);
			if (result) this.cached = undefined;
			return result;
		}
		if (event.type !== "click" || event.button !== "left" || event.y !== 0)
			return undefined;
		this.state.open = !this.state.open;
		this.cached = undefined;
		return { handled: true };
	}
}

function voiceBox(theme: Theme, labelText: string, bodyText: string): Box {
	const label = theme.bold(theme.fg("customMessageLabel", labelText));
	const body = theme.fg("customMessageText", bodyText);
	const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
	box.addChild(new Text(`${label}\n${body}`, 0, 0));
	return box;
}

function voiceModeParts(details: unknown): {
	label: string;
	nativeTitle: string;
	body: string;
} {
	const data = record(details);
	const mode = data?.["mode"] === "dictation" ? "dictation" : "realtime";
	const state = data?.["state"] === "ended" ? "ended" : "started";
	const nativeTitle = mode === "dictation" ? "Dictation" : "Realtime Voice";
	const body =
		state === "ended"
			? mode === "dictation"
				? "Ended · Subsequent prompts are ordinary typed input."
				: "Ended · The voice session has closed; any remaining transcript follows separately."
			: mode === "dictation"
				? "Active · Dictated prompts may contain recognition errors or missing punctuation."
				: "Active · A voice assistant is conversing with the user and may delegate work to Pi.";
	return {
		label: `${nativeTitle} · ${state === "ended" ? "ended" : "active"}`,
		nativeTitle,
		body,
	};
}

function parseWindowNotice(
	details: unknown,
): { title: string; urgent: boolean } | undefined {
	const value = record(details);
	if (value?.["protocol"] !== 1) return undefined;
	const kind = value["kind"];
	const identity = record(value["identity"]);
	const windowNumber = identity?.["windowNumber"];
	if (
		typeof windowNumber !== "number" ||
		!Number.isInteger(windowNumber) ||
		windowNumber < 0
	)
		return undefined;
	switch (kind) {
		case "task-boundary":
			return { title: "Task-boundary reminder", urgent: false };
		case "urgent":
			return {
				title: "Context nearly full · Save notes and start a new window now",
				urgent: true,
			};
		case "reminder":
			return {
				title:
					"Context checkpoint reminder · Save notes and start a new window",
				urgent: false,
			};
		case "window":
		case "identity":
			return {
				title: `Context window ${windowNumber + 1} · Notes and history`,
				urgent: false,
			};
		default:
			return undefined;
	}
}

export function standaloneNoticeRenderers(
	isEnabled: () => boolean = () => true,
): {
	messageRenderer: MessageRenderer;
	entryRenderer: EntryRenderer;
} {
	const views = new WeakMap<object, { expanded: boolean; open: boolean }>();
	const compactNotice = createCompactNoticeRenderer();

	const getView = (key: object, expanded: boolean) => {
		let view = views.get(key);
		if (!view) {
			view = { expanded, open: expanded };
			views.set(key, view);
		} else if (view.expanded !== expanded) {
			view.expanded = expanded;
			view.open = expanded;
		}
		return view;
	};

	const wrap = (
		key: object,
		expanded: boolean,
		outputPad: number,
		theme: Theme,
		spec: StandaloneNoticeSpec,
	): Component =>
		new StandaloneNoticeComponent(
			isEnabled,
			getView(key, expanded),
			spec,
			theme,
			outputPad,
		);

	const messageRenderer: MessageRenderer = (
		message,
		{ expanded, outputPad, keyHint },
		theme,
	) => {
		compactNotice.observe(message, expanded);
		if (message.customType === "notes-compaction:window:v1") {
			if (typeof message.content !== "string") return undefined;
			const parsed = parseWindowNotice(message.details);
			if (!parsed) return undefined;
			const content = message.content;
			return wrap(message, expanded, outputPad, theme, {
				label: parsed.title,
				colour: parsed.urgent ? "warning" : "muted",
				createBody: () => new Text(content, outputPad, 0),
				createOff: () =>
					compactNotice.render(
						message,
						parsed.title,
						content,
						{
							expanded,
							keyHint,
							outputPad,
							labelColor: parsed.urgent ? "warning" : "customMessageLabel",
						},
						theme,
					),
			});
		}
		if (
			message.customType === "voice-mode" ||
			message.customType === "gippity-voice-mode" ||
			message.customType === "codex-voice-mode"
		) {
			const mode = voiceModeParts(message.details);
			return wrap(message, expanded, outputPad, theme, {
				label: mode.label,
				colour: "muted",
				createBody: () => new Text(theme.fg("muted", mode.body), outputPad, 0),
				createOff: () => voiceBox(theme, mode.nativeTitle, mode.body),
			});
		}
		return undefined;
	};

	const entryRenderer: EntryRenderer = (entry, { expanded }, theme) => {
		const data = record(entry.data);
		if (
			entry.customType === "voice-mode" ||
			entry.customType === "gippity-voice-mode" ||
			entry.customType === "codex-voice-mode"
		) {
			const mode = voiceModeParts(data);
			return wrap(entry, expanded, 1, theme, {
				label: mode.label,
				colour: "muted",
				createBody: () => new Text(theme.fg("muted", mode.body), 1, 0),
				createOff: () => voiceBox(theme, mode.nativeTitle, mode.body),
			});
		}
		if (
			entry.customType === "voice-context" ||
			entry.customType === "gippity-voice-context" ||
			entry.customType === "codex-voice-context"
		) {
			const summary =
				typeof data?.["summary"] === "string"
					? data["summary"]
					: "No voice context summary.";
			return wrap(entry, expanded, 1, theme, {
				label: "Voice context",
				colour: "muted",
				createBody: () => new Text(summary, 1, 0),
				createOff: () => voiceBox(theme, "Voice Context", summary),
			});
		}
		if (
			entry.customType === "grok-realtime-context" ||
			entry.customType === "voice-pcm-context"
		) {
			const provider =
				entry.customType === "grok-realtime-context" ? "Grok" : "Gemini";
			const text = typeof data?.["text"] === "string" ? data["text"] : "";
			return wrap(entry, expanded, 1, theme, {
				label: `${provider} voice context`,
				colour: "muted",
				createBody: () => new Text(text, 1, 0),
				createOff: () => voiceBox(theme, `${provider} voice context`, text),
			});
		}
		if (entry.customType === "grok-realtime-native-tool") {
			const args = record(data?.["args"]) ?? {};
			const query = typeof args["query"] === "string" ? args["query"] : "";
			const label = query
				? compact(`Grok → Web search · ${query}`)
				: "Grok → Web search";
			return wrap(entry, expanded, 1, theme, {
				label,
				colour: "muted",
				createBody: () => {
					const lines = [
						...(query ? [query] : []),
						theme.fg("dim", "Reported by xAI; results not exposed"),
						JSON.stringify(args, null, 2),
					];
					return new Text(lines.join("\n"), 1, 0);
				},
				createOff: () => {
					const box = new Box(1, 1, (text) =>
						theme.bg("customMessageBg", text),
					);
					box.addChild(
						new Text(
							`${theme.bold(theme.fg("customMessageLabel", "Grok → Web search"))}\n${query}\n${theme.fg("dim", "Reported by xAI; results not exposed")}${expanded ? `\n${JSON.stringify(args, null, 2)}` : ""}`,
							0,
							0,
						),
					);
					return box;
				},
			});
		}
		return undefined;
	};

	return { messageRenderer, entryRenderer };
}
