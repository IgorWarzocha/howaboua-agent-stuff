// A tool call's app, in place in the conversation. It opens once it comes into view.
import { IconButton } from "@earendil-works/elanor-react";
import {
	BACKGROUND_CONTEXT,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	RefreshIcon,
	useHeld,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useRef, useState } from "react";
import { McpServerKind } from "../contract.ts";
import type { AppData } from "../entries.ts";
import { messages } from "../messages.ts";
import { McpFileView } from "../session-files.ts";
import type { AppOutcome } from "../shared/app-session.ts";
import { errorMessage } from "../shared/protocol.ts";
import styles from "./mcp.module.css";
import { AppFrame, type OpenedApp } from "./app-frame.tsx";

const NO_FIELDS = [] as const;

export function AppEntry({
	conversation,
	entry,
	session,
}: EntryRendererProps<AppData>) {
	const { t } = useMessages(messages);
	const { args, from, result, server, title, tool, uri } = entry.data;
	const place = useRef<HTMLDivElement>(null);
	const [seen, setSeen] = useState(false);
	const [opening, setOpening] = useState(0);
	const [app, setApp] = useState<OpenedApp>();
	const [error, setError] = useState<string>();
	const made = useThing(
		McpServerKind,
		session,
		"thing" in from ? from.thing : undefined,
		NO_FIELDS,
	);
	const filed = useHeld(
		McpFileView,
		"link" in from ? from : undefined,
		NO_FIELDS,
	);
	const talk = useHeld(AgentConversation, { session, conversation }, NO_FIELDS);
	const apps =
		"thing" in from
			? made.kind === "ready"
				? made.held.can.apps
				: undefined
			: filed.kind === "ready"
				? filed.held.plain
				: undefined;
	const send = talk.kind === "ready" ? talk.held.can.send : undefined;

	useEffect(() => {
		const element = place.current;
		if (!element || seen) return;
		const observer = new IntersectionObserver(([entry]) => {
			if (entry?.isIntersecting) setSeen(true);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [seen]);

	useEffect(() => {
		if (!seen || !apps) return;
		const stop = new AbortController();
		apps
			.openApp({ uri }, withAbortSignal(stop.signal, BACKGROUND_CONTEXT))
			.then(
				(opened) => {
					if (stop.signal.aborted) return;
					setError(undefined);
					setApp(opened);
				},
				(failure: unknown) => {
					if (!stop.signal.aborted) setError(errorMessage(failure));
				},
			);
		return () => stop.abort();
	}, [seen, apps, uri, opening]);

	const outcome = useMemo(
		(): AppOutcome => ({ kind: "result", result: result ?? { content: [] } }),
		[result],
	);
	const host = {
		callTool: async (name: string, given: Record<string, unknown>) => {
			if (!apps) throw new Error("The server is out of reach");
			return (await apps.callFromApp(
				{ tool: name, arguments: given },
				BACKGROUND_CONTEXT,
			)) as object;
		},
		readResource: async (at: string) => {
			if (!apps) throw new Error("The server is out of reach");
			return (await apps.readResource(
				{ uri: at },
				BACKGROUND_CONTEXT,
			)) as object;
		},
		sendMessage: async (text: string) => {
			clicked();
			if (!send) throw new Error("You can't write here");
			await send.submit(
				{
					parts: [text],
					whenBusy: "followUp",
					requestId: `mcp-app:${crypto.randomUUID()}`,
				},
				BACKGROUND_CONTEXT,
			);
		},
		updateContext: async (update: {
			readonly text: string;
			readonly structuredContent?: Record<string, unknown>;
		}) => {
			if (!apps) throw new Error("The server is out of reach");
			await apps.noteFromApp(
				{ owner: { session, conversation }, tool, ...update },
				BACKGROUND_CONTEXT,
			);
		},
		openLink: async (url: string) => {
			clicked();
			window.open(url, "_blank", "noopener,noreferrer");
		},
	};
	return (
		<div className={styles["app"]} data-mcp-app={uri} ref={place}>
			<div className={styles["heading"]}>
				<span>
					{title} · {t("appFrom", server)}
				</span>
				<IconButton
					aria-label={t("appReload")}
					disabled={!apps}
					onClick={() => setOpening((count) => count + 1)}
				>
					<RefreshIcon />
				</IconButton>
			</div>
			{error === undefined ? null : (
				<ErrorLine text={`${t("appFailed")} ${error}`} />
			)}
			{app ? (
				<AppFrame
					app={app}
					args={args}
					host={host}
					key={app.url}
					outcome={outcome}
					title={title}
					tool={tool}
				/>
			) : null}
		</div>
	);
}

/** An app speaks for the person only right after they clicked in it. */
function clicked(): void {
	if (!navigator.userActivation.isActive)
		throw new Error("This needs a click in the app");
}
