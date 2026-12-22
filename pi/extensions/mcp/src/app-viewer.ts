// Shows MCP Apps in the person's browser: one page per session, on a local address only that page knows. Each
// server's apps run on an address of their own, so they reach neither the page nor another server's apps.
import { randomBytes } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { HEADERS, listen, LOOPBACK, readJson } from "./local-pages.ts";
import { openInBrowser } from "./open-in-browser.ts";
import {
	type AppDisplayMode,
	type AppHost,
	type AppOutcome,
	AppSession,
} from "./shared/app-session.ts";
import { appAllow, type AppPage, appPolicy } from "./shared/apps.ts";
import { isObject, type JsonObject } from "./shared/protocol.ts";
import { sandboxPage } from "./shared/sandbox-page.ts";
import { viewerPage } from "./viewer-page.ts";

const MAX_APPS = 20;

export interface OpenApp {
	settle(outcome: AppOutcome): void;
}

interface AppView {
	readonly id: string;
	readonly server: string;
	readonly title: string;
	readonly page: AppPage;
	readonly origin: string;
	readonly session: AppSession;
}

/** The app's host without what the viewer does itself. `active`: the person just clicked in the app. */
export interface ViewerHost extends Pick<
	AppHost,
	"callTool" | "readResource" | "updateContext"
> {
	sendMessage(text: string, active: boolean): Promise<void>;
	openLink(url: string, active: boolean): Promise<void>;
}

export class AppViewer {
	readonly #token = randomBytes(24).toString("base64url");
	readonly #apps = new Map<string, AppView>();
	readonly #sandboxes = new Map<string, Promise<string>>();
	readonly #servers = new Set<Server>();
	#origin: Promise<string> | undefined;
	#browser: ServerResponse | undefined;
	#active = false;
	#dark: boolean | undefined;
	#size: JsonObject = {};
	#closed = false;

	get empty(): boolean {
		return this.#apps.size === 0;
	}

	get connected(): boolean {
		return this.#browser !== undefined;
	}

	async address(): Promise<string> {
		this.#origin ??= listen((request, response) =>
			this.#serve(request, response),
		).then(({ origin, server }) => {
			this.#keep(server);
			return origin;
		});
		return `${await this.#origin}/${this.#token}/`;
	}

	/** Shows an app, and brings the page up when `open` and none is there. */
	async show(options: {
		readonly server: string;
		readonly title: string;
		readonly page: AppPage;
		readonly tool: object;
		readonly args: JsonObject;
		readonly host: ViewerHost;
	}): Promise<OpenApp> {
		await this.address();
		const { host, page, server, title } = options;
		const id = randomBytes(12).toString("base64url");
		const session = new AppSession({
			host: {
				callTool: (name, args) => host.callTool(name, args),
				readResource: (uri) => host.readResource(uri),
				updateContext: (update) => host.updateContext(update),
				sendMessage: (text) => host.sendMessage(text, this.#active),
				openLink: (url) => host.openLink(url, this.#active),
				setDisplayMode: async (mode: AppDisplayMode) => {
					this.#tell({ type: "mode", app: id, mode });
					return mode;
				},
			},
			hostInfo: { name: "pi", version: "1" },
			context: {
				toolInfo: { tool: options.tool },
				displayMode: "inline",
				availableDisplayModes: ["inline", "fullscreen"],
				platform: "desktop",
				userAgent: "pi",
				timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				...this.#viewContext(),
			},
			args: options.args,
			post: (message) => this.#tell({ type: "message", app: id, message }),
		});
		const view: AppView = {
			id,
			server,
			title,
			page,
			origin: await this.#sandbox(server),
			session,
		};
		if (this.#closed) throw new Error("The session ended");
		this.#apps.set(id, view);
		this.#announce(view);
		for (const old of [...this.#apps.values()].slice(0, -MAX_APPS))
			void this.#remove(old, "Replaced by newer apps");
		return { settle: (outcome) => session.settle(outcome) };
	}

	async open(): Promise<boolean> {
		return openInBrowser(await this.address());
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		await Promise.all(
			[...this.#apps.values()].map((view) =>
				this.#remove(view, "The session ended"),
			),
		);
		this.#tell({ type: "ended" });
		this.#browser?.end();
		for (const server of this.#servers) {
			server.close();
			server.closeAllConnections();
		}
	}

	#keep(server: Server): void {
		if (this.#closed) server.close();
		else this.#servers.add(server);
	}

	/** The origin a server's apps run on. */
	#sandbox(server: string): Promise<string> {
		const known = this.#sandboxes.get(server);
		if (known) return known;
		const made = listen((request, response) => {
			void this.#serveSandbox(server, request, response);
		}).then((listener) => {
			this.#keep(listener.server);
			return listener.origin;
		});
		this.#sandboxes.set(server, made);
		return made;
	}

	async #serveSandbox(
		server: string,
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<void> {
		const view = this.#apps.get(request.url?.slice(1) ?? "");
		const hostOrigin = await this.#origin;
		if (!view || view.server !== server || !hostOrigin) {
			response.writeHead(404).end();
			return;
		}
		response
			.writeHead(200, {
				...HEADERS,
				"content-type": "text/html; charset=utf-8",
				"content-security-policy": `${appPolicy(view.page.domains)}; frame-ancestors ${hostOrigin}`,
			})
			.end(
				sandboxPage({
					hostOrigin,
					allow: appAllow(view.page.permissions),
				}),
			);
	}

	#serve(request: IncomingMessage, response: ServerResponse): void {
		const base = `/${this.#token}/`;
		if (request.method === "GET" && request.url === base) {
			const nonce = randomBytes(16).toString("base64");
			response
				.writeHead(200, {
					...HEADERS,
					"content-type": "text/html; charset=utf-8",
					"content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-src http://${LOOPBACK}:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
				})
				.end(viewerPage(nonce));
			return;
		}
		if (request.method === "GET" && request.url === base + "events") {
			this.#connect(response);
			return;
		}
		if (
			request.method === "POST" &&
			request.url === base + "messages" &&
			request.headers.origin === `http://${request.headers.host}`
		) {
			readJson(request).then(
				(body) => {
					this.#receive(body);
					response.writeHead(204, HEADERS).end();
				},
				() => response.writeHead(400, HEADERS).end(),
			);
			return;
		}
		response.writeHead(404, HEADERS).end();
	}

	/** One page at a time: an app can't answer to two. */
	#connect(response: ServerResponse): void {
		this.#tell({ type: "replaced" });
		this.#browser?.end();
		response.writeHead(200, {
			...HEADERS,
			"content-type": "text/event-stream",
		});
		this.#browser = response;
		response.once("close", () => {
			if (this.#browser === response) this.#browser = undefined;
		});
		response.write(":\n\n");
		for (const view of this.#apps.values()) {
			view.session.reloading();
			this.#announce(view);
		}
	}

	#announce({ id, origin, page, server, title }: AppView): void {
		this.#tell({
			type: "app",
			app: id,
			server,
			title,
			url: `${origin}/${id}`,
			allow: appAllow(page.permissions),
			border: page.prefersBorder !== false,
		});
	}

	#receive(body: unknown): void {
		if (!isObject(body)) return;
		const { active, app, dark, height, message, type, width } = body;
		if (type === "view") {
			if (typeof dark === "boolean") this.#dark = dark;
			if (typeof width === "number" && typeof height === "number")
				this.#size = { width, maxHeight: height };
			for (const { session } of this.#apps.values())
				session.updateHostContext(this.#viewContext());
			return;
		}
		const view = typeof app === "string" ? this.#apps.get(app) : undefined;
		if (!view) return;
		if (type === "close") {
			void this.#remove(view, "Closed by the user");
			return;
		}
		if (
			isObject(message) &&
			message["method"] === "ui/notifications/sandbox-proxy-ready"
		) {
			this.#tell({
				type: "message",
				app: view.id,
				message: {
					jsonrpc: "2.0",
					method: "ui/notifications/sandbox-resource-ready",
					params: { html: view.page.html },
				},
			});
			return;
		}
		// Read before `receive` returns: a request reaches the host without a pause in between.
		this.#active = active === true;
		view.session.receive(message);
	}

	#viewContext(): JsonObject {
		return {
			...(this.#dark === undefined
				? {}
				: { theme: this.#dark ? "dark" : "light" }),
			...("width" in this.#size ? { containerDimensions: this.#size } : {}),
		};
	}

	/** The app stays reachable while it finishes, so it can answer. */
	async #remove(view: AppView, reason: string): Promise<void> {
		if (this.#browser) await view.session.close(reason);
		this.#apps.delete(view.id);
		this.#tell({ type: "closed", app: view.id });
	}

	#tell(event: JsonObject): void {
		this.#browser?.write(`data: ${JSON.stringify(event)}\n\n`);
	}
}
