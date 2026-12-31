import {
	arr,
	method,
	nul,
	obj,
	Server,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { botsPlugin } from "./plugin.ts";

export const ThreadLaunch = botsPlugin.remote("thread-launch", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ bot: SessionId }),
	state: {},
	methods: {
		assign: method(obj({ session: SessionId }), nul()),
		record: method(obj({ session: SessionId }), nul()),
	},
});

export const ThreadsPage = botsPlugin.remote("threads-page", {
	version: 1,
	params: { bot: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { sessions: arr(SessionId) },
	methods: {},
});
