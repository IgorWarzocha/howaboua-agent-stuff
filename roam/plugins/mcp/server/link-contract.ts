// A server's connection on Pi's side, shared by everyone who holds the server.
import {
	arr,
	bool,
	int,
	map,
	method,
	nul,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	McpAnswers,
	McpAppNotes,
	McpCallRound,
	McpEventTypes,
	McpOffers,
	McpServerId,
	McpSkill,
	McpSkillEntry,
	McpStatus,
	McpSubscriptions,
	McpTask,
	McpTool,
	Owner,
} from "../contract.ts";
import { mcpPlugin } from "../plugin.ts";

const responses = map(map(unknown()));

export const McpLink = mcpPlugin.local("link", {
	version: 1,
	params: { server: McpServerId },
	members: {
		status: McpStatus,
		tools: arr(McpTool),
		inputSchemas: map(unknown()),
		outputSchemas: map(unknown()),
		instructions: str(),
		offers: McpOffers,
		skills: arr(McpSkill),
		appNotes: int({ min: 0 }),
		reconnect: method(undefined, nul()),
		challenge: method(
			undefined,
			obj({
				resourceMetadataUrl: opt(str()),
				scope: opt(str()),
				error: opt(str()),
			}),
		),
		call: method(
			obj({
				tool: str(),
				arguments: map(unknown()),
				answers: opt(McpAnswers),
			}),
			McpCallRound,
		),
		answerLive: method(
			obj({ call: str(), inputResponses: responses }),
			McpCallRound,
		),
		getTask: method(obj({ taskId: str() }), McpTask),
		updateTask: method(
			obj({ taskId: str(), inputResponses: responses }),
			nul(),
		),
		cancelTask: method(obj({ taskId: str() }), nul()),
		listResources: method(
			obj({ templates: bool(), cursor: opt(str()) }),
			unknown(),
		),
		readResource: method(obj({ uri: str() }), unknown()),
		getSkill: method(obj({ uri: str() }), McpSkillEntry),
		approveSkill: method(obj({ uri: str(), version: str() }), nul()),
		readSkillFile: method(
			obj({ uri: str(), version: str(), file: str() }),
			obj({ text: opt(str()), blob: opt(str()) }),
		),
		listEvents: method(obj({}), McpEventTypes),
		subscribe: method(
			obj({
				owner: Owner,
				label: str(),
				event: str(),
				arguments: map(unknown()),
			}),
			str(),
		),
		unsubscribe: method(obj({ owner: Owner, id: str() }), bool()),
		subscriptions: method(obj({ owner: Owner }), McpSubscriptions),
		takeAppNotes: method(obj({ owner: Owner }), McpAppNotes),
		openApp: method(
			obj({ uri: str() }),
			obj({ url: str(), html: str(), allow: str(), border: bool() }),
		),
		callFromApp: method(
			obj({ tool: str(), arguments: map(unknown()) }),
			unknown(),
		),
		noteFromApp: method(
			obj({
				owner: Owner,
				tool: str(),
				text: str(),
				structuredContent: opt(map(unknown())),
			}),
			nul(),
		),
	},
});
