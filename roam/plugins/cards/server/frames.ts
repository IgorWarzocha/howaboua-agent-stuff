// Where cards run: a page on an origin of its own, which only Roam's page may frame. It starts empty. Roam's page
// posts the renderer in, so the browser fetches that once and keeps it. Both are the same for everybody and hold
// nothing of the person's, so they need no sign-in, which a sealed page could not give.
import { gzipSync } from "node:zlib";
import { contribute } from "@earendil-works/pi-roam/v1";
import { Http } from "@earendil-works/pi-roam/v1/server";
import code from "../shared/card-renderer.txt";
import { FRAME, RENDERER } from "../frame-routes.ts";
import { cardsPlugin, type RoamFacetHost } from "../plugin.ts";

const POLICY = [
	"default-src 'none'",
	"script-src 'unsafe-inline'",
	"style-src 'unsafe-inline'",
	// Nothing from the web: a picture's address could carry the chat out.
	"img-src data: blob:",
	"media-src data: blob:",
	"font-src data:",
	"base-uri 'none'",
	"form-action 'none'",
	"sandbox allow-scripts",
].join("; ");

const EMPTY = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:transparent}</style></head>
<body><div id="card"></div><script>
addEventListener("message", function start({ data, source }) {
	if (source !== parent || data?.kind !== "code") return;
	removeEventListener("message", start);
	const script = document.createElement("script");
	script.textContent = data.code;
	document.body.append(script);
});
parent.postMessage({ kind: "boot" }, "*");
</script></body>
</html>`;

let packed: Uint8Array | undefined;

export function serveFrames(host: RoamFacetHost): void {
	contribute(host, cardsPlugin.id("frame-page"), (self) => {
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${FRAME}`]: {
					public: true,
					handler: async ({ framer }) => ({
						kind: "html",
						body: EMPTY,
						headers: {
							"Content-Security-Policy": `${POLICY}; frame-ancestors 'self' ${framer ?? ""}`,
							...(framer === undefined
								? { "X-Frame-Options": "SAMEORIGIN" }
								: {}),
						},
					}),
				},
				[`GET ${RENDERER}`]: {
					public: true,
					handler: async () => {
						packed ??= gzipSync(code);
						const body = packed;
						return {
							kind: "bytes",
							mime: "text/javascript",
							size: body.length,
							read: async (offset, length) =>
								body.subarray(offset, offset + length),
							headers: {
								"Cache-Control": "private, max-age=31536000, immutable",
								"Content-Encoding": "gzip",
							},
						};
					},
				},
			},
		});
	});
}
