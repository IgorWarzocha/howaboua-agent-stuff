// What a session's worker, Pi's server and the page tell each other about the servers of mcp.json files.
import {
	arr,
	bool,
	FolderPath,
	int,
	lit,
	method,
	nul,
	obj,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	agentMethods,
	agentState,
	appMethods,
	McpStatus,
	McpTool,
} from "./contract.ts";
import { McpFilesId } from "./files-kind.ts";
import { mcpPlugin } from "./plugin.ts";
import { SentValues } from "./sent-values.ts";

/** A file at a place. `off`: it is there, but its switch is off. */
const FileFound = obj({
	source: union([lit("machine"), lit("project")]),
	path: str(),
	off: bool(),
	problems: arr(obj({ server: union([str(), nul()]), reason: str() })),
});

/** A server of a file. A program stays with the worker, which alone may start it. */
const FileServer = obj({
	name: str({ min: 1, max: 200 }),
	/** `""` for a program. */
	url: str({ max: 2048 }),
	/** What a web address gets. A program's variables stay with the worker. */
	headers: SentValues,
	/** Changes when a program or how it starts does. */
	version: str({ max: 100 }),
	/** 0 leaves it to the client. */
	timeoutMs: int({ min: 0 }),
});

const place = { machine: MachineId, folder: FolderPath, files: arr(FileFound) };

export const Place = obj({
	...place,
	/** False while its machine isn't there: what is saved for its servers stays. */
	known: bool(),
	servers: arr(FileServer),
});
export type Place = Static<typeof Place>;

/** `link` is null for a server that was also made in Settings: that one is used. */
const Placed = obj({ name: str(), link: union([str(), nul()]) });

const PlaceStatus = obj({
	...place,
	servers: arr(
		obj({ name: str(), url: str(), key: str(), link: union([str(), nul()]) }),
	),
});
export type PlaceStatus = Static<typeof PlaceStatus>;

export const SessionStatus = obj({
	files: union([McpFilesId, nul()]),
	places: arr(PlaceStatus),
});
export type SessionStatus = Static<typeof SessionStatus>;

const session = {
	version: 1,
	hostAddress: () => Server(),
	admission: obj({}),
} as const;

/** The session's worker says which servers its files name. */
export const McpSessionFiles = mcpPlugin.remote("session-files", {
	...session,
	params: { session: SessionId },
	/** Nothing said yet, or it was lost: say it again. */
	state: { missing: bool() },
	methods: {
		/** Answers each place's servers, in the order given. */
		sync: method(
			obj({ files: union([McpFilesId, nul()]), places: arr(Place) }),
			arr(arr(Placed)),
		),
	},
});

/** The same for people, `null` while the session doesn't run. */
export const McpSessionStatus = mcpPlugin.remote("session-status", {
	...session,
	params: { session: SessionId },
	state: { status: union([SessionStatus, nul()]) },
});

export interface FileLinkOwner {
	readonly session: SessionId;
	readonly files: McpFilesId;
}

/** A link's name says whose it is, so nobody reaches another session's by guessing. */
export const fileLink = (
	{ files, session }: FileLinkOwner,
	hash: string,
): string => `file:${session}:${files}:${hash}`;

export function fileLinkOwner(link: string): FileLinkOwner | undefined {
	const [kind, session, files] = link.split(":");
	return kind === "file" && session && files
		? { session: session as SessionId, files: files as McpFilesId }
		: undefined;
}

const link = { session: SessionId, link: str({ min: 1, max: 200 }) };

/** A file's server for the session's agents. */
export const McpFileServer = mcpPlugin.remote("file-server", {
	...session,
	params: link,
	state: agentState,
	methods: agentMethods,
});

/** A file's server for people in the session: how it does, and its apps. */
export const McpFileView = mcpPlugin.remote("file-view", {
	...session,
	params: link,
	/** Whether the person may write in the session. Apps act for them. */
	admission: obj({ apps: bool() }),
	state: { status: McpStatus, tools: arr(McpTool) },
	methods: { ...appMethods, readResource: agentMethods.readResource },
});

/** Programs run where the session works. Its worker starts them and carries what they read and write. */
export const McpPrograms = mcpPlugin.remote("programs", {
	...session,
	params: { session: SessionId },
	state: { wanted: arr(obj({ run: str(), link: str() })) },
	methods: {
		/** What the program reads next, once there is something. Null once it should end. */
		input: method(obj({ run: str() }), union([str(), nul()])),
		output: method(obj({ run: str(), text: str() })),
		/** `why` is empty when it ended by itself. */
		ended: method(obj({ run: str(), why: str(), stderr: str() })),
	},
});
