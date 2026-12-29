// The host's side of one MCP App: the messages between the app's page and its host. It knows nothing of
// frames or sockets, so it runs wherever the host keeps it. Safe to import in a browser.
import {
	errorMessage,
	INVALID_PARAMS,
	isObject,
	type JsonObject,
	METHOD_NOT_FOUND,
} from "./protocol.ts";

const APPS_VERSION = "2026-01-26";
const REFUSED = -32000;
const TEARDOWN_TIMEOUT_MS = 2_000;

export type AppDisplayMode = "inline" | "fullscreen" | "pip";

export interface AppContextUpdate {
	readonly text: string;
	readonly structuredContent?: JsonObject;
}

export interface AppHost {
	/** Calls a tool the app may see. The result goes to the app whole. */
	callTool(name: string, args: JsonObject): Promise<object>;
	readResource(uri: string): Promise<object>;
	/** Says something in the conversation on the person's behalf. */
	sendMessage(text: string): Promise<void>;
	/** Replaces what the model is told about the app at its next turn. */
	updateContext(update: AppContextUpdate): Promise<void>;
	openLink(url: string): Promise<void>;
	/** Answers with the mode the app is in afterwards. */
	setDisplayMode?(mode: AppDisplayMode): Promise<AppDisplayMode>;
	onSize?(size: { readonly width?: number; readonly height?: number }): void;
}

export type AppOutcome =
	| { readonly kind: "result"; readonly result: object }
	| { readonly kind: "cancelled"; readonly reason: string };

function textOf(content: unknown): string {
	const blocks: unknown[] = Array.isArray(content) ? content : [content];
	return blocks
		.flatMap((block) =>
			isObject(block) &&
			block["type"] === "text" &&
			typeof block["text"] === "string"
				? [block["text"]]
				: [],
		)
		.join("\n");
}

const MODES: readonly AppDisplayMode[] = ["inline", "fullscreen", "pip"];

export class AppSession {
	readonly #host: AppHost;
	readonly #hostInfo: { readonly name: string; readonly version: string };
	readonly #post: (message: JsonObject) => void;
	readonly #args: JsonObject;
	#context: JsonObject;
	#outcome: AppOutcome | undefined;
	#ready = false;
	#appModes: readonly unknown[] | undefined;
	#teardown: { readonly id: string; readonly done: () => void } | undefined;

	constructor(options: {
		readonly host: AppHost;
		readonly hostInfo: { readonly name: string; readonly version: string };
		/** The host context the app starts with (theme, sizes, the tool). */
		readonly context: JsonObject;
		readonly args: JsonObject;
		readonly post: (message: JsonObject) => void;
	}) {
		this.#host = options.host;
		this.#hostInfo = options.hostInfo;
		this.#context = options.context;
		this.#args = options.args;
		this.#post = options.post;
	}

	/** How the tool call ended. Shown to the app now, or as soon as it is ready. */
	settle(outcome: AppOutcome): void {
		if (this.#outcome) return;
		this.#outcome = outcome;
		if (this.#ready) this.#sendOutcome(outcome);
	}

	updateHostContext(change: JsonObject): void {
		this.#context = { ...this.#context, ...change };
		if (this.#ready)
			this.#notify("ui/notifications/host-context-changed", change);
	}

	/** The page is loading again. The app says when it is ready. */
	reloading(): void {
		this.#ready = false;
	}

	/** Lets the app finish before its page goes. */
	async close(reason: string): Promise<void> {
		if (!this.#ready || this.#teardown) return;
		const done = Promise.withResolvers<void>();
		const id = "teardown";
		this.#teardown = { id, done: done.resolve };
		this.#post({
			jsonrpc: "2.0",
			id,
			method: "ui/resource-teardown",
			params: { reason },
		});
		const timer = setTimeout(done.resolve, TEARDOWN_TIMEOUT_MS);
		await done.promise;
		clearTimeout(timer);
		this.#ready = false;
	}

	/** Takes a message the app's page posted. */
	receive(message: unknown): void {
		if (!isObject(message) || message["jsonrpc"] !== "2.0") return;
		const { id, method } = message;
		const params = isObject(message["params"]) ? message["params"] : {};
		if (typeof method !== "string") {
			if (id !== undefined && id === this.#teardown?.id) this.#teardown.done();
			return;
		}
		if (typeof id === "string" || typeof id === "number") {
			this.#answer(method, params).then(
				(result) => this.#post({ jsonrpc: "2.0", id, result }),
				(error: unknown) =>
					this.#post({
						jsonrpc: "2.0",
						id,
						error: {
							code: error instanceof AppRequestError ? error.code : REFUSED,
							message: errorMessage(error),
						},
					}),
			);
			return;
		}
		if (method === "ui/notifications/initialized") {
			if (this.#ready) return;
			this.#ready = true;
			this.#notify("ui/notifications/tool-input", { arguments: this.#args });
			if (this.#outcome) this.#sendOutcome(this.#outcome);
		} else if (method === "ui/notifications/size-changed") {
			const { width, height } = params;
			this.#host.onSize?.({
				...(typeof width === "number" && width >= 0 ? { width } : {}),
				...(typeof height === "number" && height >= 0 ? { height } : {}),
			});
		}
	}

	async #answer(method: string, params: JsonObject): Promise<object> {
		switch (method) {
			case "ui/initialize": {
				const app = params["appCapabilities"];
				const modes = isObject(app) ? app["availableDisplayModes"] : undefined;
				this.#appModes = Array.isArray(modes) ? modes : undefined;
				// A page that loaded again starts over.
				this.#ready = false;
				return {
					protocolVersion: APPS_VERSION,
					hostInfo: this.#hostInfo,
					hostCapabilities: {
						openLinks: {},
						serverTools: {},
						serverResources: {},
						logging: {},
						message: { text: {} },
						updateModelContext: { text: {}, structuredContent: {} },
					},
					hostContext: this.#context,
				};
			}
			case "ping":
				return {};
			case "tools/call": {
				const args = params["arguments"];
				return this.#host.callTool(
					required(params, "name"),
					isObject(args) ? args : {},
				);
			}
			case "resources/read":
				return this.#host.readResource(required(params, "uri"));
			case "ui/message": {
				const text = textOf(params["content"]).trim();
				if (!text)
					throw new AppRequestError(INVALID_PARAMS, "Only text can be sent");
				await this.#host.sendMessage(text);
				return {};
			}
			case "ui/update-model-context": {
				const { content, structuredContent } = params;
				await this.#host.updateContext({
					text: textOf(content),
					...(isObject(structuredContent) ? { structuredContent } : {}),
				});
				return {};
			}
			case "ui/open-link": {
				const url = URL.parse(required(params, "url"));
				if (!url || (url.protocol !== "https:" && url.protocol !== "http:"))
					throw new AppRequestError(INVALID_PARAMS, "Invalid URL");
				await this.#host.openLink(url.href);
				return {};
			}
			case "ui/request-display-mode": {
				const mode = MODES.find((known) => known === params["mode"]);
				const available = this.#context["availableDisplayModes"];
				if (
					mode &&
					this.#host.setDisplayMode &&
					Array.isArray(available) &&
					available.includes(mode) &&
					(!this.#appModes || this.#appModes.includes(mode))
				) {
					const now = await this.#host.setDisplayMode(mode);
					this.updateHostContext({ displayMode: now });
				}
				return { mode: this.#context["displayMode"] ?? "inline" };
			}
			default:
				throw new AppRequestError(
					METHOD_NOT_FOUND,
					`Method not found: ${method}`,
				);
		}
	}

	#sendOutcome(outcome: AppOutcome): void {
		if (outcome.kind === "result")
			this.#notify("ui/notifications/tool-result", { ...outcome.result });
		else
			this.#notify("ui/notifications/tool-cancelled", {
				reason: outcome.reason,
			});
	}

	#notify(method: string, params: JsonObject): void {
		this.#post({ jsonrpc: "2.0", method, params });
	}
}

class AppRequestError extends Error {
	readonly code: number;
	constructor(code: number, message: string) {
		super(message);
		this.code = code;
	}
}

function required(params: JsonObject, key: string): string {
	const value = params[key];
	if (typeof value !== "string" || value === "")
		throw new AppRequestError(INVALID_PARAMS, `Missing ${key}`);
	return value;
}
