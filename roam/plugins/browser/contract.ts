// Public contract of howaboua.browser: settings kind and worker-served `BrowserSession` screencast remote.

import {
	admin,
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
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_SCREENCAST_FPS = 4;

export const BrowserTab = obj({
	id: str(),
	title: str(),
	url: str(),
	order: int(),
	control: oneOf("agent", "manual", "occupied"),
	request: oneOf("none", "control", "input"),
	browsing: bool(),
});
export type BrowserTab = Static<typeof BrowserTab>;

export const BrowserFrame = obj({
	tabId: str(),
	dataUrl: str(),
	width: int(),
	height: int(),
	timestamp: num(),
});
export type BrowserFrame = Static<typeof BrowserFrame>;

export const BrowserActivity = obj({
	pointer: union([obj({ x: num(), y: num() }), nul()]),
});
export type BrowserActivity = Static<typeof BrowserActivity>;

export const BrowserStatus = oneOf(
	"disconnected",
	"connecting",
	"connected",
	"error",
);
export type BrowserStatus = Static<typeof BrowserStatus>;

/** Browser settings kind (`howaboua.browser.settings`). */
export const BrowserSettingsKind = browserPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		enabled: bool(),
		cdpUrl: str(),
		launchCommand: str(),
		profileDirectory: str(),
		headless: bool(),
		timeoutMs: int({ min: 1000, max: 120_000 }),
		screencastFps: int({ min: 1, max: 10 }),
	},
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setConfig: method(
			obj({
				cdpUrl: str({ min: 1, max: 1024 }),
				screencastFps: int({ min: 1, max: 10 }),
				launchCommand: opt(str({ max: 1024 })),
				profileDirectory: opt(str({ max: 256 })),
				headless: opt(bool()),
				timeoutMs: opt(int({ min: 1000, max: 120_000 })),
			}),
			obj({
				cdpUrl: str(),
				screencastFps: int(),
				launchCommand: str(),
				profileDirectory: str(),
				headless: bool(),
				timeoutMs: int(),
			}),
		),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"enabled",
				"cdpUrl",
				"launchCommand",
				"profileDirectory",
				"headless",
				"timeoutMs",
				"screencastFps",
			],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"enabled",
				"cdpUrl",
				"launchCommand",
				"profileDirectory",
				"headless",
				"timeoutMs",
				"screencastFps",
				"setEnabled",
				"setConfig",
			],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Browser", input: {} },
});

export type BrowserSettingsId = IdOf<typeof BrowserSettingsKind>;
export const BrowserSettingsId = str<BrowserSettingsId>();

/** Only the session worker may ask what a person can do on this machine. */
export const BrowserAccess = browserPlugin.remote("access", {
	version: 1,
	params: { session: SessionId, person: PersonId },
	hostAddress: () => Server(),
	state: { access: arr(obj({ machine: str(), grant: MachineAccess })) },
});

/** Worker-served live CDP browser session with screencast frame stream and input forwarding. */
export const BrowserSession = browserPlugin.remote("session", {
	version: 5,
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
		activity: whileFollowed(union([BrowserActivity, nul()])),
		tabs: whileFollowed(arr(BrowserTab)),
		frame: whileFollowed(union([BrowserFrame, nul()])),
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
		newTab: method(obj({}), str()),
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
	},
	ticks: {
		read: {
			gives: ["status", "selected", "selectTab", "activity", "tabs", "frame"],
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
				"closeTab",
				"resize",
				"click",
				"scroll",
				"type",
				"pressKey",
			],
		},
	},
});
