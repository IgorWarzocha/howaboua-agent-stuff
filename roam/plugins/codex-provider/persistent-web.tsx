import { Button } from "@earendil-works/elanor-react";
import { type FacetSelf, BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	type SessionPartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import {
	PersistentReminderEntry,
	PersistentSession,
} from "./persistent-contract.ts";
import styles from "./panels.module.css";
import { messages } from "./messages.ts";
import { openaiResponsesPlugin } from "./plugin.ts";

const fields = ["status"] as const;
function PersistentButton({ session, conversation }: SessionPartProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(PersistentSession, { session, conversation }, fields);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	if (hold.kind !== "ready") return null;
	const status = hold.held.data.status;
	const send = hold.held.can.send;
	if (!send || !status || status === "hidden") return null;
	const selected = status !== "off";
	return (
		<>
			<Button
				density="compact"
				hierarchy={selected ? "secondary" : "tertiary"}
				aria-pressed={selected}
				disabled={busy}
				onClick={() => {
					setBusy(true);
					setFailed(false);
					void send
						.select({ enabled: !selected }, BACKGROUND_CONTEXT)
						.then(
							(ok) => setFailed(!ok),
							() => setFailed(true),
						)
						.finally(() => setBusy(false));
				}}
			>
				{t(status === "paused" ? "persistentPaused" : "persistent")}
			</Button>
			{failed && <span role="alert">{t("persistentFailed")}</span>}
		</>
	);
}
export function persistentControl(self: FacetSelf) {
	entryRenderer(
		self,
		PersistentReminderEntry,
		function PersistentNotice({ entry, committed }) {
			const { t } = useMessages(messages);
			const stamp = new Date(entry.data.time).toISOString();
			const notice = (
				<time
					className={styles["persistentNotice"]}
					dateTime={stamp}
					title={stamp.slice(0, 10)}
				>
					{t("persistentTime", stamp.slice(11, 16))}
				</time>
			);
			const content = committed?.model?.[0]?.content;
			if (
				typeof content !== "string" ||
				content === "Current UTC time: " + stamp.slice(0, 16) + "Z."
			)
				return notice;
			const body = content
				.replace(/<persistent_mode>|\n?<\/persistent_mode>/g, "")
				.trim()
				.replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z/g, "$1 $2 UTC");
			const deadline = /^Persistent working deadline: ([^\n.]+)/m.exec(
				body,
			)?.[1];
			let summary = t("persistent");
			if (body.startsWith("Persistent mode is off."))
				summary = t("persistentOff");
			else if (body.startsWith("Persistent mode is on."))
				summary = deadline
					? t("persistentStarted", deadline)
					: t("persistentOn");
			else if (deadline) summary = t("persistentDeadline", deadline);
			return (
				<details className={styles["persistentNotice"]}>
					<summary>{summary}</summary>
					<div>{body}</div>
				</details>
			);
		},
	);
	composerPart(self, {
		slot: "footer",
		part: openaiResponsesPlugin.id("persistent"),
		component: ({ where }) =>
			where.session && where.conversation ? (
				<PersistentButton
					session={where.session}
					conversation={where.conversation}
				/>
			) : null,
	});
}
