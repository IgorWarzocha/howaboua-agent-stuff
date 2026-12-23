import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CloseSmallIcon,
	createPortal,
	OpenInNewIcon,
	StopCircleIcon,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { callActions, useCall, useMove } from "./call.tsx";
import styles from "./call-window.module.css";
import { messages } from "./commands.ts";
import { AudioIcon } from "./icons.tsx";

// Chromium's always-on-top window. It needs HTTPS or localhost.
type PictureInPicture = {
	requestWindow(size: { width: number; height: number }): Promise<Window>;
};
const pictureInPicture = (
	window as Window & { documentPictureInPicture?: PictureInPicture }
).documentPictureInPicture;

const info = ["info"] as const;

/** Follows the caller around Roam, and out of it. The sidebar keeps its controls too. */
export function CallWindow() {
	const call = useCall();
	const [popped, setPopped] = useState<Window>();
	const [closed, setClosed] = useState(false);
	const calling = typeof call === "object";
	useEffect(() => {
		if (calling) return;
		setClosed(false);
		popped?.close();
	}, [calling, popped]);
	useEffect(() => () => popped?.close(), [popped]);
	if (!calling) return null;

	async function popOut() {
		if (!pictureInPicture) return;
		const next = await pictureInPicture
			.requestWindow({ width: 320, height: 132 })
			.catch(() => undefined);
		if (!next) return;
		for (const node of document.head.querySelectorAll(
			"style, link[rel=stylesheet]",
		))
			next.document.head.append(node.cloneNode(true));
		for (const sheet of document.adoptedStyleSheets) {
			const style = next.document.createElement("style");
			style.textContent = [...sheet.cssRules]
				.map((rule) => rule.cssText)
				.join("\n");
			next.document.head.append(style);
		}
		// Roam's colours hang on the root element.
		for (const { name, value } of document.documentElement.attributes)
			next.document.documentElement.setAttribute(name, value);
		next.document.title = document.title;
		next.addEventListener("pagehide", () => setPopped(undefined));
		setPopped(next);
	}
	if (popped)
		return createPortal(
			<div className={styles["popped"]}>
				<Contents session={call.session} />
			</div>,
			popped.document.body,
		);
	if (closed) return null;
	return (
		<Floating>
			<Contents session={call.session}>
				{pictureInPicture && <PopOut onClick={() => void popOut()} />}
				<Hide onClick={() => setClosed(true)} />
			</Contents>
		</Floating>
	);
}

/** Dragged anywhere but its buttons, and kept inside the page. */
function Floating({ children }: { children: ReactNode }) {
	const box = useRef<HTMLDivElement>(null);
	const [at, setAt] = useState<{ x: number; y: number }>();
	const grip = useRef<{ x: number; y: number }>(undefined);
	function down(event: ReactPointerEvent<HTMLDivElement>) {
		if (!(event.target instanceof Element) || event.target.closest("button, a"))
			return;
		const rect = event.currentTarget.getBoundingClientRect();
		grip.current = { x: event.clientX - rect.x, y: event.clientY - rect.y };
		event.currentTarget.setPointerCapture(event.pointerId);
	}
	function move(event: ReactPointerEvent<HTMLDivElement>) {
		if (!grip.current) return;
		const { offsetWidth, offsetHeight } = event.currentTarget;
		const inside = (value: number, room: number) =>
			Math.max(8, Math.min(value, room - 8));
		setAt({
			x: inside(
				event.clientX - grip.current.x,
				window.innerWidth - offsetWidth,
			),
			y: inside(
				event.clientY - grip.current.y,
				window.innerHeight - offsetHeight,
			),
		});
	}
	const release = () => {
		grip.current = undefined;
	};
	return (
		<div
			ref={box}
			className={styles["floating"]}
			style={at && { left: at.x, top: at.y, right: "auto", bottom: "auto" }}
			onPointerDown={down}
			onPointerMove={move}
			onPointerUp={release}
			onPointerCancel={release}
		>
			{children}
		</div>
	);
}

function PopOut({ onClick }: { onClick: () => void }) {
	const { t } = useMessages(messages);
	return (
		<IconButton
			aria-label={t("popOut")}
			title={t("popOut")}
			density="compact"
			hierarchy="tertiary"
			onClick={onClick}
		>
			<OpenInNewIcon />
		</IconButton>
	);
}

function Hide({ onClick }: { onClick: () => void }) {
	const { t } = useMessages(messages);
	return (
		<IconButton
			aria-label={t("hideWindow")}
			title={t("hideWindow")}
			density="compact"
			hierarchy="tertiary"
			onClick={onClick}
		>
			<CloseSmallIcon />
		</IconButton>
	);
}

function Contents({
	session,
	children,
}: {
	session: SessionId;
	children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const call = useCall();
	const moving = !!useMove();
	const hold = useWorkspace(session, info);
	if (typeof call !== "object") return null;
	const { ready, muted, silenced, paused, notice, tasks, handle } = call;
	const status = moving
		? t("moving")
		: notice ||
			(tasks
				? t("working", tasks)
				: t(!ready ? "connecting" : muted ? "muted" : "live"));
	return (
		<>
			<div className={styles["top"]}>
				<span
					className={styles["dot"]}
					data-state={!ready ? "connecting" : muted ? "muted" : "call"}
				/>
				<button
					type="button"
					className={styles["name"]}
					title={t("openChat")}
					onClick={() => links.open({ kind: "workspace", workspace: session })}
				>
					{hold.kind === "ready" ? hold.held.data.info.name : ""}
				</button>
				{children}
			</div>
			<output className={styles["status"]}>{status}</output>
			<div className={styles["actions"]}>
				{paused && (
					<IconButton
						aria-label={t("resume")}
						title={t("resume")}
						hierarchy="tertiary"
						semantic="information"
						onClick={() => handle.resume()}
					>
						<AudioIcon kind="resume" />
					</IconButton>
				)}
				<IconButton
					aria-label={t(muted ? "unmuteMic" : "muteMic")}
					title={t(muted ? "unmuteMic" : "muteMic")}
					aria-pressed={muted}
					hierarchy="tertiary"
					disabled={!ready}
					onClick={callActions.mute}
				>
					<AudioIcon kind="mic" off={muted} />
				</IconButton>
				<IconButton
					aria-label={t(silenced ? "sound" : "silence")}
					title={t(silenced ? "sound" : "silence")}
					aria-pressed={silenced}
					hierarchy="tertiary"
					disabled={!ready}
					onClick={callActions.silence}
				>
					<AudioIcon kind="speaker" off={silenced} />
				</IconButton>
				<IconButton
					aria-label={t("stop")}
					title={t("stop")}
					hierarchy="tertiary"
					semantic="negative"
					onClick={callActions.stop}
				>
					<StopCircleIcon />
				</IconButton>
			</div>
		</>
	);
}
