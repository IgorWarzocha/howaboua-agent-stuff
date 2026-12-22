// `/mcp-apps` and `/mcp-activity`. `/mcp` is Pi's.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Apps } from "./apps.ts";
import type { EventDesk } from "./event-desk.ts";
import { type AppsSetting, setApps } from "./settings.ts";
import { errorMessage } from "./shared/protocol.ts";
import type { TaskBoard } from "./task-board.ts";

export function registerCommands(
	pi: ExtensionAPI,
	apps: Apps,
	events: EventDesk,
	tasks: TaskBoard,
): void {
	const settings: Record<AppsSetting, string> = {
		open: "Apps open in the browser",
		link: "Apps wait for /mcp-apps",
		off: "Apps are off from the next connection",
	};
	pi.registerCommand("mcp-apps", {
		description: "Open the MCP apps of this session: /mcp-apps [open|link|off]",
		getArgumentCompletions: (prefix) =>
			Object.entries(settings)
				.filter(([value]) => value.startsWith(prefix.trim()))
				.map(([value, description]) => ({ value, label: value, description })),
		handler: async (args, ctx) => {
			const value = args.trim();
			if (value === "open" || value === "link" || value === "off") {
				setApps(value);
				ctx.ui.notify(settings[value], "info");
				return;
			}
			await apps.open(ctx);
		},
	});
	pi.registerCommand("mcp-activity", {
		description: "Running MCP tasks and event subscriptions",
		handler: async (_args, ctx) => {
			const items = [
				...tasks.list().map(({ id, server, tool }) => ({
					label: `Task ${id}: ${server}/${tool}`,
					stop: () => tasks.cancel(id),
				})),
				...events.subscriptions().map(({ event, id, server }) => ({
					label: `Subscription ${id}: ${server}/${event}`,
					stop: () => Promise.resolve(events.unsubscribe(id)),
				})),
			];
			if (items.length === 0) {
				ctx.ui.notify("No MCP tasks or subscriptions running", "info");
				return;
			}
			const choice = await ctx.ui.select(
				"MCP activity: choose one to stop",
				items.map(({ label }) => label),
			);
			const item = items.find(({ label }) => label === choice);
			if (!item) return;
			try {
				ctx.ui.notify(await item.stop(), "info");
			} catch (error) {
				ctx.ui.notify(errorMessage(error), "error");
			}
		},
	});
}
