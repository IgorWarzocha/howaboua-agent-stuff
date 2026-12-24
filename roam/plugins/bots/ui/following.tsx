import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { Following } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { Face } from "./face.tsx";

/** Who reads along here, under the message box. */
export function FollowingBots({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Following, { session }, ["bots"]);
	const action = useAction();
	if (hold.kind !== "ready") return null;
	const { data, plain } = hold.held;
	return data.bots.map(({ session: bot, name, face, working, failed }) => (
		<span className={styles["following"]} key={bot}>
			<Face face={face} />
			{t(working ? "working" : failed ? "failed" : "following", name)}
			<IconButton
				aria-label={t("untag", name)}
				disabled={action.pending}
				hierarchy="tertiary"
				onClick={() => void action.run((ctx) => plain.untag({ bot }, ctx))}
			>
				<CloseIcon />
			</IconButton>
		</span>
	));
}
