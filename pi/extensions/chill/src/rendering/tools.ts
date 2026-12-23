import { type ToolRenderers } from "@earendil-works/pi-coding-agent";
import {
	Box,
	type Component,
	Container,
	MouseRegion,
	Text,
} from "@earendil-works/pi-tui";
import type { ActivityGroup } from "../activity/group.js";
import type { ActivityTimeline } from "../activity/timeline.js";
import { renderActivityHeading, renderResultFallback } from "./heading.js";

type CallRenderer = NonNullable<ToolRenderers["renderCall"]>;
type RenderContext = Parameters<CallRenderer>[2];
type RenderTheme = Parameters<CallRenderer>[1];

const EMPTY_LINES: readonly string[] = [];
const EMPTY_COMPONENT: Component = {
	invalidate() {},
	render: () => EMPTY_LINES,
};

interface CachedHeading {
	group: ActivityGroup;
	theme: RenderTheme;
	outputPad: number;
	component: Component;
}

interface CallView {
	detailsOpen: boolean | undefined;
	nativeExpanded: boolean;
	nativeState: RenderContext["state"] | undefined;
	state: Record<string, unknown>;
	callComponent: Component | undefined;
	resultComponent: Component | undefined;
	offShell: Box | undefined;
	callContainer: ActivityCallContainer | undefined;
	heading: CachedHeading | undefined;
}

class ActivityCallContainer extends Container {
	private readonly view: CallView;

	constructor(view: CallView) {
		super();
		this.view = view;
	}

	override invalidate(): void {
		// Folded children are detached, but retain native rendering caches.
		this.view.callComponent?.invalidate();
		this.view.resultComponent?.invalidate();
		super.invalidate();
	}
}

export class ActivityRenderers {
	private readonly views = new Map<string, CallView>();
	readonly timeline: ActivityTimeline;
	private readonly isEnabled: () => boolean;
	constructor(
		timeline: ActivityTimeline,
		isEnabled: () => boolean = () => true,
	) {
		this.timeline = timeline;
		this.isEnabled = isEnabled;
	}

	clear(): void {
		this.views.clear();
	}

	prune(): void {
		for (const id of this.views.keys()) {
			if (!this.timeline.calls.has(id)) this.views.delete(id);
		}
	}

	private view(id: string): CallView {
		let view = this.views.get(id);
		if (!view) {
			view = {
				detailsOpen: undefined,
				nativeExpanded: false,
				nativeState: undefined,
				state: {},
				callComponent: undefined,
				resultComponent: undefined,
				offShell: undefined,
				callContainer: undefined,
				heading: undefined,
			};
			this.views.set(id, view);
		}
		return view;
	}

	private rawVisible(context: RenderContext): boolean {
		const member = this.timeline.calls.get(context.toolCallId);
		return (
			(!this.isEnabled() || member?.group.open === true) &&
			(this.view(context.toolCallId).detailsOpen ?? context.expanded)
		);
	}

	private box(
		theme: RenderTheme,
		context: RenderContext,
		paddingY: number,
	): Box {
		const color =
			context.isError ||
			(this.isEnabled() &&
				this.timeline.calls.get(context.toolCallId)?.call.status === "error")
				? "toolErrorBg"
				: context.isPartial
					? "toolPendingBg"
					: "toolSuccessBg";
		return new Box(context.outputPad, paddingY, (line) =>
			theme.bg(color, line),
		);
	}

	private frame(
		original: ToolRenderers | undefined,
		child: Component,
		theme: RenderTheme,
		context: RenderContext,
	): Component {
		if (original?.renderShell === "self") return child;
		const shell = this.box(theme, context, 0);
		shell.addChild(child);
		return shell;
	}

	private toggleDetails(child: Component, context: RenderContext): MouseRegion {
		return new MouseRegion(child, (event) => {
			if (event.type !== "click" || event.button !== "left") return undefined;
			const view = this.view(context.toolCallId);
			view.detailsOpen = !this.rawVisible(context);
			if (view.detailsOpen) {
				const group = this.timeline.calls.get(context.toolCallId)?.group;
				if (this.isEnabled() && group && !group.open) {
					group.open = true;
					group.refresh();
				}
			}
			context.invalidate();
			return { handled: true };
		});
	}

	private headingFor(
		view: CallView,
		group: ActivityGroup,
		theme: RenderTheme,
		outputPad: number,
	): Component {
		const cached = view.heading;
		if (
			cached &&
			cached.group === group &&
			cached.theme === theme &&
			cached.outputPad === outputPad
		)
			return cached.component;
		const component = renderActivityHeading(group, theme, outputPad);
		view.heading = { group, theme, outputPad, component };
		return component;
	}

	resolve(name: string, original: ToolRenderers | undefined): ToolRenderers {
		return {
			renderShell: "self",
			renderCall: (args, theme, context) => {
				const { group, call } = this.timeline.add(context.toolCallId, name);
				const member = group.members.get(call.id);
				if (member) member.invalidate = context.invalidate;
				const view = this.view(call.id);
				// Native Ctrl+O supersedes an individual click choice. Keep that choice
				// only until the native expansion state actually changes.
				if (view.nativeState !== context.state) {
					view.nativeState = context.state;
					view.nativeExpanded = context.expanded;
				} else if (view.nativeExpanded !== context.expanded) {
					view.nativeExpanded = context.expanded;
					view.detailsOpen = undefined;
					group.nativeExpansion(context.expanded, call.id);
				}
				const container = (view.callContainer ??= new ActivityCallContainer(
					view,
				));
				view.offShell = undefined;
				const enabled = this.isEnabled();
				const heading =
					enabled && group.anchorId === call.id
						? this.headingFor(view, group, theme, context.outputPad)
						: undefined;
				if (member) {
					if (heading) member.invalidateHeading = () => heading.invalidate();
					else delete member.invalidateHeading;
				}
				const showRaw = !enabled || this.rawVisible(context);
				if (showRaw) {
					// The wrapped renderer owns its own mutable state and cached components.
					// Passing Chill's container back as lastComponent would corrupt reuse.
					const rawContext = {
						...context,
						expanded: view.detailsOpen ?? context.expanded,
						state: view.state,
						lastComponent: view.callComponent,
					};
					const child =
						original?.renderCall?.(args, theme, rawContext) ??
						new Text(`${name}\n${JSON.stringify(args, null, 2)}`, 0, 0);
					view.callComponent = child;
					if (!enabled && original?.renderShell !== "self") {
						container.clear();
						view.offShell = this.box(theme, context, 1);
						view.offShell.addChild(this.toggleDetails(child, context));
						return view.offShell;
					}
					container.clear();
					if (heading) container.addChild(heading);
					container.addChild(
						this.toggleDetails(
							this.frame(original, child, theme, context),
							context,
						),
					);
				} else if (group.open) {
					const status = context.isError ? "error" : call.status;
					container.clear();
					if (heading) container.addChild(heading);
					container.addChild(
						this.toggleDetails(
							new Text(
								theme.fg(
									status === "error" || status === "interrupted"
										? "warning"
										: "muted",
									`  ▸ ${name} · ${status}`,
								),
								context.outputPad,
								0,
							),
							context,
						),
					);
				} else if (heading) {
					if (
						container.children.length !== 1 ||
						container.children[0] !== heading
					) {
						container.clear();
						container.addChild(heading);
					}
				} else if (container.children.length > 0) {
					container.clear();
				}
				return container;
			},
			renderResult: (result, options, theme, context) => {
				if (this.isEnabled() && !this.rawVisible(context))
					return EMPTY_COMPONENT;
				const view = this.view(context.toolCallId);
				const rawContext = {
					...context,
					expanded: view.detailsOpen ?? context.expanded,
					state: view.state,
					lastComponent: view.resultComponent,
				};
				const child =
					original?.renderResult?.(
						result,
						{ ...options, expanded: rawContext.expanded },
						theme,
						rawContext,
					) ??
					renderResultFallback(
						result,
						rawContext.expanded,
						theme,
						context.keyHint,
					);
				view.resultComponent = child;
				if (!this.isEnabled() && view.offShell) {
					view.offShell.addChild(this.toggleDetails(child, context));
					return EMPTY_COMPONENT;
				}
				return this.toggleDetails(
					this.frame(original, child, theme, context),
					context,
				);
			},
		};
	}
}
