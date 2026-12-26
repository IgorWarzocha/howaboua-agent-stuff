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
import { Reader, ReaderAction } from "../shared/roam-readers/readers.tsx";
import { VoiceRing } from "../voice.ts";
import { Face } from "./face.tsx";
import { PhoneIcon } from "./phone.tsx";

const useFollowing = (session: SessionId) =>
	useHeld(Following, { session }, ["bots"]);

export function useIsFollowed(session: SessionId) {
	const hold = useFollowing(session);
	return hold.kind === "ready" && hold.held.data.bots.length > 0;
}

/** Who reads along here, in the message box. */
export function FollowingBots({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useFollowing(session);
	const action = useAction();
	const ring = useRegistry(VoiceRing);
	if (hold.kind !== "ready") return null;
	const { data, plain } = hold.held;
	return data.bots.map(({ session: bot, name, face, working, failed }) => (
		<Reader
			face={
				<Face
					face={face}
					mood={working ? "running" : failed ? "failed" : undefined}
				/>
			}
			key={bot}
			says={t(working ? "working" : failed ? "failed" : "following", name)}
			state={working ? "busy" : failed ? "failed" : "reading"}
		>
			{ring ? (
				<ReaderAction
					icon={<PhoneIcon />}
					label={t("callBot", name)}
					onChoose={() => ring(bot)}
				/>
			) : null}
			<ReaderAction
				disabled={action.pending}
				icon={<CloseIcon />}
				label={t("untag", name)}
				onChoose={() => void action.run((ctx) => plain.untag({ bot }, ctx))}
			/>
		</Reader>
	));
}
