// Which mcp.json files the agents' servers come from, beside the servers people make.
import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	opt,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { mcpPlugin } from "./plugin.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

export const SWITCHES = {
	/** `~/.config/pi/mcp.json` on the machine a session works on. */
	machineFile: bool(),
	/** `.pi/mcp.json` in the folder a session works in. */
	projectFile: bool(),
};
export const McpFilesSwitches = obj(SWITCHES);
export type McpFilesSwitches = Static<typeof McpFilesSwitches>;
export const SomeSwitches = obj({
	machineFile: opt(bool()),
	projectFile: opt(bool()),
});

/** A project's file starts programs as soon as a session works there, so people turn it on. */
export const FIRST_SWITCHES: McpFilesSwitches = {
	machineFile: true,
	projectFile: false,
};

const Link = str({ min: 1, max: 200 });

export const McpFilesKind = mcpPlugin.thing("files", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		...SWITCHES,
		/** The servers signed in to, by `serverKey`. */
		signedIn: arr(str()),
	},
	methods: {
		set: method(SomeSwitches, nul()),
		startSignIn: method(
			obj({ link: Link, method: str({ min: 1, max: 100 }) }),
			AttemptId,
		),
		signIn: method(obj({ attempt: AttemptId }), nul()),
		signOut: method(obj({ key: str() }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("filesTickRead"),
			gives: ["machineFile", "projectFile", "signedIn"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("filesTickEdit"),
			gives: ["read", "set", "startSignIn", "signIn", "signOut"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSwitches,
	seed: { name: "mcp.json", input: {} },
});
export type McpFilesId = IdOf<typeof McpFilesKind>;
export const McpFilesId = str<McpFilesId>();
