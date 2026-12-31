import {
	arr,
	bool,
	int,
	method,
	num,
	obj,
	Server,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { Language } from "./language.ts";
export type { Language } from "./language.ts";
import { profilePlugin } from "./plugin.ts";

const usage = {
	input: int(),
	output: int(),
	cacheRead: int(),
	cacheWrite: int(),
	reported: num(),
	estimated: num(),
};
const original = {
	...usage,
	answers: int(),
	tools: int(),
	errors: int(),
	loops: int(),
	compactions: int(),
	replies: int(),
	rage: int(),
	repeat: int(),
	courtesy: int(),
	afterError: int(),
	rageAfterError: int(),
};
export const CountsV1 = obj(original);
const counts = {
	...original,
	sessions: int(),
	prompts: int(),
	messages: int(),
	activeMs: int(),
	first: int(),
	last: int(),
	language: Language,
};
export const Usage = obj(usage);
export const Counts = obj(counts);
export type Usage = Static<typeof Usage>;
export type Counts = Static<typeof Counts>;
export const Schedule = obj({
	enabled: bool(),
	time: str({ max: 5 }),
	zone: str({ max: 100 }),
});
export type Schedule = Static<typeof Schedule>;
export const Snapshot = obj({
	asOf: int(),
	schedule: Schedule,
	projects: arr(
		obj({
			id: str(),
			name: str(),
			topModel: str(),
			modelCount: int(),
			tokens: int(),
			...counts,
		}),
	),
	recent: arr(
		obj({
			project: str(),
			model: str(),
			modelCount: int(),
			updated: int(),
			messages: int(),
			tokens: int(),
			tools: int(),
			durationMs: int(),
		}),
	),
	deepest: int(),
	longest: obj({ durationMs: int(), project: str() }),
	legacy: int(),
	sessions: int(),
	indexed: int(),
	complete: int(),
	archived: int(),
	subagents: int(),
	days: arr(obj({ day: str(), ...counts })),
	models: arr(obj({ provider: str(), model: str(), ...counts })),
	tools: arr(
		obj({ name: str(), calls: int(), errors: int(), sessions: int() }),
	),
	undatedCost: num(),
	undated: Usage,
	totals: Counts,
});
export type Snapshot = Static<typeof Snapshot>;
const ReadProfile = obj({ project: str({ max: 256 }), refresh: bool() });
export const Profile = profilePlugin.remote("profile", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		schedule: method(obj({}), Schedule),
		read: method(ReadProfile, Snapshot),
		configure: method(Schedule, Schedule),
	},
});
