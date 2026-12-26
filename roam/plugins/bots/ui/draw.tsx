import {
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AutoAwesomeIcon,
	ErrorLine,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { JobsPage } from "../contract.ts";
import { messages } from "../messages.ts";
import { DRAW_JOB } from "../tool-copy.ts";

/** The bot draws its own picture, as a job in its chat. */
export function DrawPicture({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(JobsPage, {}, ["jobs", "bots"]);
	const action = useAction();
	const bot: SessionId | undefined = sessionOf(workspace);
	if (hold.kind !== "ready" || !bot) return null;
	const { data, plain } = hold.held;
	if (!data.bots.some(({ session }) => session === bot)) return null;
	const drawing = data.jobs.some(
		(job) =>
			job.bot === bot &&
			job.title === DRAW_JOB &&
			job.state !== "done" &&
			job.state !== "failed",
	);
	return (
		<>
			<ActionRow
				disabled={drawing || action.pending}
				Icon={AutoAwesomeIcon}
				label={t(drawing ? "pictureDrawing" : "pictureDraw")}
				onChoose={() => void action.run((ctx) => plain.draw({ bot }, ctx))}
			/>
			{action.error ? <ErrorLine text={action.error} /> : null}
		</>
	);
}
