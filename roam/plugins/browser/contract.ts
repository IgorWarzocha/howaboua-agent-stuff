import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
// Public contract of howaboua.browser: settings kind and worker-served `BrowserSession` screencast remote.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import {
	MachineId,
	MachineAccess,
} from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { browserPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const DEFAULT_CDP_URL = "http://127.0.0.1:9222";

/**
 * Whose browser a tab lives in: the agents' own, which stays signed in, a private
 * space forgotten with its last tab, or the person's everyday browser.
 */
export const Profile = oneOf("agent", "private", "user");
export type Profile = Static<typeof Profile>;

/** An agent in a tab, from when it comes until its run ends. */
export const AgentPresence = obj({
	id: str(),
	/** Empty: the main agent. */
	name: str(),
	action: oneOf(
		"thinking",
		"opening",
		"reading",
		"looking",
		"clicking",
		"typing",
		"waiting",
		"working",
	),
	pointer: union([obj({ x: num(), y: num() }), nul()]),
	clicks: int(),
});
export type AgentPresence = Static<typeof AgentPresence>;

export const BrowserTab = obj({
	id: str(),
	title: str(),
	url: str(),
	order: int(),
	control: oneOf("agent", "manual", "occupied"),
	/** Name of the person controlling it; empty while the agent may use it. */
	controller: str(),
	request: oneOf("none", "control", "input"),
	profile: Profile,
	/** What the page asks in a dialog, which holds it up until someone answers. */
	dialog: union([
		obj({
			type: oneOf("alert", "confirm", "prompt", "beforeunload"),
			message: str(),
			/** What a prompt suggests. */
			value: str(),
		}),
		nul(),
	]),
	/** Names of the agents in it. */
	agents: arr(str()),
	/** When its latest agent came to the browser. Grows; 0 without one. */
	arrived: int(),
	/** When an agent last came to this tab or asked for help in it. */
	visited: int(),
});
export type BrowserTab = Static<typeof BrowserTab>;

export type PageDialog = NonNullable<BrowserTab["dialog"]>;

export const BrowserFrame = obj({
	tabId: str(),
	dataUrl: str(),
	width: int(),
	height: int(),
	timestamp: num(),
});
export type BrowserFrame = Static<typeof BrowserFrame>;

export const BrowserStatus = oneOf(
	"disconnected",
	"connecting",
	"connected",
	"error",
);
export type BrowserStatus = Static<typeof BrowserStatus>;

/** What the settings hold. All but `enabled` are about the person's own browser. */
export const BROWSER_SETTINGS = {
	enabled: bool(),
	/** Whether agents may use the person's browser. */
	allowUser: bool(),
	cdpUrl: str(),
	launchCommand: str(),
	profileDirectory: str(),
};
const SETTINGS_READ = [
	"enabled",
	"allowUser",
	"cdpUrl",
	"launchCommand",
	"profileDirectory",
] as const;

export const BrowserSettingsInput = obj({
	enabled: opt(bool()),
	allowUser: opt(bool()),
	cdpUrl: opt(str({ max: 1024 })),
	launchCommand: opt(str({ max: 1024 })),
	profileDirectory: opt(str({ max: 256 })),
});
export type BrowserSettingsInput = Static<typeof BrowserSettingsInput>;

/** Browser settings kind (`howaboua.browser.settings`). */
export const BrowserSettingsKind = browserPlugin.thing("settings", {
	implements: AgentTools,
	version: 2,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: BROWSER_SETTINGS,
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setConfig: method(
			obj({
				allowUser: opt(bool()),
				cdpUrl: opt(str({ max: 1024 })),
				launchCommand: opt(str({ max: 1024 })),
				profileDirectory: opt(str({ max: 256 })),
			}),
			nul(),
		),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: SETTINGS_READ,
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [...SETTINGS_READ, "setEnabled", "setConfig"],
			atLeast: editor,
		},
	},
	input: BrowserSettingsInput,
	seed: { name: "Browser", input: {} },
});

export type BrowserSettingsId = IdOf<typeof BrowserSettingsKind>;
export const BrowserSettingsId = str<BrowserSettingsId>();

/** Inbox request raised when an agent asks a person to act in a browser tab. */
export const BrowserInputRequest = browserPlugin.request("input", {
	version: 1,
	input: obj({
		session: SessionId,
		machine: MachineId,
		machineName: str(),
		tabId: str(),
		title: str(),
		url: str(),
		profile: Profile,
		note: opt(str({ max: 1000 })),
	}),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: participant },
	describe: ({ title, url, machineName }) => title || url || machineName,
});

/** Only the session worker may ask what a person can do on this machine. */
export const BrowserAccess = browserPlugin.remote("access", {
	version: 1,
	params: { session: SessionId, person: PersonId },
	hostAddress: () => Server(),
	state: { access: arr(obj({ machine: str(), grant: MachineAccess })) },
});

/** Worker-served live CDP browser session with screencast frame stream and input forwarding. */
export const BrowserSession = browserPlugin.remote("session", {
	version: 9,
	params: {
		session: SessionId,
		machine: MachineId,
		view: str({ min: 1, max: 128 }),
	},
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		status: whileFollowed(BrowserStatus),
		selected: whileFollowed(str()),
		agents: whileFollowed(arr(AgentPresence)),
		tabs: whileFollowed(arr(BrowserTab)),
		frame: whileFollowed(union([BrowserFrame, nul()])),
		/** Whether this browser shows its tabs here at all. */
		liveView: whileFollowed(bool()),
	},
	methods: {
		takeover: method(obj({ tabId: str(), manual: bool() }), nul()),
		navigate: method(
			obj({ tabId: str(), url: str({ min: 1, max: 4096 }) }),
			nul(),
		),
		back: method(obj({ tabId: str() }), nul()),
		forward: method(obj({ tabId: str() }), nul()),
		reload: method(obj({ tabId: str() }), nul()),
		selectTab: method(obj({ tabId: str() }), nul()),
		newTab: method(obj({ profile: Profile }), str()),
		/** Brings the tab up in the browser it lives in. */
		showTab: method(obj({ tabId: str() }), nul()),
		closeTab: method(obj({ tabId: str() }), nul()),
		resize: method(
			obj({
				tabId: str(),
				width: int({ min: 1 }),
				height: int({ min: 1 }),
				deviceScaleFactor: num({ min: 0.1, max: 16 }),
			}),
			nul(),
		),
		click: method(
			obj({
				tabId: str(),
				width: int(),
				height: int(),
				x: num(),
				y: num(),
				button: opt(oneOf("left", "middle", "right")),
			}),
			nul(),
		),
		scroll: method(
			obj({
				tabId: str(),
				width: int(),
				height: int(),
				x: num(),
				y: num(),
				deltaX: num(),
				deltaY: num(),
			}),
			nul(),
		),
		type: method(obj({ tabId: str(), text: str() }), nul()),
		pressKey: method(obj({ tabId: str(), key: str() }), nul()),
		answerDialog: method(
			obj({ tabId: str(), accept: bool(), text: opt(str({ max: 10_000 })) }),
			nul(),
		),
		/** Clears a pending `request_input` badge and manual lock without double-waking via `routing.returned`. */
		clearInputRequest: method(obj({ tabId: str() }), nul()),
	},
	ticks: {
		read: {
			gives: [
				"status",
				"selected",
				"selectTab",
				"agents",
				"tabs",
				"frame",
				"liveView",
			],
		},
		control: {
			gives: [
				"read",
				"takeover",
				"navigate",
				"back",
				"forward",
				"reload",
				"newTab",
				"showTab",
				"closeTab",
				"resize",
				"click",
				"scroll",
				"type",
				"pressKey",
				"answerDialog",
				"clearInputRequest",
			],
		},
	},
});
