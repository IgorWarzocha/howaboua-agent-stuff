// An app in its sealed frame. The frame's page is on an origin of its own, so its messages are told apart by the
// window they come from.
import { useEffect, useRef } from "react";
import {
	type AppHost,
	type AppOutcome,
	AppSession,
} from "../shared/app-session.ts";
import { isObject, type JsonObject } from "../shared/protocol.ts";
import styles from "./mcp.module.css";
import { hostTheme, onThemeChange } from "./theme.ts";

const SANDBOX = "ui/notifications/sandbox-";

export interface OpenedApp {
	readonly url: string;
	readonly html: string;
	readonly allow: string;
	readonly border: boolean;
}

export function AppFrame({
	app,
	args,
	host,
	outcome,
	title,
	tool,
}: {
	readonly app: OpenedApp;
	readonly args: JsonObject;
	/** Kept for the frame's life: read when the app asks. */
	readonly host: Omit<AppHost, "onSize">;
	readonly outcome: AppOutcome;
	readonly title: string;
	readonly tool: string;
}) {
	const frame = useRef<HTMLIFrameElement>(null);
	const latest = useRef({ args, host, outcome, tool });
	useEffect(() => {
		latest.current = { args, host, outcome, tool };
	});
	useEffect(() => {
		const element = frame.current;
		if (!element) return;
		const post = (message: JsonObject) =>
			element.contentWindow?.postMessage(message, "*");
		const now = latest.current;
		const width = () => ({
			containerDimensions: {
				width: element.clientWidth,
				maxHeight: Math.round(window.innerHeight * 0.8),
			},
		});
		const session = new AppSession({
			host: {
				callTool: (name, given) => latest.current.host.callTool(name, given),
				readResource: (uri) => latest.current.host.readResource(uri),
				sendMessage: (text) => latest.current.host.sendMessage(text),
				updateContext: (update) => latest.current.host.updateContext(update),
				openLink: (url) => latest.current.host.openLink(url),
				onSize: ({ height }) => {
					if (height) element.style.height = `${Math.ceil(height)}px`;
				},
			},
			hostInfo: { name: "pi-roam", version: "1" },
			context: {
				...hostTheme(),
				...width(),
				toolInfo: { tool: { name: now.tool, inputSchema: { type: "object" } } },
				displayMode: "inline",
				availableDisplayModes: ["inline"],
				platform: "web",
				locale: navigator.language,
				timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			},
			args: now.args,
			post,
		});
		session.settle(now.outcome);
		const receive = ({ data, source }: MessageEvent<unknown>) => {
			if (source !== element.contentWindow || !isObject(data)) return;
			if (data["method"] !== SANDBOX + "proxy-ready") {
				session.receive(data);
				return;
			}
			session.reloading();
			post({
				jsonrpc: "2.0",
				method: SANDBOX + "resource-ready",
				params: { html: app.html },
			});
		};
		window.addEventListener("message", receive);
		const stopTheme = onThemeChange(() =>
			session.updateHostContext(hostTheme()),
		);
		const resized = new ResizeObserver(() =>
			session.updateHostContext(width()),
		);
		resized.observe(element);
		// Set last: the frame's first message must find someone listening.
		element.src = app.url;
		return () => {
			// React has the frame gone at once. An app only gets this notice, not time to answer it.
			void session.close("Closed");
			window.removeEventListener("message", receive);
			stopTheme();
			resized.disconnect();
		};
	}, [app]);
	return (
		<iframe
			allow={app.allow}
			className={styles["frame"]}
			data-border={app.border ? "" : undefined}
			ref={frame}
			referrerPolicy="no-referrer"
			sandbox="allow-scripts allow-forms"
			title={title}
		/>
	);
}
