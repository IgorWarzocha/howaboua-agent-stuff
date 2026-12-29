// MCP Apps: which tools show an app, the app's page as the server sends it, and the limits it runs under.
import type { Tool } from "@earendil-works/pi-mcp";
import type { McpConnection } from "./connection.ts";
import { APP_MIME_TYPE, isObject, type JsonObject } from "./protocol.ts";

const PERMISSIONS = {
	camera: "camera",
	microphone: "microphone",
	geolocation: "geolocation",
	clipboardWrite: "clipboard-write",
} as const;

export type AppPermission = keyof typeof PERMISSIONS;

export interface AppDomains {
	readonly connectDomains: readonly string[];
	readonly resourceDomains: readonly string[];
	readonly frameDomains: readonly string[];
	readonly baseUriDomains: readonly string[];
}

export interface AppPage {
	readonly uri: string;
	readonly html: string;
	readonly domains: AppDomains;
	readonly permissions: readonly AppPermission[];
	readonly prefersBorder?: boolean;
}

const uiMeta = (item: { readonly _meta?: JsonObject }) => {
	const ui = item._meta?.["ui"];
	return isObject(ui) ? ui : undefined;
};

/** The address of the app a tool shows its results in. */
export function appOf(tool: Tool): string | undefined {
	const uri = uiMeta(tool)?.["resourceUri"] ?? tool._meta?.["ui/resourceUri"];
	return typeof uri === "string" && uri.startsWith("ui://") ? uri : undefined;
}

/** Tools for the app alone stay hidden from the model, and the reverse. */
export function toolVisibleTo(tool: Tool, to: "model" | "app"): boolean {
	const visibility = uiMeta(tool)?.["visibility"];
	return !Array.isArray(visibility) || visibility.includes(to);
}

/** Origins only: anything else could smuggle further directives into the policy. */
const ORIGIN =
	/^(?:https?|wss?):\/\/(?:\*\.)?(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[a-f0-9:]+\])(?::(?:\d+|\*))?\/?$/i;

function origins(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter(
				(origin): origin is string =>
					typeof origin === "string" && ORIGIN.test(origin),
			)
		: [];
}

export async function readAppPage(
	connection: McpConnection,
	uri: string,
	signal?: AbortSignal,
): Promise<AppPage> {
	const options = signal ? { signal } : {};
	const { contents } = await connection.request(
		"resources/read",
		{ uri },
		options,
	);
	const page: unknown = Array.isArray(contents) ? contents[0] : undefined;
	if (!isObject(page)) throw new Error("The server sent no page for the app");
	const { mimeType, text, blob } = page;
	if (
		typeof mimeType !== "string" ||
		mimeType.replaceAll(/[\s"]/g, "").toLowerCase() !== APP_MIME_TYPE
	)
		throw new Error("The server sent an app of an unknown kind");
	const html =
		typeof text === "string"
			? text
			: typeof blob === "string"
				? Buffer.from(blob, "base64").toString("utf8")
				: undefined;
	if (html === undefined) throw new Error("The server sent an empty app");

	let ui = uiMeta(page);
	if (!ui) {
		// Servers may describe the page in their listing alone.
		const listed = await connection
			.list("resources/list", "resources", options)
			.catch(() => []);
		const entry = listed.find((item) => isObject(item) && item["uri"] === uri);
		ui = isObject(entry) ? uiMeta(entry) : undefined;
	}
	const csp = isObject(ui?.["csp"]) ? ui["csp"] : {};
	const asked = isObject(ui?.["permissions"]) ? ui["permissions"] : {};
	const border = ui?.["prefersBorder"];
	return {
		uri,
		html,
		domains: {
			connectDomains: origins(csp["connectDomains"]),
			resourceDomains: origins(csp["resourceDomains"]),
			frameDomains: origins(csp["frameDomains"]),
			baseUriDomains: origins(csp["baseUriDomains"]),
		},
		permissions: (Object.keys(PERMISSIONS) as AppPermission[]).filter((name) =>
			isObject(asked[name]),
		),
		...(typeof border === "boolean" ? { prefersBorder: border } : {}),
	};
}

/** The content security policy of an app's page. */
export function appPolicy(domains: AppDomains): string {
	const sources = (...parts: (string | readonly string[])[]) =>
		parts.flat().join(" ") || "'none'";
	const { connectDomains, resourceDomains, frameDomains, baseUriDomains } =
		domains;
	const files = sources("data:", "blob:", resourceDomains);
	return [
		"default-src 'none'",
		`script-src ${sources("'self'", "'unsafe-inline'", "blob:", resourceDomains)}`,
		`style-src ${sources("'self'", "'unsafe-inline'", resourceDomains)}`,
		`img-src ${files}`,
		`font-src ${files}`,
		`media-src ${files}`,
		"worker-src blob:",
		`connect-src ${sources(connectDomains)}`,
		`frame-src ${sources(frameDomains)}`,
		"object-src 'none'",
		"form-action 'none'",
		`base-uri ${baseUriDomains.length > 0 ? sources(baseUriDomains) : "'self'"}`,
	].join("; ");
}

/** The `allow` attribute of an app's frames. */
export function appAllow(permissions: readonly AppPermission[]): string {
	return permissions.map((name) => PERMISSIONS[name]).join("; ");
}
