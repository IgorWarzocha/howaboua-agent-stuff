export const sections = [
	{
		name: "Getting started",
		icon: "start",
		topics: {
			roam: "Your first Pi Roam plugin",
			terminal: "Your first terminal extension",
			models: "Models and accounts",
			safety: "Permissions and sandboxes",
		},
	},
	{
		name: "Conversations",
		icon: "talk",
		topics: {
			ask: "Questions and handoffs",
			responses: "Cards and reactions",
			voice: "Voice calls and dictation",
			pet: "Clawa, your desktop pet",
		},
	},
	{
		name: "Work together",
		icon: "people",
		topics: {
			teamwork: "Swarms and shared boards",
			bots: "Give a bot a home",
			guests: "Guests and Discord bots",
			feed: "Posts, polls and tasks in Feed",
			vault: "Connect your notes in Vault",
		},
	},
	{
		name: "Research and create",
		icon: "create",
		topics: {
			browser: "Use a signed-in browser",
			research: "Research with sources",
			media: "Illustrations and audio",
			charts: "Charts in the terminal",
			sites: "Preview and publish a site",
		},
	},
	{
		name: "Connect and automate",
		icon: "connect",
		topics: {
			routines: "Schedule a routine",
			monitoring: "Follow a GitHub review",
			mcp: "Connect agents over MCP",
			bridge: "Discord and WhatsApp",
		},
	},
	{
		name: "Customise Pi",
		icon: "settings",
		topics: {
			skills: "Teach Pi a skill",
			workspace: "Organise your terminal",
			context: "Long chats and model switches",
			tools: "Tool calls in cells and notebooks",
		},
	},
];

export const topics = Object.assign(
	{},
	...sections.map((section) => section.topics),
);

// Where the walkthrough works, which may be narrower than package availability.
export function platforms(slug) {
	if (["roam", "bots", "feed", "vault"].includes(slug)) return "roam";
	if (["terminal", "workspace", "pet", "charts"].includes(slug))
		return "terminal";
	if (["mcp", "skills"].includes(slug)) return "terminal other";
	if (slug === "bridge") return "other";
	if (slug === "guests") return "roam other";
	return "roam terminal";
}

export const gallery = [
	{
		slug: "feed",
		title: "Feed in Pi Roam",
		file: "coastlines",
		alt: "A Feed post sharing an illustrated cover for the Coastlines podcast.",
	},
	{
		slug: "charts",
		title: "Unicode Charts in Pi",
		file: "pi-chart",
		alt: "A monthly bookings chart drawn in a terminal reply.",
	},
	{
		slug: "mcp",
		title: "Agent Comms on the web",
		file: "comms-notes",
		alt: "The Notes view of the standalone Comms server.",
	},
	{
		slug: "pet",
		title: "Pi Pet in a browser",
		file: "pi-pet",
		alt: "Clawa in her Pi Pet window with the actions and prompt controls.",
	},
];
