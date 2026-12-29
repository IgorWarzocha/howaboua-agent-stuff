// Where apps run: a page on an origin of its own (the answer's sandbox makes it opaque), which only Pi's page may
// frame. It holds no app yet: the page posts the app's HTML in, and the policy here binds it.
import { randomBytes } from "node:crypto";
import { contribute, forbidden } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { mcpPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import { appAllow, type AppPage, appPolicy } from "../shared/apps.ts";
import { sandboxPage } from "../shared/sandbox-page.ts";

const PATH = mcpPlugin.route("app");
const FRAME_LIFE_MS = 60_000;

const frames = new Map<string, Pick<AppPage, "domains" | "permissions">>();

/** A place for one opening of an app. A frame sends no cookies: `signedFrame` lets it in. */
export function frameFor(page: AppPage): { url: string; allow: string } {
	const id = randomBytes(18).toString("base64url");
	frames.set(id, page);
	setTimeout(() => frames.delete(id), FRAME_LIFE_MS).unref();
	return { url: `${PATH}/${id}`, allow: appAllow(page.permissions) };
}

/** `path` signed in for one request, as the person who opens the app. */
export async function signedFrame(
	path: string,
	ctx: RoamContext,
): Promise<string> {
	const { principal } = ctx;
	if (principal?.kind !== "person" || principal.signIn === undefined)
		throw forbidden("mcp: only a signed-in person opens an app");
	const signIns = await ctx.get(SignIns, {});
	return (await signIns.urlToken({ signIn: principal.signIn, path }, ctx)).url;
}

export function serveAppFrames(host: RoamFacetHost): void {
	contribute(host, mcpPlugin.id("app-frames"), (self) => {
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${PATH}/:frame`]: {
					handler: async (request) => {
						const page = frames.get(request.params["frame"] ?? "");
						if (!page) return { kind: "error", status: 404 };
						const ancestors = ["'self'", request.framer ?? ""].join(" ").trim();
						return {
							kind: "html",
							body: sandboxPage({
								hostOrigin: "*",
								allow: appAllow(page.permissions),
							}),
							headers: {
								"Content-Security-Policy": `${appPolicy(page.domains)}; sandbox allow-scripts allow-forms; frame-ancestors ${ancestors}`,
								...(request.framer === undefined
									? { "X-Frame-Options": "SAMEORIGIN" }
									: {}),
							},
						};
					},
				},
			},
		});
	});
}
