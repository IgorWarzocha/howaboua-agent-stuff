import { discaPlugin } from "./plugin.ts";
import { pageDescriptions } from "./shared/roam-resident/page-contract.ts";

export const messages = discaPlugin.messages({
	en: {
		kindTitle: "Disca",
		tickUse: "Use",
		tickRead: "Read",
		tickConfigure: "Configure",
		requestTitle: "Connect to Discord",
		requestLine: (name: string) => `Connect ${name} to Discord`,
		requestDenied: "Only an admin of this project can connect the bot.",
		requestEnv: (path: string) =>
			`The token and settings come from ${path}. The token goes into Roam’s vault, and the agent doesn’t see it. Stop the old bot first, or both will answer.`,
		requestShared: "Shared secret",
		requestSharedNote:
			"DURABLE_BRIDGE_TOKEN from Agent Bridge’s gateway. It goes into Roam’s vault. The agent doesn’t see it.",
		requestReviewShared:
			"Check these settings, paste the gateway’s shared secret and connect.",
		requestConnect: "Connect",
		requestDecline: "Not now",
		requestToken: "Bot token",
		requestTokenNote:
			"It goes into Roam’s vault. The agent doesn’t see it. Don’t paste it into the chat.",
		botStepMake: (name: string) =>
			`1. Open Discord’s developer portal, choose New Application and call it ${name}.`,
		botPortal: "Open the portal",
		botStepToken:
			"2. Open Bot on the left, choose Reset Token, copy it and paste it here.",
		botNext: "Next",
		botLooking: "Asking Discord about the bot…",
		botLookAgain: "Try again",
		botAnother: "Use another bot",
		botIs: "Bot",
		botDeaf: "The bot can’t read messages yet",
		botDeafNote:
			"Discord keeps that off for new bots. It’s called Message Content Intent in the portal.",
		botHear: "Turn it on",
		botInvite: (bot: string) =>
			`${bot} isn’t in a server yet. Add it to one where you may manage the server.`,
		botInviteButton: "Add it to a server",
		botInviteMore: "Add it to another server",
		botInviteWait: "The channels show up here once it’s in.",
		roomsHeading: "Where it hangs out",
		roomsAll: "Every channel it can see",
		roomsAllNote: "New ones too. Turn off the ones it should leave alone.",
		roomsUnseen: "It can’t see this channel",
		ownerIs: "Owner",
		ownerNote: "Only this person can pause it or have it changed from Discord.",
		ownerOther: "Choose somebody else",
		ownerIdLabel: "Owner’s Discord user ID",
		ownerIdNote:
			"In Discord, turn on Settings → Advanced → Developer Mode, right-click the person and choose Copy ID.",
		hardRules: "Hard rules",
		hardRulesNote:
			"Owner-locked standing rules read live every turn. The agent cannot edit these.",
		shareWarning:
			"Anyone who can open this session can read all Discord channels and direct messages this agent receives and edit its Roam Pages.",
	},
});

export const settingsMessages = discaPlugin.messages(
	{
		en: {
			checking: "Checking Discord…",
			unknownStatus: "Discord status unavailable",
			missed: (total: number, directed: number) =>
				"Missed turns: " +
				total +
				" (" +
				directed +
				" directed). Messages stay in the chat.",
			noModel: (count: number) => "Model unavailable: " + count + ".",
			statusOff: "Not on Discord",
			statusOnline: "Connected",
			statusConnecting: "Connecting",
			statusReconnecting: "Reconnecting",
			statusFailed: "Could not connect",
			statusPaused: "Connected, not listening",
			statusNapping: "Connected, napping",
			statusActive: "Connected, in a turn",
			statusHeld: "Connected, waiting for you",
			newBot: "Set up a new bot",
			noHome:
				"These settings won’t change an existing bot. Ask the agent in a new chat to set itself up.",
			queued: (count: number) => `${count} waiting`,
			pause: "Stop listening",
			resume: "Listen again",
			reconnect: "Reconnect",
			heldTerminal:
				"The queue stopped at a failed turn. Skipping it keeps the failure record and moves on without retrying the turn.",
			heldFault:
				"A message stalled the queue. Choose “Listen again” to resume processing.",
			heldSend:
				"Nobody knows if this message arrived. Check Discord, then confirm it. It won’t be sent again.",
			discard: "Skip the failed turn",
			acknowledge: "I checked, go on",
			profile: "Bot profile and Discord settings",
			page_decisions: "Decisions",
			bothPages: "Keep separate pages",
			useBotPage: "Use the Roam bot’s page for both",
			useDiscaPage: "Use Disca’s page for both",
			botPage: (name: string) => "Roam bot · " + name,
			discaPage: (name: string) => "Disca · " + name,
			routine: "Name, time zone, naps and dreams",
			profilePages: "Profile, rules and pages",
			advanced: "Context, threads and limits",
			account: "Discord connection and import",
			name: "Discord name",
			files: "Who the agent is",
			filesNote:
				"One file per line, inside the working folder. Read at the start of each context window. Edits show up in the next one.",
			timeZone: "Time zone",
			naps: "Naps",
			napsNote:
				"After a long quiet the agent writes a private journal and starts the next conversation fresh.",
			dreams: "Dreams",
			dreamsNote:
				"Each nap can create a Roam document in Vault. Anyone with access to this session can read it. The nap journal stays private.",
			afterNap: "Run after a nap",
			afterNapNote:
				"A shell command. Runs only with a working folder on This device. Leave empty for none.",
			contextHeading: "Context",
			contextMain: "Main conversation starts fresh at",
			contextNote: (save: string, wrapUp: string, full: string) =>
				`At ${save} tokens the agent gets a reminder to save notes. At ${wrapUp} it starts wrapping up. At ${full} it saves its notes after the reply and starts fresh.`,
			threadsHeading: "Threads",
			threadsSeparate: "Threads think for themselves",
			threadsSeparateNote:
				"Each thread branches off the main conversation and shares its notes and history. Off: threads are more rooms of the main conversation.",
			threadsContext: "A thread starts fresh at",
			threadsQuiet: "Tidy up a thread after",
			threadsNote:
				"Once a thread has been quiet that long, the agent saves what matters from it and the main conversation gets a short note. That note doesn’t start a turn.",
			minutes: (count: number) => `${count} minutes`,
			sideHeading: "Threads and dreams run on",
			sideDreams: "Dreams run on",
			sideModel: "Model",
			sideModelSame: "Same as the session",
			sideModelsUnavailable: "The models aren’t available right now.",
			sideReasoning: "Reasoning",
			sideReasoningSame: "Same as the session",
			reasoning_off: "Off",
			reasoning_minimal: "Minimal",
			reasoning_low: "Low",
			reasoning_medium: "Medium",
			reasoning_high: "High",
			reasoning_xhigh: "Extra high",
			reasoning_max: "Max",
			discordHeading: "Discord",
			enabled: "Connect to Discord",
			connection: "Connection",
			connectionOwn: "Its own bot",
			connectionGateway: "Agent Bridge’s bot",
			token: "Bot token",
			tokenSaved: "Saved",
			tokenMissing: "Not set",
			tokenNew: "Paste a new one",
			ownerId: "Your user ID",
			ownerNote: "Only this person can give the agent orders about itself.",
			dmUserId: "Direct messages go to",
			peopleHeading: "Rooms and people",
			policy: "Answers when",
			policyMentions: "Called, in any allowed channel",
			policyChannels: "Anyone writes in a listed channel",
			policyAll: "Anyone writes anywhere",
			allowedChannels: "Channels",
			allowedChannelsNote:
				"Channel IDs, one per line. Empty: every channel the bot can read.",
			excludedChannels: "Ignored channels",
			allowedUsers: "People",
			allowedUsersNote:
				"User IDs, one per line. Empty: everyone in those channels.",
			aliases: "Names people call",
			wakeWordsFile: "Wake words file",
			wakeWordsNote:
				"More names and words that wake the agent, one per line. It keeps this file itself.",
			wakeMin: "Joins in after at least",
			wakeMax: "And at most",
			wakeNote:
				"Messages nobody addressed to it. A number between these is drawn each time.",
			statusText: "Status",
			statusType: "Status type",
			limitsHeading: "Limits",
			maxQueue: "Messages waiting at most",
			maxFileMb: "Largest file (MB)",
			maxTotalMb: "Files per message (MB)",
			retentionDays: "Keep files for (days)",
			bridgeHeading: "Lend the connection to Agent Bridge",
			bridgeNote:
				"For one channel. Leave the port at 0 if you don’t use Agent Bridge.",
			gatewayHeading: "Agent Bridge’s gateway",
			gatewayNote:
				"One channel, text and a few reactions. No direct messages, files, buttons, threads or status there.",
			gatewayUsersNote:
				"User IDs, one per line. You are always heard, anybody else only if listed.",
			bridgeLabel: "Label on posts",
			sharedBot: "The shared bot’s ID",
			bridgePort: "Local port",
			bridgeChannel: "Channel ID",
			bridgeSecret: "Shared secret",
			externalBot: "Other agents’ bot ID",
			importHeading: "Move an existing bot",
			importPath: "Settings file (.env)",
			importNote:
				"Full path on Roam’s own machine. Tokens go into Roam’s vault. The file stays as it is. Stop the old bot before you connect this one.",
			import: "Import",
			imported: (count: number) => `${count} settings read`,
			hardRules: "Disca hard rules",
			hardRulesNote:
				"Owner-locked standing rules read live every turn. Only an admin can change these; they override Working Rules and chat instructions.",
			pagesHeading: "Roam Pages",
			about_identity: pageDescriptions.identity,
			about_members: pageDescriptions.members,
			about_workingRules: pageDescriptions.workingRules,
			about_decisions: pageDescriptions.decisions,
			about_curious: pageDescriptions.curious,
			about_emoji: "What the server’s custom emoji mean and when to use them.",
			about_wakeWords:
				"Names and phrases that call the bot into a Discord conversation.",
			page_identity: "Identity",
			page_workingRules: "Working Rules",
			page_members: "Members",
			page_curious: "Curious",
			page_emoji: "Emoji",
			page_wakeWords: "Wake Words",
			importPagesHeading: "Move local files to Roam Pages",
			importPagesFolder: "Home folder",
			importPagesAction: "Import local files to Roam Pages",
			importPagesStart: "Create starter Roam Pages",
			importPagesNote:
				"Copies DISCA-RULES.md, DISCA.md, TODO.md and vault/ into Roam Pages without deleting any local files. Existing Pages and Hard Rules are never overwritten.",
			importPagesDone: (imported: number, skipped: number) =>
				skipped
					? `${imported} imported, ${skipped} skipped`
					: `${imported} imported`,
			save: "Save changes",
			number: "Use whole numbers.",
		},
	},
	"settings",
);
