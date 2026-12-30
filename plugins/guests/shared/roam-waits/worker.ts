import { contribute, plugin, untilAborted } from "@earendil-works/pi-roam/v1";
import type {
	ConversationId,
	EntryId,
	SubmissionId,
} from "@earendil-works/pi-roam/v1/worker";

type Plugin = ReturnType<typeof plugin>;
type Waits = {
	active(id: ConversationId, first: EntryId): boolean;
	takeInterruption(input: SubmissionId): boolean;
};

export const waitRegistry = (owner: Plugin) =>
	owner.registry<never, Waits>("persistent-waits", { version: 1 });

// Follow each optional provider separately so a missing plugin never blocks the other.
export function persistentWaits(
	host: Parameters<typeof contribute>[0],
	consumer: Plugin,
) {
	const owners = [plugin("howaboua.pcc"), plugin("howaboua.openai-responses")];
	const readers = new Set<() => Waits | undefined>();
	for (const owner of owners) {
		contribute(
			host,
			consumer.id("waits-" + owner.name.replaceAll(".", "-")),
			(part) => {
				const registry = part.registry(waitRegistry(owner));
				part.onLive(async (ctx) => {
					const read = () => registry.value;
					readers.add(read);
					try {
						await untilAborted(ctx);
					} finally {
						readers.delete(read);
					}
				});
			},
		);
	}
	return (id: ConversationId, first: EntryId) => {
		for (const read of readers) {
			const waits = read();
			if (waits?.active(id, first)) return waits;
		}
		return undefined;
	};
}

export const JobTurn = plugin("howaboua.bots").entry<{
	title: string;
	why: string;
	home?: boolean;
}>("job");
export const routinePlugin = plugin("howaboua.routines").name;
