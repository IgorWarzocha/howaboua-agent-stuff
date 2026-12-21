import {
	type EntryRenderOptions,
	getMarkdownTheme,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import {
	Box,
	Container,
	Markdown,
	MouseRegion,
	Text,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";

type NoticeOptions = Pick<EntryRenderOptions, "expanded" | "keyHint"> & {
	outputPad?: number;
	labelColor?: "customMessageLabel" | "warning";
};

const BINDING_STATUS_KEYS = new Set(["protocol", "id", "title", "content"]);
const TOOLKIT_UPDATE_KEYS = new Set([
	"protocol",
	"id",
	"rootId",
	"compactionId",
	"content",
	"tools",
	"namespaces",
	"unlisted",
]);
const TOOL_ENTRY_KEYS = new Set([
	"name",
	"description",
	"contract",
	"namespace",
]);

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

export function compactEntryTitle(
	type: string,
	data: Record<string, unknown> | undefined,
): string | undefined {
	if (
		data?.["protocol"] !== 1 ||
		typeof data["id"] !== "string" ||
		!data["id"].trim() ||
		typeof data["content"] !== "string"
	)
		return undefined;
	if (type === "codex-notebook-status" || type === "vm-binding-status") {
		const title = data["title"];
		return Object.keys(data).every((key) => BINDING_STATUS_KEYS.has(key)) &&
			typeof title === "string" &&
			title.trim() &&
			data["content"].trim()
			? title
			: undefined;
	}
	if (type !== "codex-toolkit-update") return undefined;
	const rootId = data["rootId"];
	const compactionId = data["compactionId"];
	const tools = data["tools"];
	const namespaces = record(data["namespaces"]);
	const unlisted = data["unlisted"];
	if (
		!Object.keys(data).every((key) => TOOLKIT_UPDATE_KEYS.has(key)) ||
		typeof rootId !== "string" ||
		(compactionId !== null && typeof compactionId !== "string") ||
		!Array.isArray(tools) ||
		!tools.every((value: unknown) => {
			const tool = record(value);
			return (
				tool &&
				Object.keys(tool).every((key) => TOOL_ENTRY_KEYS.has(key)) &&
				typeof tool["name"] === "string" &&
				typeof tool["description"] === "string" &&
				typeof tool["contract"] === "string" &&
				typeof tool["namespace"] === "string"
			);
		}) ||
		!namespaces ||
		!Object.values(namespaces).every((value) => typeof value === "string") ||
		(unlisted !== undefined &&
			(!Array.isArray(unlisted) ||
				!unlisted.every((value: unknown) => typeof value === "string")))
	)
		return undefined;
	return `${data["id"] === rootId ? "Tools" : "Tools updated"} · ${tools.length}`;
}

class CompactNoticeBox extends Box {
	private pad = 0;
	private open: boolean | undefined;
	private opened: Container | undefined;
	private readonly outputPad: number;
	private readonly view: { expanded: boolean; open: boolean };
	private readonly closed: {
		invalidate(): void;
		render(width: number): readonly string[];
	};
	private readonly createOpened: () => Container;

	constructor(
		outputPad: number,
		view: { expanded: boolean; open: boolean },
		closed: {
			invalidate(): void;
			render(width: number): readonly string[];
		},
		createOpened: () => Container,
		bgFn: (text: string) => string,
	) {
		super(0, 0, bgFn);
		this.outputPad = outputPad;
		this.view = view;
		this.closed = closed;
		this.createOpened = createOpened;
	}

	override invalidate(): void {
		this.opened?.invalidate();
		super.invalidate();
	}

	override render(width: number): readonly string[] {
		if (width < 1) return [];
		const nextPad = Math.min(this.outputPad, Math.floor((width - 1) / 2));
		if (this.pad !== nextPad) this.setPaddingX((this.pad = nextPad));
		if (this.open !== this.view.open) {
			this.open = this.view.open;
			this.clear();
			this.addChild(
				this.open ? (this.opened ??= this.createOpened()) : this.closed,
			);
		}
		return super.render(width);
	}
}

export function createCompactNoticeRenderer() {
	const views = new WeakMap<object, { expanded: boolean; open: boolean }>();

	function observe(key: object, expanded: boolean): void {
		// Global expansion can change while Chill hides the native-style notice.
		const state = views.get(key);
		if (state && state.expanded !== expanded) {
			state.expanded = expanded;
			state.open = expanded;
		}
	}

	function render(
		key: object,
		title: string,
		content: string,
		{
			expanded,
			keyHint,
			outputPad = 1,
			labelColor = "customMessageLabel",
		}: NoticeOptions,
		theme: Theme,
	): MouseRegion {
		// Pi rebuilds the component on invalidation; only a global toggle resets clicks.
		const previous = views.get(key);
		const view = previous ?? { expanded, open: expanded };
		if (previous) observe(key, expanded);
		else views.set(key, view);

		const label = title.replace(/\s+/g, " ").trim();
		const hint = theme.fg(
			"dim",
			` (${keyHint("app.tools.expand", "to expand")})`,
		);
		const hintWidth = visibleWidth(hint);
		const summary = `▸ ${label}`;
		const closed = {
			invalidate() {},
			render(width: number) {
				const titleWidth = width - hintWidth;
				const showHint = titleWidth >= 6;
				const text = truncateToWidth(
					summary,
					showHint ? titleWidth : width,
					"…",
				);
				return [theme.fg(labelColor, text) + (showHint ? hint : "")];
			},
		};
		const createOpened = () => {
			const opened = new Container();
			opened.addChild(new Text(theme.fg(labelColor, `▾ ${label}`), 0, 0));
			opened.addChild(
				new Markdown(content, 0, 0, getMarkdownTheme(), {
					color: (text) => theme.fg("customMessageText", text),
				}),
			);
			return opened;
		};
		const box = new CompactNoticeBox(
			outputPad,
			view,
			closed,
			createOpened,
			(text) => theme.bg("customMessageBg", text),
		);
		return new MouseRegion(box, (event) => {
			if (event.type !== "click" || event.button !== "left") return undefined;
			view.open = !view.open;
			return { handled: true };
		});
	}

	return { observe, render };
}
