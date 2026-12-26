import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	useAction,
	useHeld,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { Following } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { VoiceRing } from "../voice.ts";
import { Face } from "./face.tsx";
import { PhoneIcon } from "./phone.tsx";

/** Who reads along here, under the message box. */
export function FollowingBots({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Following, { session }, ["bots"]);
	const action = useAction();
	const ring = useRegistry(VoiceRing);
	if (hold.kind !== "ready") return null;
	const { data, plain } = hold.held;
	return data.bots.map(({ session: bot, name, face, working, failed }) => (
		<span className={styles["following"]} key={bot}>
			<Face
				face={face}
				mood={working ? "running" : failed ? "failed" : undefined}
			/>
			{t(working ? "working" : failed ? "failed" : "following", name)}
			{ring ? (
				<IconButton
					aria-label={t("callBot", name)}
					hierarchy="tertiary"
					onClick={() => ring(bot)}
					title={t("callBot", name)}
				>
					<PhoneIcon />
				</IconButton>
			) : null}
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
