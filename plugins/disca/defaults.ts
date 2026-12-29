import type { AgentSettings } from "./contract.ts";

/** Settings from before there were context limits, threads and a side model. */
export const upgradeSettings = (
	old: Partial<AgentSettings>,
): AgentSettings => ({
	...defaults,
	...old,
});

export const defaults: AgentSettings = {
	name: "Disca",
	files: ["DISCA-RULES.md", "DISCA.md"],
	timeZone: "UTC",
	naps: true,
	dreams: true,
	afterNap: "",
	contextTokens: 128_000,
	threads: { separate: true, contextTokens: 64_000, quietMinutes: 20 },
	side: { model: null, reasoning: null },
	discord: {
		enabled: false,
		connection: "own",
		ownerId: "",
		dmUserId: "",
		allowedUserIds: [],
		channelPolicy: "mentions",
		allowedChannelIds: [],
		excludedChannelIds: [],
		aliases: ["Disca"],
		wakeWordsFile: "vault/wake-words.txt",
		statusText: "Around",
		statusType: "Custom",
		wakeMin: 6,
		wakeMax: 12,
		maxQueue: 100,
		maxFileMb: 10,
		maxTotalMb: 25,
		retentionDays: 90,
		bridgePort: 0,
		bridgeChannelId: "",
		bridgeLabel: "",
		externalAgentBotId: "",
	},
};
