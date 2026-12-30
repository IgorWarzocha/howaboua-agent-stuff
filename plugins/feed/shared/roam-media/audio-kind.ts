import {
	bool,
	editor,
	type IdOf,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	plugin,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
const audiogenPlugin = plugin("howaboua.audiogen");
export const AudioData = obj({
	format: oneOf("wav"),
	data: str(),
	durationSeconds: union([num(), nul()]),
	summary: str({ max: 240 }),
});

export const AudioStateData = obj({
	stateData: union([str(), nul()]),
});

export const AudioCreateInput = obj({
	format: oneOf("wav"),
	data: str(),
	durationSeconds: opt(num()),
	summary: opt(str({ max: 240 })),
	stateData: opt(str()),
	taskId: opt(str({ max: 128 })),
	voiceId: opt(str({ max: 128 })),
});

export const AudioKind = audiogenPlugin.thing("audio", {
	version: 1,
	make: { atLeast: editor },
	state: {
		durationSeconds: union([num(), nul()]),
		summary: str(),
		hasState: bool(),
	},
	input: AudioCreateInput,
	methods: {
		readAudio: method(obj({}), AudioData),
		readState: method(obj({}), AudioStateData),
	},
	ticks: {
		read: {
			label: { namespace: "howaboua.audiogen", key: "read", params: [] },
			gives: [
				"durationSeconds",
				"summary",
				"hasState",
				"readAudio",
				"readState",
			],
			atLeast: viewer,
		},
	},
});

export type AudioId = IdOf<typeof AudioKind>;
export const AudioId = str<AudioId>();
