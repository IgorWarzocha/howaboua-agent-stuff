import {
	arr,
	bool,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { pccPlugin } from "../plugin.ts";
import { OUTPUT_PREVIEW } from "../shared/notebook-cells.ts";

const Kind = oneOf("profile", "candidate");
export const Journal = arr(
	obj({
		source: str(),
		output: str({ max: OUTPUT_PREVIEW }),
		state: oneOf("running", "done", "error", "terminated", "edited"),
		from: opt(int({ min: 1 })),
	}),
);
export type SavedCell = Static<typeof Journal>[number];

export function checkJournal(cells: SavedCell[], appending = false) {
	// Reserve room for the largest escaped output and final status before executing side effects.
	const reserve = appending ? 6 * OUTPUT_PREVIEW + 4 : 0;
	if (
		cells.length > 2048 ||
		Buffer.byteLength(JSON.stringify(cells)) + reserve > 4 * 1024 * 1024
	)
		throw new Error("Notebook journal is full; open a new notebook");
}
const Name = str({ max: 80 });
export const Operation = union([
	obj({ action: lit("list"), kind: oneOf("book", "candidate", "profile") }),
	obj({ action: lit("read"), kind: Kind, name: Name }),
	obj({ action: lit("write"), kind: Kind, name: Name, snapshot: str() }),
	obj({ action: lit("open"), name: Name, revision: opt(str()) }),
	obj({ action: lit("history"), name: Name }),
	obj({
		action: lit("draft"),
		name: Name,
		id: str(),
		base: str(),
		cells: Journal,
	}),
	obj({
		action: oneOf("publish", "fork"),
		name: Name,
		base: str(),
		cells: Journal,
		omitted: arr(str()),
		snapshot: str(),
		draft: opt(str()),
	}),
]);
export type Operation = Static<typeof Operation>;
export const Reply = obj({
	names: opt(arr(str())),
	snapshot: opt(str()),
	cells: opt(Journal),
	omitted: opt(arr(str())),
	warning: opt(str()),
	head: opt(str()),
	versions: opt(arr(str())),
	candidates: opt(arr(str())),
	drafts: opt(arr(str())),
	revision: opt(str()),
	checkpoint: opt(str()),
	conflict: opt(bool()),
});
export type Reply = Static<typeof Reply>;
export const NotebookShelf = pccPlugin.remote("notebook-shelf", {
	version: 1,
	params: { session: SessionId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		request: method(
			obj({
				workspace: WorkspaceId,
				project: str({ max: 64 }),
				operation: Operation,
			}),
			Reply,
		),
	},
});
