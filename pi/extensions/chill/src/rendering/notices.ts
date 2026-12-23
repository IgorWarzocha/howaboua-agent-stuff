import type {
	EntryRenderer,
	MessageRenderer,
} from "@earendil-works/pi-coding-agent";
import { type Component, Container, Text } from "@earendil-works/pi-tui";
import type { ActivityTimeline } from "../activity/timeline.js";
import {
	compactEntryTitle,
	createCompactNoticeRenderer,
} from "./compact-notice.js";
import { renderActivityHeading } from "./heading.js";

type CustomMessage = Parameters<MessageRenderer>[0];

const EMPTY_LINES: readonly string[] = [];

class ActivityNoticeContainer extends Container {
	private mode: string | undefined;
	private readonly resolveMode: () => string;
	private readonly populate: (container: Container) => void;
	private readonly onInvalidate: () => void;

	constructor(
		resolveMode: () => string,
		populate: (container: Container) => void,
		onInvalidate: () => void,
	) {
		super();
		this.resolveMode = resolveMode;
		this.populate = populate;
		this.onInvalidate = onInvalidate;
	}

	override invalidate(): void {
		this.mode = undefined;
		this.onInvalidate();
		super.invalidate();
	}

	override render(width: number): readonly string[] {
		const nextMode = this.resolveMode();
		if (nextMode === "hidden") {
			if (this.mode !== "hidden") {
				this.mode = "hidden";
				this.clear();
			}
			return EMPTY_LINES;
		}
		if (this.mode !== nextMode) {
			this.mode = nextMode;
			this.clear();
			this.populate(this);
		}
		return super.render(width);
	}
}

function textContent(message: CustomMessage): string {
	return typeof message.content === "string"
		? message.content
		: message.content
				.filter((block) => block.type === "text")
				.map((block) => block.text)
				.join("\n");
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function unescapeAttribute(value: string): string {
	const entities: Record<string, string> = {
		amp: "&",
		lt: "<",
		gt: ">",
		quot: '"',
		apos: "'",
		"#10": "\n",
		"#13": "\r",
	};
	return value.replace(
		/&(amp|lt|gt|quot|apos|#10|#13);/g,
		(_, key: string) => entities[key] ?? "",
	);
}

function peerContent(
	content: string,
): { identity: string; body: string } | undefined {
	// Peer inbox owns exactly one leading sender line. Never strip envelope-like body text.
	const envelope = content.match(
		/^<herdr_sender ((?:[a-z_]+="[^"\n]*" )+)\/>\n/,
	);
	if (!envelope?.[1]) return undefined;
	const source = Object.fromEntries(
		[...envelope[1].matchAll(/([a-z_]+)="([^"]*)" /g)].map(([, key, value]) => [
			key,
			unescapeAttribute(value ?? ""),
		]),
	);
	const machine = source["machine"] || source["host"];
	const terminal = source["terminal"] || source["pane"];
	if (
		(source["kind"] !== "message" && source["kind"] !== "task") ||
		!machine ||
		!terminal
	)
		return undefined;
	const name =
		source["name"] || source["pane_name"] || source["tab_name"] || terminal;
	return {
		identity: `${name} (${machine})`,
		body: content.slice(envelope[0].length),
	};
}

function eventContent(
	details: unknown,
	original: string,
): { label: string; body: string; warning: boolean } | undefined {
	const value = record(details);
	const state = value?.["state"];
	if (
		!value ||
		typeof value["paneId"] !== "string" ||
		![
			"blocked",
			"question",
			"failed",
			"finished",
			"extension-message",
		].includes(String(state))
	)
		return undefined;
	const string = (key: string) =>
		typeof value[key] === "string" ? (value[key] as string) : "";
	const identity = [
		string("machineLabel") || string("machine"),
		string("name") || string("paneId"),
	]
		.filter(Boolean)
		.join(" / ");
	const stateLabel =
		state === "extension-message"
			? "extension message pending"
			: state === "question"
				? "question pending"
				: state;
	const label = `${identity} · ${stateLabel}`;
	const fields = [
		string("task"),
		string("blockedOn"),
		string("response"),
	].filter(Boolean);
	const ask = record(value["ask"]);
	if (ask) fields.push(JSON.stringify(ask, null, 2));
	return {
		label,
		body: state === "extension-message" ? original : fields.join("\n\n"),
		warning: state !== "finished",
	};
}

function shellCompletionStatus(content: string): {
	label: string;
	warning: boolean;
} {
	const prefix = "Background shell completion:\n";
	if (!content.startsWith(prefix))
		return { label: "background shell", warning: false };
	try {
		const parsed: unknown = JSON.parse(content.slice(prefix.length));
		if (!Array.isArray(parsed) || parsed.length === 0)
			return { label: "background shell", warning: false };
		let allZero = true;
		for (const item of parsed) {
			const entry = record(item);
			const code = entry?.["exit_code"];
			if (typeof code !== "number") {
				allZero = false;
				continue;
			}
			if (code !== 0) return { label: "shell failed", warning: true };
		}
		return {
			label: allZero ? "shell completed" : "background shell",
			warning: false,
		};
	} catch {
		return { label: "background shell", warning: false };
	}
}

function messageNoticeMeta(
	message: CustomMessage,
	original: string,
	peer: { identity: string; body: string } | undefined,
	event: { label: string; body: string; warning: boolean } | undefined,
): { label: string | undefined; warning: boolean } {
	if (peer) return { label: `message from ${peer.identity}`, warning: false };
	if (event) return { label: event.label, warning: event.warning };
	switch (message.customType) {
		case "herdr-agent-message":
			return { label: "agent message", warning: false };
		case "herdr-agent-event":
			return { label: "agent update", warning: false };
		case "herdr-agent-attachment":
			return { label: "attached to controller", warning: false };
		case "herdr-agent-detachment":
			return { label: "detached from controller", warning: false };
		case "pi-shepherdr-orchestration-state": {
			const enabled = record(message.details)?.["enabled"];
			return {
				label:
					enabled === true
						? "herdr on"
						: enabled === false
							? "herdr off"
							: "herdr updated",
				warning: false,
			};
		}
		case "codex-shell-completion":
			return shellCompletionStatus(original);
		case "notes-compaction:continuation":
			return { label: "context unchanged", warning: false };
		default:
			return { label: undefined, warning: false };
	}
}

export function activityMessageRenderer(
	timeline: ActivityTimeline,
	isEnabled: () => boolean = () => true,
): MessageRenderer {
	const nativeExpansion = new WeakMap<
		object,
		{ expanded: boolean; generation: number }
	>();
	const compactNotice = createCompactNoticeRenderer();
	return (message, { expanded, outputPad, keyHint }, theme) => {
		compactNotice.observe(message, expanded);
		const id = timeline.messageId(message);
		const group = timeline.addMessage(message);
		const member = group.members.get(id);
		const previousExpansion = nativeExpansion.get(message);
		nativeExpansion.set(message, {
			expanded,
			generation: timeline.renderGeneration,
		});
		if (
			previousExpansion?.generation === timeline.renderGeneration &&
			previousExpansion.expanded !== expanded
		) {
			group.nativeExpansion(expanded, id);
		}
		const original = textContent(message);
		const peer =
			message.customType === "herdr-agent-message"
				? peerContent(original)
				: undefined;
		const event =
			message.customType === "herdr-agent-event"
				? eventContent(message.details, original)
				: undefined;
		const { label, warning } = messageNoticeMeta(
			message,
			original,
			peer,
			event,
		);
		if (label || warning) group.setNotice(id, label, warning);

		let heading: Component | undefined;
		const getHeading = () =>
			(heading ??= renderActivityHeading(group, theme, outputPad));
		let originalText: Text | undefined;
		const getOriginalText = () =>
			(originalText ??= new Text(original, outputPad, 0));
		let detailText: Text | undefined;
		const getDetailText = () => {
			if (!detailText) {
				const detail = expanded
					? original
					: (peer?.body ?? (event?.body || original));
				detailText =
					detail === original
						? getOriginalText()
						: new Text(detail, outputPad, 0);
			}
			return detailText;
		};
		let labelText: Text | undefined;
		const updateLabel = () => {
			labelText?.setText(
				label ? theme.fg(warning ? "warning" : "muted", label) : "",
			);
		};
		const getLabelText = () => {
			if (!labelText) {
				labelText = new Text("", outputPad, 0);
				updateLabel();
			}
			return labelText;
		};
		let hintResolved = false;
		let hintText: Text | undefined;
		const getHintText = () => {
			if (!hintResolved) {
				hintResolved = true;
				const hint =
					!expanded && event
						? original.match(
								/(?:^|\n)<operator_hint>([^<]*)<\/operator_hint>(?:\n|$)/,
							)?.[1]
						: undefined;
				if (hint) hintText = new Text(unescapeAttribute(hint), outputPad, 0);
			}
			return hintText;
		};
		const details = record(message.details);
		const title = details?.["title"];
		let offNotice: Component | undefined;

		const component = new ActivityNoticeContainer(
			() => {
				if (!isEnabled()) return "off";
				const anchorId = group.anchorId;
				const isAnchor = anchorId === id;
				const showBody = group.open || (anchorId === undefined && expanded);
				if (!isAnchor && !showBody) return "hidden";
				return isAnchor ? (showBody ? "on-ab" : "on-a") : "on-b";
			},
			(container) => {
				if (!isEnabled()) {
					if (
						message.customType === "codex-developer-message" &&
						typeof message.content === "string"
					) {
						offNotice ??= compactNotice.render(
							message,
							typeof title === "string" ? title : "Context update",
							message.content,
							{ expanded, keyHint, outputPad },
							theme,
						);
						container.addChild(offNotice);
					} else if (
						message.customType === "codex-shell-completion" &&
						typeof message.content === "string"
					) {
						offNotice ??= compactNotice.render(
							message,
							"Background shell completion",
							message.content,
							{ expanded, keyHint, outputPad },
							theme,
						);
						container.addChild(offNotice);
					} else if (
						message.customType === "codex-native-compaction-display" &&
						details?.["kind"] === "usage"
					) {
						offNotice ??= new Text(theme.fg("dim", `  ${original}`), 0, 0);
						container.addChild(offNotice);
					} else {
						container.addChild(getOriginalText());
					}
					return;
				}
				const anchorId = group.anchorId;
				if (anchorId === id) container.addChild(getHeading());
				if (group.open || (anchorId === undefined && expanded)) {
					if (!expanded && label) container.addChild(getLabelText());
					container.addChild(getDetailText());
					const resolvedHint = getHintText();
					if (resolvedHint) container.addChild(resolvedHint);
				}
			},
			() => {
				// The heading may be detached while another row anchors the group.
				heading?.invalidate();
				offNotice?.invalidate();
				updateLabel();
			},
		);
		if (member) {
			member.invalidate = () => component.invalidate();
			member.invalidateHeading = () => heading?.invalidate();
		}
		if (isEnabled()) group.refreshHeading();
		return component;
	};
}

export function activityEntryRenderer(
	timeline: ActivityTimeline,
	isEnabled: () => boolean = () => true,
): EntryRenderer {
	const nativeExpansion = new WeakMap<
		object,
		{ expanded: boolean; generation: number }
	>();
	const compactNotice = createCompactNoticeRenderer();
	return (entry, { expanded, keyHint }, theme) => {
		compactNotice.observe(entry, expanded);
		const id = `entry:${entry.id}`;
		const group = timeline.addEntry(entry);
		const previous = nativeExpansion.get(entry);
		nativeExpansion.set(entry, {
			expanded,
			generation: timeline.renderGeneration,
		});
		if (
			previous?.generation === timeline.renderGeneration &&
			previous.expanded !== expanded
		)
			group.nativeExpansion(expanded, id);
		const data = record(entry.data);
		let serialized: string | undefined;
		const raw = () =>
			(serialized ??= JSON.stringify(entry.data, null, 2) ?? "");
		const title = typeof data?.["title"] === "string" ? data["title"] : "";
		if (
			(entry.customType === "codex-notebook-status" &&
				(title === "Notebook status unavailable" ||
					title === "TS status unavailable")) ||
			(entry.customType === "vm-binding-status" &&
				title === "VM Code bindings unavailable")
		) {
			group.setNotice(id, title, true);
		}
		const getContent = () =>
			typeof data?.["content"] === "string" ? data["content"] : raw();

		let heading: Component | undefined;
		const getHeading = () => (heading ??= renderActivityHeading(group, theme));
		let readableText: Text | undefined;
		const getReadableText = () =>
			(readableText ??= new Text(
				[title, getContent()].filter(Boolean).join("\n"),
				1,
				0,
			));
		let rawText: Text | undefined;
		const details = () => (rawText ??= new Text(raw(), 1, 0));
		let compactTitle: string | null | undefined;
		let offNotice: Component | undefined;

		const component = new ActivityNoticeContainer(
			() => {
				if (!isEnabled()) return "off";
				const anchorId = group.anchorId;
				const isAnchor = anchorId === id;
				const showBody = group.open || (anchorId === undefined && expanded);
				if (!isAnchor && !showBody) return "hidden";
				return isAnchor ? (showBody ? "on-ab" : "on-a") : "on-b";
			},
			(container) => {
				if (!isEnabled()) {
					compactTitle ??= compactEntryTitle(entry.customType, data) ?? null;
					if (compactTitle) {
						offNotice ??= compactNotice.render(
							entry,
							compactTitle,
							getContent(),
							{ expanded, keyHint },
							theme,
						);
						container.addChild(offNotice);
					} else if (
						entry.customType === "codex-native-compaction-display" &&
						data?.["kind"] === "usage" &&
						typeof data["content"] === "string"
					) {
						offNotice ??= new Text(
							theme.fg("dim", `  ${data["content"]}`),
							0,
							0,
						);
						container.addChild(offNotice);
					} else {
						const compaction =
							entry.customType === "codex-native-compaction-display" &&
							typeof data?.["content"] === "string";
						container.addChild(
							expanded && !compaction ? details() : getReadableText(),
						);
					}
					return;
				}
				const anchorId = group.anchorId;
				if (anchorId === id) container.addChild(getHeading());
				if (group.open || (anchorId === undefined && expanded))
					container.addChild(expanded ? details() : getReadableText());
			},
			() => {
				heading?.invalidate();
				offNotice?.invalidate();
			},
		);
		const member = group.members.get(id);
		if (member) {
			member.invalidate = () => component.invalidate();
			member.invalidateHeading = () => heading?.invalidate();
		}
		if (isEnabled()) group.refreshHeading();
		return component;
	};
}
