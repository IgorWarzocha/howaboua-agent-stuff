import {
	arr,
	bool,
	int,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	str,
	WorkspaceId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { githubWatchPlugin } from "../plugin.ts";

export const route = {
	repo: str({ min: 3, max: 140 }),
	events: oneOf("issues", "prs", "both"),
	workspace: nullable(WorkspaceId),
	bot: str({ min: 1, max: 128 }),
};
export const control = {
	id: str(),
	action: oneOf("pause", "resume", "remove"),
};
export const status = {
	...route,
	id: str(),
	destination: str(),
	botName: str(),
	paused: bool(),
	checked: int(),
	error: opt(str()),
};
const project = obj({ workspace: WorkspaceId, name: str() });
const bot = obj({ id: str(), name: str(), handle: str() });
export type Bot = Static<typeof bot>;
export const RepositoryAlerts = githubWatchPlugin.remote("repository-alerts", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { rules: arr(obj(status)) },
	methods: {
		projects: method(obj({}), arr(project)),
		bots: method(obj({ workspace: nullable(WorkspaceId) }), arr(bot)),
		add: method(obj(route), nul()),
		control: method(obj(control), nul()),
	},
});
