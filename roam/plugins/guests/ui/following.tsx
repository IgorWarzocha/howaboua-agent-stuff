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
import { Face } from "./face.tsx";
import styles from "./guests.module.css";

/** Who reads along here, under the message box. */
export function FollowingGuests({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Following, { session }, ["guests"]);
	const action = useAction();
	if (hold.kind !== "ready") return null;
	const { data, plain } = hold.held;
	return data.guests.map(({ guest, name, face, called, failed }) => (
		<span className={styles["following"]} key={guest}>
			<Face face={face} />
			{t(failed ? "failed" : called ? "called" : "following", name)}
			<IconButton
				aria-label={t("untag", name)}
				disabled={action.pending}
				hierarchy="tertiary"
				onClick={() => void action.run((ctx) => plain.untag({ guest }, ctx))}
				title={t("untag", name)}
			>
				<CloseIcon />
			</IconButton>
		</span>
	));
}
