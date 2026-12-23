import { IconButton, type IconButtonProps } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	createPortal,
	ErrorLine,
	OpenInNewIcon,
	UndoIcon,
	useCommandKeys,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { type Call, callActions, useCall, useMove } from "./call.tsx";
import styles from "./call-window.module.css";
import { commands, messages } from "./commands.ts";
import { Floating } from "./floating.tsx";
import { AudioIcon } from "./icons.tsx";
import { canPopOut, openPopOut, type PopOut } from "./pop-out.ts";

const info = ["info"] as const;

/** The only call controls. They follow the caller around Roam, and out of it. */
export function CallWindow() {
	const { t } = useMessages(messages);
	const call = useCall();
	const [popped, setPopped] = useState<PopOut>();
	const calling = typeof call === "object";
	useEffect(() => {
		if (!calling) popped?.close();
	}, [calling, popped]);
	useEffect(() => () => popped?.close(), [popped]);
	if (!call) return null;
	if (typeof call === "string")
		return (
			<Floating>
				<span className={styles["failure"]}>
					<ErrorLine text={call} />
				</span>
				<CallButton label={t("dismiss")} onClick={callActions.stop}>
					<CloseIcon />
				</CallButton>
			</Floating>
		);
	// Closing that window ends the call.
	const popOut = async () =>
		setPopped(
			await openPopOut(() => {
				setPopped(undefined);
				callActions.stop();
			}),
		);
	return popped ? (
		createPortal(
			<div className={styles["popped"]}>
				<Controls call={call}>
					<CallButton label={t("popIn")} onClick={() => setPopped(undefined)}>
						<UndoIcon />
					</CallButton>
				</Controls>
			</div>,
			popped.body,
		)
	) : (
		<Floating>
			<Controls call={call}>
				{canPopOut && (
					<CallButton label={t("popOut")} onClick={() => void popOut()}>
						<OpenInNewIcon />
					</CallButton>
				)}
			</Controls>
		</Floating>
	);
}

/** Plain titles, because Roam's tooltips would open in the page behind a popped-out window. */
function CallButton({
	label,
	shortcut,
	...props
}: IconButtonProps & { label: string; shortcut?: string | null | undefined }) {
	return (
		<IconButton
			density="compact"
			hierarchy="tertiary"
			aria-label={label}
			title={shortcut ? label + " · " + shortcut : label}
			{...props}
		/>
	);
}

function Controls({ call, children }: { call: Call; children: ReactNode }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const moving = !!useMove();
	const endKey = useCommandKeys(commands.voice);
	const muteKey = useCommandKeys(commands.mute);
	const { session, ready, muted, silenced, paused, notice, tasks, handle } =
		call;
	const hold = useWorkspace(session, info);
	const status = moving
		? t("moving")
		: notice ||
			(tasks
				? t("working", tasks)
				: t(!ready ? "connecting" : muted ? "muted" : "live"));
	return (
		<>
			<span
				className={styles["dot"]}
				data-state={!ready ? "connecting" : muted ? "muted" : "call"}
			/>
			<div className={styles["about"]}>
				<button
					type="button"
					className={styles["name"]}
					title={t("openChat")}
					onClick={() => links.open({ kind: "workspace", workspace: session })}
				>
					{hold.kind === "ready" ? hold.held.data.info.name : ""}
				</button>
				<output className={styles["status"]} title={status}>
					{status}
				</output>
			</div>
			{paused && (
				<CallButton
					label={t("resume")}
					semantic="information"
					onClick={() => handle.resume()}
				>
					<AudioIcon kind="resume" />
				</CallButton>
			)}
			<CallButton
				label={t(muted ? "unmuteMic" : "muteMic")}
				shortcut={muteKey}
				aria-pressed={muted}
				disabled={!ready}
				onClick={callActions.mute}
			>
				<AudioIcon kind="mic" off={muted} />
			</CallButton>
			<CallButton
				label={t(silenced ? "sound" : "silence")}
				aria-pressed={silenced}
				disabled={!ready}
				onClick={callActions.silence}
			>
				<AudioIcon kind="speaker" off={silenced} />
			</CallButton>
			{children}
			<CallButton
				label={t("stop")}
				shortcut={endKey}
				semantic="negative"
				onClick={callActions.stop}
			>
				<CloseIcon />
			</CallButton>
		</>
	);
}
