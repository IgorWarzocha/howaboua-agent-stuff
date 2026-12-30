import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import { isMissingOrUnserved, resolveThingKind } from "./access.ts";
import { AudioKind, type AudioId } from "./audio-kind.ts";

/** Only the clip. Never expose continuation state, task IDs or voice metadata. */
export async function readKnownAudioThing(
	id: string,
	ctx: Parameters<typeof getThingWith>[3],
	knownKind?: string,
) {
	if ((knownKind ?? (await resolveThingKind(id, ctx))) !== AudioKind.name)
		return undefined;
	try {
		const ref = await getThingWith(AudioKind, id as AudioId, "read", ctx);
		const { format, data } = await ref.readAudio({}, ctx);
		return { format, data };
	} catch (error) {
		if (!isMissingOrUnserved(error)) throw error;
		return undefined;
	}
}
