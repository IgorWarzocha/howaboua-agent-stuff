import {
	agentTool,
	bool,
	contribute,
	defineFacet,
	obj,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	INPUT_ENTRY,
	inputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	GenerationTask,
	hook,
	type Message,
	type Tx,
	type ConversationId,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AskSettingsKind,
	CommandInstructions,
	VoicePrompts,
} from "./contract.ts";
import { voiceAnnouncements } from "./inbox/voice.ts";
import { Steering, steer, waitForAnswer, withdraw } from "./inbox/delivery.ts";
import { askPlugin } from "./plugin.ts";
import { askParameters, prepare } from "./inbox/request.ts";
import { supervise, supervisor } from "./inbox/supervision.ts";
import { ASK_USAGE } from "./shared/tool-copy.ts";

const delivery =
	'Inbox questions (blocking by default): use delivery:"steer" only for independent, reversible work.';
const wait = "Respect explicit waits. Always wait for approvals and handoffs.";
const usage =
	"Use Ask for blocking decisions, /grill or /fold, and Inbox handoffs; use an interactive Card (when available) for non-blocking visual exploration, tables, calculators, or live forms in chat.";

const instructions = {
	grill:
		"/grill: investigate first. Ask only for decisions the user must make. Use the Ask tool in Inbox repeatedly until dismissed, researching between rounds as needed. After each round save a usable plan, not a transcript (goal, agreed decisions, tradeoffs, user reasoning, open questions, next steps): when Markdown Documents (pi__markdown_documents__document__make, write, edit) are available in this session, create or update a native Roam Document and open it beside chat via pi__things__workspace__open for inline comments; otherwise fall back to docs/<short-name>.md. On dismissal summarize agreement and link the plan. MUST NOT implement without explicit approval.",
	fold: "/fold: present supplied material or latest long report/list only in one call to the Ask tool in Inbox. One prompt per independent decision; group coupled points. Explanations are context, not decisions. Short titles; preserve concrete evidence, consequences and recommendations in the body. Natural choices (findings default: Fix, Defer, Reject). After responses summarize dispositions briefly; act only within existing authorization.",
};

const command = /^\/(grill|fold)(?:\s|$)/;

// Avoid a history read on ordinary requests. Only the stored input below
// establishes authorship and separates the person's words from chat and mentions.
function hasCandidate(messages: readonly Message[]) {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role === "assistant") break;
		if (
			message?.role === "user" &&
			Array.isArray(message.content) &&
			message.content.some(
				(part) => part.type === "text" && command.test(part.text),
			)
		)
			return true;
	}
	return false;
}

async function admitCommands(
	tx: Tx,
	conversationId: ConversationId,
	enabled: Record<keyof typeof instructions, boolean>,
	timestamp: number,
) {
	const commands = new Set<keyof typeof instructions>();
	let page = await tx.scanEntries({ conversationId }, 32);
	scan: for (;;) {
		for (const entry of page.items) {
			if (CommandInstructions.is(entry)) {
				if (!commands.size) return entry.model?.[0];
				break scan;
			}
			const message = entry.model?.[0];
			if (entry.head || message?.role === "assistant") break scan;
			if (
				entry.kind !== INPUT_ENTRY ||
				inputAuthor(entry)?.kind !== "person" ||
				message?.role !== "user" ||
				!Array.isArray(message.content)
			)
				continue;
			const [said] = saidParts(message.content, entry);
			const name = said?.type === "text" && command.exec(said.text)?.[1];
			if ((name === "grill" || name === "fold") && enabled[name])
				commands.add(name);
		}
		if (!page.next) break;
		page = await tx.scanEntries({ conversationId }, 32, page.next);
	}
	if (!commands.size) return;
	const ordered = [...commands].reverse();
	const message = {
		role: "system" as const,
		content: ordered.map((name) => instructions[name]).join("\n"),
		timestamp,
	};
	await tx.appendEntry(CommandInstructions, conversationId, {
		data: { commands: ordered },
		model: [message],
	});
	return message;
}

export default defineFacet((host, _self) => {
	host.serve(VoicePrompts, {
		compose: (table) => table.map(({ value }) => value),
	});
	let open: OpenHarness | undefined;
	let settings: SessionSettings | undefined;
	// Keep SessionHarness out of the object contributing HarnessPlugins.
	contribute(host, askPlugin.id("harness-watch"), (part) => {
		part.on(part.registry(SessionSettings), (snap) => {
			settings = snap.value ?? undefined;
		});
		const harness = part.registry(SessionHarness);
		part.on(harness, (snap) => {
			open = snap.kind === "value" ? snap.value : undefined;
		});
	});
	contribute(host, askPlugin.id("worker"), (object) => {
		const listeners = object.registry(VoicePrompts);
		const voice = voiceAnnouncements(() => listeners.value);
		object.contribute(HarnessPlugins, [
			defineExtension({ name: askPlugin.id("tasks"), tasks: [Steering] }),
		]);
		thingHarness(object, AskSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againAll(
				againWhen([use.enabled], (v) => v),
				againWhen([use.grill], (v) => v),
				againWhen([use.fold], (v) => v),
			);
			const statusTool = defineTool({
				name: agentTool(AskSettingsKind.name, "status"),
				description:
					"Inspect the effective Ask settings (enabled, /grill, /fold) in this session (read-only).",
				parameters: obj({}),
				structuredOutputSchema: obj({
					enabled: bool(),
					grill: bool(),
					fold: bool(),
				}),
				replay: "safe",
				async execute() {
					return answered({
						enabled: use.enabled.value,
						grill: use.grill.value,
						fold: use.fold.value,
					});
				},
			});
			if (!use.enabled.value) return { tools: [statusTool], again };

			const askTool = defineTool({
				name: agentTool(AskSettingsKind.name, "ask"),
				description: `${delivery} ${wait} ${usage} Subagent questions also reach main. {} for usage`,
				parameters: askParameters,
				structuredOutputSchema: unknown(),
				executionMode: "sequential",
				replay: "safe",
				async execute(args, api, context) {
					if (!Object.keys(args).length)
						return answered(
							ASK_USAGE +
								`\n${wait} With steer, continue only independent work until answered.\n${usage}` +
								"\nMain only: {pending:true} or {reply:{id,responses:[{selections,other?,comment?}]}}. Prompt order, exact labels. Leave human decisions in Inbox",
						);
					if (args.pending !== undefined || args.reply)
						return supervise(args, settings, api, context);
					const input = await api.memo("questions", prepare(args), context);
					const route = supervisor(settings, api.conversationId);
					if (args.delivery === "steer")
						return steer(input, api, context, route);
					return voice.wait(api.checkpoint, input.handoff, () =>
						waitForAnswer(input, api, context, route, open),
					);
				},
				cancel: (_args, api, context) => {
					voice.clear(api.checkpoint);
					return withdraw(api, context);
				},
			});
			const enabled = { grill: use.grill.value, fold: use.fold.value };
			const commands = hook(GenerationTask, {
				async beforeRequest({ messages }, api, context) {
					if (!open || open.closing || !hasCandidate(messages)) return;
					// Durable fixed this attempt's cut before hooks. Include the committed
					// instructions here too, unless recovery already included them.
					const notice = await open.durable.commit(
						(tx) => admitCommands(tx, api.conversationId, enabled, api.now()),
						context,
					);
					if (
						notice?.role !== "system" ||
						messages.some(
							(m) =>
								m.role === "system" &&
								m.timestamp === notice.timestamp &&
								m.content === notice.content,
						)
					)
						return;
					return { messages: [...messages, notice] };
				},
			});

			return {
				description: delivery,
				tools: [askTool, statusTool],
				hooks: enabled.grill || enabled.fold ? [commands] : [],
				again,
			};
		});
	});
});
