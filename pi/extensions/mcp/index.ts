// MCP for Pi: Pi's own MCP support, on a connection that speaks the current protocol with its extensions.
import {
	createMcpExtension,
	type ExtensionAPI,
	type ExtensionContext,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Apps } from "./src/apps.ts";
import { joinCodeMode } from "./src/code-mode.ts";
import { registerCommands } from "./src/commands.ts";
import { askPerson, DialogQueue } from "./src/dialogs.ts";
import { EventDesk } from "./src/event-desk.ts";
import { PromptCommands } from "./src/prompt-commands.ts";
import { readSettings } from "./src/settings.ts";
import { callTool } from "./src/shared/tool-calls.ts";
import { appShown } from "./src/shared/tool-copy.ts";
import { SkillShelf } from "./src/skill-shelf.ts";
import { TaskBoard } from "./src/task-board.ts";
import { featureTools } from "./src/tools.ts";
import { type ServerHost, serverTransport } from "./src/transport.ts";

const SKILLS_SECTION = "mcp_skills";
const APP_STATE = "mcp-app-state";

export default async function mcp(pi: ExtensionAPI): Promise<void> {
	let session: ExtensionContext | undefined;
	const dialogs = new DialogQueue();
	const apps = new Apps(pi, dialogs);
	const prompts = new PromptCommands(pi);
	const skills = new SkillShelf(dialogs, () => offerTools());
	const events = new EventDesk(pi, () => offerTools());
	const tasks = new TaskBoard(pi, () => offerTools());
	const tools = featureTools({ skills, events, tasks });

	/** Tools can't be taken back, so each is offered once a server gives it something to do. */
	const offered = new Set<string>();
	let refreshCodeMode = () => {};
	const offerTools = () => {
		const wanted: ToolDefinition[] = [
			...(skills.offered ? [tools.skills] : []),
			...(events.offered || events.subscriptions().length > 0
				? [tools.events]
				: []),
			...(tasks.size > 0 ? [tools.tasks] : []),
		].filter((tool) => !offered.has(tool.name));
		if (!session || wanted.length === 0) return;
		for (const tool of wanted) {
			offered.add(tool.name);
			pi.registerTool(tool);
		}
		refreshCodeMode();
	};

	const host: ServerHost = {
		get answerInput(): ServerHost["answerInput"] {
			return session?.hasUI
				? (request, { signal }) =>
						dialogs.run(async () => {
							const { ui } = session ?? {};
							if (!ui || signal.aborted) return { action: "cancel" };
							return askPerson(ui, request, signal);
						})
				: undefined;
		},
		get apps() {
			return session?.hasUI === true && readSettings().apps !== "off";
		},
		attach(entry, connection) {
			skills.attach(entry, connection);
			events.attach(connection);
			tasks.attach(connection);
			prompts.attach(connection);
		},
		toolsListed: (connection, listed) => apps.toolsListed(connection, listed),
		async callTool(connection, { args, onProgress, signal, tool }) {
			const showing = apps.show(connection, tool, args, signal);
			try {
				const outcome = await callTool(connection, tool, args, {
					signal,
					onProgress,
				});
				let progress = 0;
				const result =
					outcome.kind === "complete"
						? outcome.result
						: await tasks.start(
								connection,
								tool,
								outcome.task,
								signal,
								(task) =>
									onProgress({
										progressToken: 0,
										progress: ++progress,
										message: task.statusMessage ?? task.status,
									}),
							);
				const app = await showing;
				if (!app) return result;
				app.settle({ kind: "result", result });
				return {
					...result,
					content: [
						...result.content,
						{ type: "text", text: appShown("in their browser") },
					],
				};
			} catch (error) {
				void showing.then((app) =>
					app?.settle({
						kind: "cancelled",
						reason: signal.aborted ? "Stopped" : "The tool call failed",
					}),
				);
				throw error;
			}
		},
	};

	// Before Pi's own handlers: they connect the servers at session start.
	pi.on("session_start", (_event, ctx) => {
		session = ctx;
		skills.reset();
		apps.start(ctx);
		tasks.restore(ctx);
		events.restore(ctx);
	});
	pi.on("session_tree", (_event, ctx) => {
		tasks.restore(ctx);
		events.restore(ctx);
	});
	pi.on("session_shutdown", async () => {
		events.stop();
		tasks.stop();
		session = undefined;
		await apps.stop();
	});

	await createMcpExtension({
		createTransport: (entry, cwd, authProvider) =>
			serverTransport(host, entry, cwd, authProvider),
	})(pi);

	pi.on("before_agent_start", (event) => {
		const { sections } = event.systemPromptOptions;
		const section = skills.section();
		if (section) sections[SKILLS_SECTION] = section;
		else delete sections[SKILLS_SECTION];
		const context = apps.takeContext();
		return context
			? { message: { customType: APP_STATE, content: context, display: false } }
			: undefined;
	});

	registerCommands(pi, apps, events, tasks);
	refreshCodeMode = await joinCodeMode(pi, () =>
		[tools.skills, tools.events, tools.tasks].filter(({ name }) =>
			offered.has(name),
		),
	);
}
