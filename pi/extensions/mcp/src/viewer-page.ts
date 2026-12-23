// The browser page around the apps: a list of them, one shown at a time. It only carries messages between the
// apps' frames and Pi.

export function viewerPage(nonce: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>MCP apps</title>
<style nonce="${nonce}">
:root{color-scheme:light dark;--line:light-dark(#d9d9de,#34343a);--soft:light-dark(#6b6b74,#9a9aa5);--fill:light-dark(#f1f1f4,#232328)}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;font:14px/1.4 system-ui,sans-serif;background:light-dark(#fff,#18181b);color:light-dark(#18181b,#f4f4f5)}
nav{display:flex;gap:4px;padding:8px;overflow-x:auto;border-bottom:1px solid var(--line)}
nav:empty{display:none}
.tab{display:flex;border-radius:8px}
.tab[data-shown]{background:var(--fill)}
button{font:inherit;color:inherit;background:none;border:0;border-radius:8px;padding:6px 10px;cursor:pointer;white-space:nowrap}
button:focus-visible{outline:2px solid Highlight;outline-offset:-2px}
small{color:var(--soft);margin-left:6px}
main{flex:1;min-height:0;overflow:auto;padding:16px}
main[data-full]{padding:0}
p{color:var(--soft);text-align:center;margin:20vh 16px}
iframe{display:block;width:100%;height:480px;border:0;border-radius:10px}
iframe[data-border]{border:1px solid var(--line)}
main[data-full] iframe{height:100%;border:0;border-radius:0}
[hidden]{display:none!important}
</style>
</head>
<body>
<nav aria-label="Apps"></nav>
<main><p>Apps appear here when the agent uses a tool that has one.</p></main>
<script nonce="${nonce}">
(() => {
	const nav = document.querySelector("nav");
	const main = document.querySelector("main");
	const note = document.querySelector("p");
	const apps = new Map();
	const dark = matchMedia("(prefers-color-scheme: dark)");
	let shown;
	let sending = Promise.resolve();
	const send = (body) => {
		const text = JSON.stringify(body);
		sending = sending
			.then(() => fetch("messages", { method: "POST", headers: { "content-type": "application/json" }, body: text }))
			.catch(() => {});
	};
	const show = (id) => {
		shown = id;
		for (const [key, app] of apps) {
			app.frame.hidden = key !== id;
			app.tab.toggleAttribute("data-shown", key === id);
			app.pick.setAttribute("aria-pressed", String(key === id));
		}
		main.toggleAttribute("data-full", apps.get(id)?.mode === "fullscreen");
		note.hidden = apps.size > 0;
	};
	const add = (app) => {
		if (apps.has(app.app)) return;
		const tab = document.createElement("div");
		tab.className = "tab";
		const pick = document.createElement("button");
		pick.textContent = app.title;
		const from = document.createElement("small");
		from.textContent = app.server;
		pick.append(from);
		pick.onclick = () => show(app.app);
		const close = document.createElement("button");
		close.textContent = "×";
		close.setAttribute("aria-label", "Close " + app.title);
		close.onclick = () => send({ type: "close", app: app.app });
		tab.append(pick, close);
		nav.append(tab);
		const frame = document.createElement("iframe");
		frame.title = app.title + " from " + app.server;
		frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
		if (app.allow) frame.setAttribute("allow", app.allow);
		frame.toggleAttribute("data-border", app.border);
		frame.src = app.url;
		main.append(frame);
		apps.set(app.app, { tab, pick, frame, origin: new URL(app.url).origin, mode: "inline" });
		show(app.app);
	};
	const remove = (id) => {
		const app = apps.get(id);
		if (!app) return;
		app.tab.remove();
		app.frame.remove();
		apps.delete(id);
		if (shown === id) show([...apps.keys()].at(-1));
	};
	const view = () => {
		const { clientWidth: width, clientHeight: height } = main;
		send({ type: "view", dark: dark.matches, width: Math.max(0, width - 32), height: Math.max(0, height - 32) });
	};
	const stop = (text) => {
		events.close();
		for (const id of [...apps.keys()]) remove(id);
		note.textContent = text;
		note.hidden = false;
	};
	addEventListener("message", (event) => {
		for (const [id, app] of apps) {
			if (event.source !== app.frame.contentWindow || event.origin !== app.origin) continue;
			const message = event.data;
			if (message?.method === "ui/notifications/size-changed" && message.params?.height > 0)
				app.frame.style.height = app.mode === "fullscreen" ? "" : Math.ceil(message.params.height) + "px";
			send({ type: "message", app: id, message, active: navigator.userActivation?.isActive === true });
			return;
		}
	});
	const events = new EventSource("events");
	events.onopen = view;
	events.onmessage = ({ data }) => {
		const event = JSON.parse(data);
		const app = apps.get(event.app);
		if (event.type === "app") add(event);
		else if (event.type === "message") app?.frame.contentWindow.postMessage(event.message, app.origin);
		else if (event.type === "closed") remove(event.app);
		else if (event.type === "mode" && app) {
			app.mode = event.mode;
			app.frame.style.height = "";
			show(event.app);
		} else if (event.type === "replaced") stop("These apps are open in another tab.");
		else if (event.type === "ended") stop("The session ended. You can close this page.");
	};
	dark.addEventListener("change", view);
	let resized;
	addEventListener("resize", () => {
		clearTimeout(resized);
		resized = setTimeout(view, 150);
	});
})();
</script>
</body>
</html>`;
}
