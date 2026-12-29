// Public contract of howaboua.mcp: the server kind and what its methods carry.
import {
	admin,
	arr,
	bool,
	editor,
	FolderPath,
	type IdOf,
	int,
	lit,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Problem,
	SessionId,
	type Static,
	str,
	TypedPath,
	union,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { mcpPlugin } from "./plugin.ts";
import { SentValues, ValueName } from "./sent-values.ts";

export { messages } from "./messages.ts";

const Url = str({ min: 1, max: 2048, pattern: "^https?://\\S+$" });
const Command = str({ min: 1, max: 4096, pattern: "^[^\\x00-\\x1f\\x7f]+$" });
const Argument = str({ max: 4096, pattern: "^[^\\x00]*$" });
const Http = obj({ kind: lit("http"), url: Url });
const program = {
	kind: lit("stdio"),
	command: Command,
	args: arr(Argument, { max: 256 }),
};

/** How a server is reached. A program's folder is spelled as This device has it. */
export const McpTransport = union([
	Http,
	obj({ ...program, folder: opt(FolderPath) }),
]);
export type McpTransport = Static<typeof McpTransport>;

/** A transport as typed: the server places its folder. */
export const McpTransportInput = union([
	Http,
	obj({ ...program, folder: opt(TypedPath) }),
]);
export type McpTransportInput = Static<typeof McpTransportInput>;

export const McpServerInput = obj({
	transport: McpTransportInput,
	/** A person's draft of its headers or variables (`McpValueDraft`), which never come along themselves. */
	values: opt(str({ min: 16, max: 100 })),
});
export type McpServerInput = Static<typeof McpServerInput>;

export const McpAlias = str({ max: 100, pattern: "^[^\\x00-\\x1f\\x7f]*$" });

export const McpStatus = union([
	obj({ kind: lit("connecting"), problem: union([Problem, nul()]) }),
	obj({ kind: lit("connected") }),
	obj({ kind: lit("signIn"), problem: Problem }),
	obj({ kind: lit("failed"), problem: Problem }),
]);
export type McpStatus = Static<typeof McpStatus>;

/** `app`: the address of the app that shows the tool's results, `""` without one. */
export const McpTool = obj({
	name: str(),
	title: str(),
	description: str(),
	app: str(),
});
export type McpTool = Static<typeof McpTool>;

export const McpSkill = obj({ uri: str(), name: str(), description: str() });

/** What a server offers beside its tools. */
export const McpOffers = obj({ skills: bool(), events: bool() });

/** A conversation: whose subscriptions and app notes these are. */
export const Owner = obj({ session: SessionId, conversation: ConversationKey });
export type Owner = Static<typeof Owner>;

const Questions = map(obj({ method: str(), params: unknown() }));

/** A running task as the server last told it. */
export const McpTask = obj({
	taskId: str(),
	status: oneOf(
		"working",
		"input_required",
		"completed",
		"failed",
		"cancelled",
	),
	statusMessage: opt(str()),
	pollIntervalMs: int({ min: 0 }),
	result: opt(unknown()),
	error: opt(str()),
	inputRequests: Questions,
});
export type McpTask = Static<typeof McpTask>;

/**
 * How far a tool call got. `input` goes on with the answers and lives through a restart of either side.
 * `live` is a question of an earlier protocol revision: its call waits in memory under `call`.
 */
export const McpCallRound = union([
	obj({ kind: lit("complete"), result: unknown() }),
	obj({ kind: lit("task"), task: McpTask }),
	obj({
		kind: lit("input"),
		requests: Questions,
		requestState: opt(str()),
	}),
	obj({ kind: lit("live"), call: str(), requests: Questions }),
]);
export type McpCallRound = Static<typeof McpCallRound>;

export const McpAnswers = obj({
	inputResponses: map(map(unknown())),
	requestState: opt(str()),
});

export const McpEventTypes = arr(
	obj({
		name: str(),
		description: str(),
		delivery: arr(oneOf("push", "poll")),
		inputSchema: map(unknown()),
		payloadSchema: map(unknown()),
	}),
);
export const McpSubscriptions = arr(
	obj({ id: str(), event: str(), arguments: map(unknown()), active: bool() }),
);
/** What an app told the agent about itself. */
export const McpAppNotes = arr(
	obj({
		tool: str(),
		text: str(),
		structuredContent: opt(map(unknown())),
	}),
);

const Name = str({ min: 1, max: 1024 });
const Uri = str({ min: 1, max: 4096 });

export const McpSkillEntry = obj({
	uri: str(),
	name: str(),
	description: str(),
	/** Changes with the skill's files, `""` when nothing pins them down. */
	version: str(),
	files: arr(str()),
	instructions: str(),
	approved: bool(),
	changed: bool(),
});

/** What an agent sees of a server, wherever the server comes from. */
export const agentState = {
	status: McpStatus,
	instructions: str(),
	tools: arr(McpTool),
	inputSchemas: map(unknown()),
	outputSchemas: map(unknown()),
	offers: McpOffers,
	skills: arr(McpSkill),
	/** Counts what apps told the agent, so a worker asks only when there is something. */
	appNotes: int({ min: 0 }),
};

export const agentMethods = {
	call: method(
		obj({ tool: Name, arguments: map(unknown()), answers: opt(McpAnswers) }),
		McpCallRound,
	),
	answerLive: method(
		obj({ call: str(), inputResponses: map(map(unknown())) }),
		McpCallRound,
	),
	getTask: method(obj({ taskId: Name }), McpTask),
	updateTask: method(
		obj({ taskId: Name, inputResponses: map(map(unknown())) }),
		nul(),
	),
	cancelTask: method(obj({ taskId: Name }), nul()),
	listResources: method(
		obj({ templates: bool(), cursor: opt(str()) }),
		unknown(),
	),
	readResource: method(obj({ uri: Uri }), unknown()),
	getSkill: method(obj({ uri: Uri }), McpSkillEntry),
	approveSkill: method(obj({ uri: Uri, version: str({ min: 1 }) }), nul()),
	readSkillFile: method(
		obj({ uri: Uri, version: str(), file: Uri }),
		obj({ text: opt(str()), blob: opt(str()) }),
	),
	listEvents: method(obj({}), McpEventTypes),
	/** `label` is what the agent knows the server as. Answers the subscription's id. */
	subscribe: method(
		obj({ owner: Owner, label: Name, event: Name, arguments: map(unknown()) }),
		str(),
	),
	unsubscribe: method(obj({ owner: Owner, id: str() }), bool()),
	subscriptions: method(obj({ owner: Owner }), McpSubscriptions),
	takeAppNotes: method(obj({ owner: Owner }), McpAppNotes),
};

export const appMethods = {
	openApp: method(
		obj({ uri: Uri }),
		obj({ url: str(), html: str(), allow: str(), border: bool() }),
	),
	callFromApp: method(
		obj({ tool: Name, arguments: map(unknown()) }),
		unknown(),
	),
	noteFromApp: method(
		obj({
			owner: Owner,
			tool: Name,
			text: str({ max: 65_536 }),
			structuredContent: opt(map(unknown())),
		}),
		nul(),
	),
};

const McpServerKindV1 = mcpPlugin.thing("server", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	input: McpServerInput,
	state: {
		...agentState,
		transport: union([McpTransport, nul()]),
		alias: McpAlias,
		signedIn: bool(),
		/** The names of its headers or environment variables, and the file they are in, `""` when they are set here. */
		values: obj({ names: arr(str()), file: str() }),
	},
	methods: {
		...agentMethods,
		...appMethods,
		setTransport: method(obj({ transport: McpTransportInput }), nul()),
		setAlias: method(obj({ alias: McpAlias }), nul()),
		reconnect: method(undefined, nul()),
		startSignIn: method(obj({ method: str({ min: 1, max: 100 }) }), AttemptId),
		signIn: method(obj({ attempt: AttemptId }), nul()),
		signOut: method(obj({}), nul()),
		setValues: method(
			obj({ set: SentValues, remove: arr(ValueName, { max: 100 }) }),
			nul(),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["status", "alias", "tools", "skills", "offers"],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"read",
				"inputSchemas",
				"outputSchemas",
				"instructions",
				"appNotes",
				"call",
				"answerLive",
				"getTask",
				"updateTask",
				"cancelTask",
				"listResources",
				"readResource",
				"getSkill",
				"approveSkill",
				"readSkillFile",
				"listEvents",
				"subscribe",
				"unsubscribe",
				"subscriptions",
				"takeAppNotes",
			],
			atLeast: viewer,
		},
		apps: {
			label: messages.message("tickApps"),
			for: "people",
			gives: ["read", "openApp", "callFromApp", "noteFromApp", "readResource"],
			atLeast: participant,
		},
		configure: {
			label: messages.message("tickConfigure"),
			gives: [
				"read",
				"transport",
				"values",
				"setTransport",
				"setAlias",
				"reconnect",
			],
			atLeast: { people: editor, agents: admin },
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: [
				"configure",
				"signedIn",
				"startSignIn",
				"signIn",
				"signOut",
				"setValues",
			],
			atLeast: editor,
		},
	},
});

/** v2: exposes non-secret transport, values metadata (names/file), and signedIn on read. */
export const McpServerKind = McpServerKindV1.evolve((e) =>
	e.changeTick("read", {
		gives: [
			"status",
			"alias",
			"tools",
			"skills",
			"offers",
			"transport",
			"values",
			"signedIn",
		],
	}),
);

export type McpServerId = IdOf<typeof McpServerKind>;
export const McpServerId = str<McpServerId>();
