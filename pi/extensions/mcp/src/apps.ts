// Tools that come with an app: the call goes on as usual, and its result is shown in the app as well.
import type { CallToolResult, Tool } from "@earendil-works/pi-mcp";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { AppViewer, type OpenApp } from "./app-viewer.ts";
import type { DialogQueue } from "./dialogs.ts";
import { openInBrowser } from "./open-in-browser.ts";
import { type AppsSetting, readSettings } from "./settings.ts";
import type { AppContextUpdate } from "./shared/app-session.ts";
import { appOf, readAppPage, toolVisibleTo } from "./shared/apps.ts";
import type { McpConnection } from "./shared/connection.ts";
import { errorMessage, type JsonObject } from "./shared/protocol.ts";
import { callTool } from "./shared/tool-calls.ts";
import { appContext } from "./shared/tool-copy.ts";

export class Apps {
	readonly #pi: ExtensionAPI;
	readonly #dialogs: DialogQueue;
	readonly #tools = new WeakMap<McpConnection, ReadonlyMap<string, Tool>>();
	/** What each app last said about itself, until the agent's next turn takes it. */
	readonly #context = new Map<string, string>();
	#viewer = new AppViewer();
	#ctx: ExtensionContext | undefined;

	constructor(pi: ExtensionAPI, dialogs: DialogQueue) {
		this.#pi = pi;
		this.#dialogs = dialogs;
	}

	start(ctx: ExtensionContext): void {
		this.#ctx = ctx;
	}

	async stop(): Promise<void> {
		this.#ctx = undefined;
		this.#context.clear();
		const viewer = this.#viewer;
		this.#viewer = new AppViewer();
		await viewer.close();
	}

	toolsListed(connection: McpConnection, tools: readonly Tool[]): void {
		this.#tools.set(
			connection,
			new Map(tools.map((tool) => [tool.name, tool])),
		);
	}

	/** Shows the app of a tool being called; undefined when it has none or none can be shown. */
	async show(
		connection: McpConnection,
		name: string,
		args: JsonObject,
		signal: AbortSignal,
	): Promise<OpenApp | undefined> {
		const setting: AppsSetting = readSettings().apps;
		const tool = this.#tools.get(connection)?.get(name);
		const uri = tool && appOf(tool);
		const ctx = this.#ctx;
		if (!tool || !uri || !ctx?.hasUI || setting === "off") return undefined;
		const viewer = this.#viewer;
		try {
			const page = await readAppPage(connection, uri, signal);
			const title = tool.title ?? tool.annotations?.title ?? tool.name;
			const key = `${connection.server}/${name}`;
			const app = await viewer.show({
				server: connection.server,
				title,
				page,
				tool,
				args,
				host: {
					callTool: (called, given) => this.#call(connection, called, given),
					readResource: (resource) =>
						connection.request("resources/read", { uri: resource }),
					updateContext: async (update) =>
						this.#remember(key, connection.server, name, update),
					sendMessage: (text, active) =>
						this.#say(connection.server, text, active),
					openLink: (url, active) =>
						this.#openLink(connection.server, url, active),
				},
			});
			if (!viewer.connected) await this.#bringUp(viewer, ctx, title, setting);
			return app;
		} catch (error) {
			if (!signal.aborted)
				ctx.ui.notify(
					`Can't show the app of ${connection.server}/${name}: ${errorMessage(error)}`,
					"warning",
				);
			return undefined;
		}
	}

	/** `/mcp-apps`. */
	async open(ctx: ExtensionContext): Promise<void> {
		if (this.#viewer.empty) {
			ctx.ui.notify("No apps in this session yet", "info");
			return;
		}
		if (!(await this.#viewer.open()))
			ctx.ui.notify(`Open ${await this.#viewer.address()}`, "warning");
	}

	/** What the apps want the agent to know, once. */
	takeContext(): string | undefined {
		if (this.#context.size === 0) return undefined;
		const text = [...this.#context.values()].join("\n");
		this.#context.clear();
		return text;
	}

	async #bringUp(
		viewer: AppViewer,
		ctx: ExtensionContext,
		title: string,
		setting: AppsSetting,
	): Promise<void> {
		if (setting === "open" && (await viewer.open())) return;
		ctx.ui.notify(`${title} is ready: /mcp-apps opens it`, "info");
	}

	#remember(
		key: string,
		server: string,
		tool: string,
		update: AppContextUpdate,
	): void {
		if (!update.text && !update.structuredContent) this.#context.delete(key);
		else this.#context.set(key, appContext(server, tool, update));
	}

	async #call(
		connection: McpConnection,
		name: string,
		args: JsonObject,
	): Promise<CallToolResult> {
		const tool = this.#tools.get(connection)?.get(name);
		if (!tool || !toolVisibleTo(tool, "app"))
			throw new Error(`The app can't use the tool ${name}`);
		const outcome = await callTool(connection, name, args);
		if (outcome.kind === "task")
			throw new Error("Apps can't start long-running tasks");
		return outcome.result;
	}

	async #say(server: string, text: string, active: boolean): Promise<void> {
		if (!(await this.#allowed(server, "send this to the agent", text, active)))
			throw new Error("Message sending denied");
		this.#pi.sendUserMessage(text, { deliverAs: "followUp" });
	}

	async #openLink(server: string, url: string, active: boolean): Promise<void> {
		if (!(await this.#allowed(server, "open this page", url, active)))
			throw new Error("Link opening denied");
		if (!(await openInBrowser(url))) throw new Error("No browser to open it");
	}

	/** An app may do what the person just clicked for. Anything else is asked. */
	async #allowed(
		server: string,
		action: string,
		detail: string,
		active: boolean,
	): Promise<boolean> {
		const ctx = this.#ctx;
		if (active || !ctx) return active;
		return this.#dialogs.run(() =>
			ctx.ui.confirm(`Let an app from ${server} ${action}?`, detail),
		);
	}
}
