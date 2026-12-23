// The page between a host and an app: it runs on an origin of its own, holds the app's page in a frame, and
// passes messages on. The host's answer to its request carries the app's content security policy, which the
// inner frame takes over.

/**
 * `allow` is the inner frame's permission list, `hostOrigin` the only page the sandbox talks to: `*` where the
 * answer's `frame-ancestors` lets no other page frame it.
 */
export function sandboxPage(options: {
	readonly hostOrigin: string;
	readonly allow: string;
}): string {
	const settings = JSON.stringify(options).replaceAll("<", "\\u003c");
	return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent;color-scheme:light dark}iframe{display:block;border:0;width:100%;height:100%;background:transparent}</style>
</head>
<body>
<script>
(() => {
	const { hostOrigin, allow } = ${settings};
	const RESERVED = "ui/notifications/sandbox-";
	let view;
	addEventListener("message", (event) => {
		const message = event.data;
		if (event.source === parent && (hostOrigin === "*" || event.origin === hostOrigin)) {
			if (message?.method === RESERVED + "resource-ready") {
				if (view) return;
				view = document.createElement("iframe");
				view.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
				if (allow) view.setAttribute("allow", allow);
				view.srcdoc = message.params.html;
				document.body.append(view);
			} else view?.contentWindow?.postMessage(message, "*");
		} else if (view && event.source === view.contentWindow) {
			if (typeof message?.method === "string" && message.method.startsWith(RESERVED)) return;
			parent.postMessage(message, hostOrigin);
		}
	});
	parent.postMessage({ jsonrpc: "2.0", method: RESERVED + "proxy-ready", params: {} }, hostOrigin);
})();
</script>
</body>
</html>`;
}
