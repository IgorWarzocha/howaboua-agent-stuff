import {
	admin,
	arr,
	bool,
	editor,
	evolve,
	EpochMs,
	type IdOf,
	int,
	map,
	method,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { vaultPlugin } from "./plugin.ts";

export const VAULT_SWITCHES = ["read", "write"] as const;
export const VaultSwitch = oneOf(...VAULT_SWITCHES);
export type VaultSwitch = Static<typeof VaultSwitch>;

export const DefaultWriteScope = oneOf("place", "global");
export type DefaultWriteScope = Static<typeof DefaultWriteScope>;

export const MAX_NOTE_BYTES = 512 * 1024;
export const MAX_NOTE_ID_LENGTH = 768;

export const DEFAULT_VAULT_SETTINGS = {
	disabled: [] as VaultSwitch[],
	defaultScope: "place" as DefaultWriteScope,
	dailyFolder: "daily",
};

export const VaultKind = vaultPlugin.thing("tools", {
	implements: AgentTools,
	version: 1,
	override: true,
	make: { atLeast: { people: editor, agents: admin } },
	state: {
		disabled: arr(VaultSwitch),
		defaultScope: DefaultWriteScope,
		dailyFolder: str({ min: 1, max: 120 }),
	},
	methods: {
		switchTool: method(
			obj({ tool: VaultSwitch, on: bool() }),
			arr(VaultSwitch),
		),
		updateSettings: method(
			obj({
				defaultScope: opt(DefaultWriteScope),
				dailyFolder: opt(str({ min: 1, max: 120 })),
			}),
			obj({
				defaultScope: DefaultWriteScope,
				dailyFolder: str({ min: 1, max: 120 }),
			}),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["disabled", "defaultScope", "dailyFolder"],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["read"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			gives: ["read", "switchTool", "updateSettings"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({
		disabled: arr(VaultSwitch),
		defaultScope: DefaultWriteScope,
		dailyFolder: str({ min: 1, max: 120 }),
	}),
	seed: {
		name: "Vault",
		input: DEFAULT_VAULT_SETTINGS,
	},
});

export type VaultId = IdOf<typeof VaultKind>;
export const VaultId = str<VaultId>();

export const SpaceInfo = obj({
	id: str(),
	name: str(),
	kind: oneOf("global", "project", "session", "other"),
	noteCount: int({ min: 0 }),
	parentId: opt(str()),
});
export type SpaceInfo = Static<typeof SpaceInfo>;

export const NoteSummary = obj({
	id: str(),
	space: str(),
	spaceName: str(),
	path: str(),
	title: str(),
	description: str(),
	noteType: str(),
	tags: arr(str()),
	aliases: arr(str()),
	pinned: bool(),
	outLinkCount: int({ min: 0 }),
	backlinkCount: int({ min: 0 }),
	updatedAt: EpochMs,
	createdAt: EpochMs,
	updatedBy: str(),
});
export type NoteSummary = Static<typeof NoteSummary>;

export const OutgoingLink = obj({
	targetRaw: str(),
	targetId: nullable(str()),
	targetTitle: str(),
	targetPath: nullable(str()),
	targetSpace: nullable(str()),
	label: str(),
	resolved: bool(),
});
export type OutgoingLink = Static<typeof OutgoingLink>;

export const Backlink = obj({
	sourceId: str(),
	sourceSpace: str(),
	sourceSpaceName: str(),
	sourcePath: str(),
	sourceTitle: str(),
	sourceType: str(),
	context: str(),
});
export type Backlink = Static<typeof Backlink>;

export const NoteDetail = obj({
	id: str(),
	space: str(),
	spaceName: str(),
	path: str(),
	title: str(),
	description: str(),
	noteType: str(),
	tags: arr(str()),
	aliases: arr(str()),
	properties: map(str()),
	content: str(),
	pinned: bool(),
	createdBy: str(),
	updatedBy: str(),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	outgoing: arr(OutgoingLink),
	backlinks: arr(Backlink),
	workspaceId: opt(str()),
	thingId: opt(str()),
});
export type NoteDetail = Static<typeof NoteDetail>;

export const SearchHit = obj({
	note: NoteSummary,
	excerpt: str(),
	score: num(),
});
export type SearchHit = Static<typeof SearchHit>;

export const GraphNode = obj({
	id: str(),
	label: str(),
	path: str(),
	space: str(),
	spaceName: str(),
	noteType: str(),
	tags: arr(str()),
	degree: int({ min: 0 }),
	pinned: bool(),
	ghost: bool(),
	inFocus: bool(),
});
export type GraphNode = Static<typeof GraphNode>;

export const GraphEdge = obj({
	source: str(),
	target: str(),
	crossSpace: bool(),
});
export type GraphEdge = Static<typeof GraphEdge>;

export const GraphData = obj({
	nodes: arr(GraphNode),
	edges: arr(GraphEdge),
	stats: obj({
		notes: int({ min: 0 }),
		ghosts: int({ min: 0 }),
		links: int({ min: 0 }),
		spaces: int({ min: 0 }),
	}),
});
export type GraphData = Static<typeof GraphData>;

export const DiagnosticItem = obj({
	noteId: str(),
	notePath: str(),
	noteTitle: str(),
	line: int({ min: 0 }),
	kind: oneOf("unresolved_note", "unresolved_heading", "unresolved_block"),
	targetRaw: str(),
	targetNoteId: str(),
	message: str(),
	usageCount: int({ min: 0 }),
});
export type DiagnosticItem = Static<typeof DiagnosticItem>;

export const UnlinkedMention = obj({
	sourceId: str(),
	sourceSpace: str(),
	sourceSpaceName: str(),
	sourcePath: str(),
	sourceTitle: str(),
	line: int({ min: 0 }),
	matchedText: str(),
	context: str(),
});
export type UnlinkedMention = Static<typeof UnlinkedMention>;

export const CompletionItem = obj({
	kind: oneOf("note", "heading", "block", "tag", "daily"),
	label: str(),
	insertText: str(),
	detail: str(),
	noteId: str(),
	spaceName: str(),
	score: int({ min: 0 }),
});
export type CompletionItem = Static<typeof CompletionItem>;

export const EmbedResult = obj({
	found: bool(),
	noteId: nullable(str()),
	title: str(),
	path: nullable(str()),
	spaceName: nullable(str()),
	markdown: str(),
});
export type EmbedResult = Static<typeof EmbedResult>;

const overviewFields = {
	notes: arr(NoteSummary),
	spaces: arr(SpaceInfo),
	tags: arr(obj({ tag: str(), count: int({ min: 0 }) })),
	types: arr(obj({ noteType: str(), count: int({ min: 0 }) })),
};
export const OverviewResult = obj(overviewFields);
export type OverviewResult = Static<typeof OverviewResult>;
export const LibraryOverview = obj({
	...overviewFields,
	topics: opt(map(str())),
});
export type LibraryOverview = Static<typeof LibraryOverview>;

export const SaveNoteInput = obj({
	id: opt(str({ max: MAX_NOTE_ID_LENGTH })),
	space: opt(str({ max: 128 })),
	path: str({ min: 1, max: 512 }),
	content: str({ max: MAX_NOTE_BYTES }),
	pinned: opt(bool()),
	createOnly: opt(bool()),
});
export type SaveNoteInput = Static<typeof SaveNoteInput>;

/** Person-facing Vault API (used by sidebar App, Workspace tab, and Session side pane). */
const LibraryV1 = vaultPlugin.remote("library", {
	version: 1,
	params: { contentKinds: str({ max: 8192 }) },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId, name: str() }),
	state: {
		revision: int(),
	},
	methods: {
		overview: method(
			obj({
				space: opt(str({ max: 128 })),
				includeConnected: opt(bool()),
				refresh: opt(bool()),
			}),
			OverviewResult,
		),
		getNote: method(
			obj({ id: str({ min: 1, max: MAX_NOTE_ID_LENGTH }) }),
			NoteDetail,
		),
		getNoteByPath: method(
			obj({
				space: opt(str({ max: 128 })),
				path: str({ min: 1, max: 512 }),
			}),
			nullable(NoteDetail),
		),
		saveNote: method(SaveNoteInput, NoteDetail),
		togglePin: method(
			obj({ id: str({ min: 1, max: MAX_NOTE_ID_LENGTH }), pinned: bool() }),
			NoteSummary,
		),
		openDaily: method(
			obj({
				date: opt(str({ max: 32 })),
				space: opt(str({ max: 128 })),
				folder: opt(str({ max: 120 })),
			}),
			NoteDetail,
		),
		search: method(
			obj({
				query: str({ max: 300 }),
				space: opt(str({ max: 128 })),
				includeConnected: opt(bool()),
				tag: opt(str({ max: 120 })),
				noteType: opt(str({ max: 120 })),
				limit: opt(int({ min: 1, max: 100 })),
			}),
			obj({ hits: arr(SearchHit) }),
		),
		graph: method(
			obj({
				space: opt(str({ max: 128 })),
				includeConnected: opt(bool()),
				centerNoteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				depth: opt(int({ min: 1, max: 3 })),
				includeGhosts: opt(bool()),
				includeOrphans: opt(bool()),
				tag: opt(str({ max: 120 })),
				noteType: opt(str({ max: 120 })),
			}),
			GraphData,
		),
		resolveTarget: method(
			obj({
				fromNoteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				space: opt(str({ max: 128 })),
				targetRaw: str({ min: 1, max: 512 }),
			}),
			obj({
				note: nullable(NoteSummary),
				suggestedPath: str(),
				suggestedSpace: str(),
			}),
		),
		diagnose: method(
			obj({
				noteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				space: opt(str({ max: 128 })),
			}),
			obj({ diagnostics: arr(DiagnosticItem) }),
		),
		unlinkedMentions: method(
			obj({ noteId: str({ min: 1, max: MAX_NOTE_ID_LENGTH }) }),
			obj({ mentions: arr(UnlinkedMention) }),
		),
		linkMention: method(
			obj({
				sourceNoteId: str({ min: 1, max: MAX_NOTE_ID_LENGTH }),
				targetNoteId: str({ min: 1, max: MAX_NOTE_ID_LENGTH }),
				line: int({ min: 1 }),
				matchedText: str({ min: 1, max: 200 }),
			}),
			bool(),
		),
		embed: method(
			obj({
				fromNoteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				space: opt(str({ max: 128 })),
				targetRaw: str({ min: 1, max: 512 }),
				subpath: opt(str({ max: 256 })),
				subpathKind: opt(oneOf("none", "heading", "block")),
			}),
			EmbedResult,
		),
	},
});

export const VaultApi = evolve(LibraryV1, (e) =>
	e.result("overview", LibraryOverview),
);

/** Worker-facing Vault API (graph/knowledge intelligence tools only; CRUD uses native Roam doc/file tools). */
const VaultWorkerV1 = vaultPlugin.remote("worker-api", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		overview: method(
			obj({
				space: opt(str({ max: 128 })),
				includeConnected: opt(bool()),
				refresh: opt(bool()),
			}),
			OverviewResult,
		),
		openDaily: method(
			obj({
				date: opt(str({ max: 32 })),
				space: opt(str({ max: 128 })),
				folder: opt(str({ max: 120 })),
				append: opt(str({ max: MAX_NOTE_BYTES })),
			}),
			NoteDetail,
		),
		search: method(
			obj({
				query: str({ max: 300 }),
				space: opt(str({ max: 128 })),
				includeConnected: opt(bool()),
				tag: opt(str({ max: 120 })),
				noteType: opt(str({ max: 120 })),
				limit: opt(int({ min: 1, max: 50 })),
			}),
			obj({ hits: arr(SearchHit) }),
		),
		graph: method(
			obj({
				space: opt(str({ max: 128 })),
				includeConnected: opt(bool()),
				centerNoteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				depth: opt(int({ min: 1, max: 3 })),
				includeGhosts: opt(bool()),
				includeOrphans: opt(bool()),
			}),
			GraphData,
		),
		diagnose: method(
			obj({
				noteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				space: opt(str({ max: 128 })),
			}),
			obj({ diagnostics: arr(DiagnosticItem) }),
		),
		unlinkedMentions: method(
			obj({ noteId: str({ min: 1, max: MAX_NOTE_ID_LENGTH }) }),
			obj({ mentions: arr(UnlinkedMention) }),
		),
		linkMention: method(
			obj({
				sourceNoteId: str({ min: 1, max: MAX_NOTE_ID_LENGTH }),
				targetNoteId: str({ min: 1, max: MAX_NOTE_ID_LENGTH }),
				line: int({ min: 1 }),
				matchedText: str({ min: 1, max: 200 }),
			}),
			bool(),
		),
		complete: method(
			obj({
				query: str({ max: 200 }),
				mode: opt(oneOf("link", "tag")),
				fromNoteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				space: opt(str({ max: 128 })),
				dailyFolder: opt(str({ max: 120 })),
			}),
			obj({ items: arr(CompletionItem) }),
		),
		embed: method(
			obj({
				fromNoteId: opt(str({ max: MAX_NOTE_ID_LENGTH })),
				space: opt(str({ max: 128 })),
				targetRaw: str({ min: 1, max: 512 }),
				subpath: opt(str({ max: 256 })),
				subpathKind: opt(oneOf("none", "heading", "block")),
			}),
			EmbedResult,
		),
	},
});

export const VaultWorkerApi = evolve(VaultWorkerV1, (e) =>
	e.result("overview", LibraryOverview),
);
