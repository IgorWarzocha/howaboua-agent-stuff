import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { Following } from "../contract.ts";
import { messages } from "../messages.ts";
import { Reader, ReaderAction } from "../shared/roam-readers/readers.tsx";
import { Face } from "./face.tsx";

const useFollowing = (session: SessionId) =>
	useHeld(Following, { session }, ["guests"]);

export function useIsFollowed(session: SessionId) {
	const hold = useFollowing(session);
	return hold.kind === "ready" && hold.held.data.guests.length > 0;
}

/** Who reads along here, in the message box. */
export function FollowingGuests({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useFollowing(session);
	const action = useAction();
	if (hold.kind !== "ready") return null;
	const { data, plain } = hold.held;
	return data.guests.map(({ guest, name, face, called, failed }) => (
		<Reader
			face={<Face face={face} />}
			key={guest}
			says={t(failed ? "failed" : called ? "called" : "following", name)}
			state={failed ? "failed" : called ? "busy" : "reading"}
		>
			<ReaderAction
				disabled={action.pending}
				icon={<CloseIcon />}
				label={t("untag", name)}
				onChoose={() => void action.run((ctx) => plain.untag({ guest }, ctx))}
			/>
		</Reader>
	));
}
