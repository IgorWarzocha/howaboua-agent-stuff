import type { SubmissionId } from "@earendil-works/pi-roam/v1/worker";

/** Whether a run was started by exactly this private input and nobody has joined it. */
export const discordlessRun = (
	inputs: readonly SubmissionId[] | undefined,
	input: SubmissionId,
) => inputs?.length === 1 && inputs[0] === input;
