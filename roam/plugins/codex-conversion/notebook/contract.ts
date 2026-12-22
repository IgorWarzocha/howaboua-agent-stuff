import {
	arr,
	bool,
	nullable,
	obj,
	oneOf,
	Session,
	SessionId,
	type Static,
	str,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { pccPlugin } from "../plugin.ts";

const Cell = obj({
	id: str(),
	source: str(),
	output: str(),
	status: oneOf(
		"running",
		"uncollected",
		"done",
		"error",
		"terminated",
		"interrupted",
		"edited",
	),
});
export type NotebookCell = Static<typeof Cell>;
const View = obj({
	name: nullable(str()),
	bindings: arr(
		obj({
			name: str(),
			kind: str(),
			type: str(),
			pinned: bool(),
		}),
	),
	cells: arr(Cell),
});
export type NotebookView = Static<typeof View>;

export const NotebookSession = pccPlugin.remote("notebook", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { view: whileFollowed(nullable(View)) },
	methods: {},
	ticks: { read: { gives: ["view"] } },
});
