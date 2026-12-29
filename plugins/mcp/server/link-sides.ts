// The connection as an agent and as an app sees it, for whatever object hands it on.
import type { Link } from "./link-contract.ts";

export const agentSide = (link: Link) => ({
	status: link.status,
	instructions: link.instructions,
	tools: link.tools,
	inputSchemas: link.inputSchemas,
	outputSchemas: link.outputSchemas,
	offers: link.offers,
	skills: link.skills,
	appNotes: link.appNotes,
});
type Does<K extends keyof Link> = Pick<Link, K>;

export const agentCalls = (link: Link) =>
	({
		call: (args, ctx) => link.call(args, ctx),
		answerLive: (args, ctx) => link.answerLive(args, ctx),
		getTask: (args, ctx) => link.getTask(args, ctx),
		updateTask: (args, ctx) => link.updateTask(args, ctx),
		cancelTask: (args, ctx) => link.cancelTask(args, ctx),
		listResources: (args, ctx) => link.listResources(args, ctx),
		readResource: (args, ctx) => link.readResource(args, ctx),
		getSkill: (args, ctx) => link.getSkill(args, ctx),
		approveSkill: (args, ctx) => link.approveSkill(args, ctx),
		readSkillFile: (args, ctx) => link.readSkillFile(args, ctx),
		listEvents: (args, ctx) => link.listEvents(args, ctx),
		subscribe: (args, ctx) => link.subscribe(args, ctx),
		unsubscribe: (args, ctx) => link.unsubscribe(args, ctx),
		subscriptions: (args, ctx) => link.subscriptions(args, ctx),
		takeAppNotes: (args, ctx) => link.takeAppNotes(args, ctx),
	}) satisfies Partial<Does<keyof Link>>;

export const appCalls = (link: Link) =>
	({
		callFromApp: (args, ctx) => link.callFromApp(args, ctx),
		noteFromApp: (args, ctx) => link.noteFromApp(args, ctx),
	}) satisfies Partial<Does<keyof Link>>;
