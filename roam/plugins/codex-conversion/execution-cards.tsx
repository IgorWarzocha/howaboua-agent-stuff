import { agentTool, idOf, type FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	useMessages,
	useThings,
	useThing,
	useWatch,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	toolCard,
	ToolCards,
	type ToolCall,
	type ToolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { PccSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./execution.module.css";
import {
	object,
	arg,
	patchLine,
	callsOf,
	cellOutput,
	subjectLine,
	failedCall,
} from "./execution-display.ts";

function description(call: ToolCall) {
	const details = object(call.details);
	if (details?.yielded) return messages.message("cellRunning");
	if (call.status === "error") return;
	const calls = callsOf(call);
	const first = calls[0];
	if (first?.name === "write_stdin")
		return messages.message(first.terminate ? "shellStop" : "shell");
	if (first?.name === "exec_command" && !first.cmd)
		return messages.message("shell");
	if (first) return subjectLine(first);
	if (typeof details?.notebook === "string") return details.notebook;
	return undefined;
}

const activity: ToolCard = {
	description,
	hasResult: (call) =>
		Boolean(
			object(call.details)?.yielded ||
			callsOf(call).length ||
			cellOutput(call).trim() ||
			arg(call, "code"),
		),
	result: Activity,
};

// Roam's default image step omits accompanying text for successful calls.
function mixedOutput(call: ToolCall) {
	return (
		call.status === "done" &&
		call.images.length > 0 &&
		cellOutput(call).trim() !== ""
	);
}

export function registerExecutionCards(self: FacetSelf) {
	toolCard(self, "exec", {
		...activity,
		summary: (count, place) => ({
			message: messages.message("ranCells", count, place),
			count,
		}),
		describe: () => ({ kind: "script", verb: messages.message("ranCell") }),
		running: () => ({ kind: "script", verb: messages.message("runningCell") }),
		input: (call) => ({
			code: arg(call, "code"),
			language:
				object(call.details)?.notebook || arg(call, "notebook")
					? "typescript"
					: "javascript",
		}),
	});
	toolCard(self, "wait", {
		...activity,
		summary: (count, place) => ({
			message: messages.message("waits", count, place),
			count,
		}),
		describe: (call) => ({
			kind: "script",
			verb: messages.message(
				call.args.kind === "object" && call.args.value.terminate
					? "stopCell"
					: "waited",
			),
		}),
		running: (call) => ({
			kind: "script",
			verb: messages.message(
				call.args.kind === "object" && call.args.value.terminate
					? "stoppingCell"
					: "waiting",
			),
		}),
		input: () => null,
	});
	toolCard(self, "notebook", {
		summary: (count, place) => ({
			message: messages.message("notebooks", count, place),
			count,
		}),
		describe: (call) => ({
			kind: "script",
			verb: messages.message("notebook"),
			object: [arg(call, "action"), arg(call, "name")]
				.filter(Boolean)
				.join(" "),
		}),
		input: () => null,
	});
	toolCard(self, agentTool(PccSettingsKind.name, "apply_patch"), {
		describe: () => ({ kind: "edit", verb: messages.message("patch") }),
		running: () => ({ kind: "edit", verb: messages.message("patching") }),
		description: (call) => patchLine(object(call.details)),
		input: (call) => ({ code: arg(call, "input"), language: "diff" }),
	});
}

// Leave source, output, images, errors and the step clock to Roam. Nested
// results use the registered card's subject, never the tool's raw arguments.
function Activity({ call, inline }: { call: ToolCall; inline: boolean }) {
	const { t } = useMessages(messages);
	const listed = useThings(call.session, { kind: PccSettingsKind });
	const row = listed.kind === "ready" ? listed.rows.at(-1) : undefined;
	const settings = useThing(
		PccSettingsKind,
		call.session,
		row && idOf(PccSettingsKind, row),
		[] as const,
	);
	const display =
		settings.kind === "ready" ? settings.held.can.display : undefined;
	const mode = useWatch(display?.toolDetails) ?? "compact";
	const rename = useWatch(display?.toolRenaming) ?? true;
	const cards = useRegistry(ToolCards);
	const calls = callsOf(call);
	const details = object(call.details);
	const omitted = details?.omitted;
	const failures = calls.filter(failedCall).length;
	const rows = calls.map((entry, index) => {
		const name = String(entry.name);
		const subject = object(entry.subject);
		const card = cards?.get(name)?.value.card;
		const nested: ToolCall = {
			name,
			session: call.session,
			toolCall: call.toolCall + "/c" + index,
			status: entry.failed ? "error" : "done",
			args: { kind: "cut", text: "" },
			...(typeof entry.durationMs === "number"
				? { durationMs: entry.durationMs }
				: {}),
			subject: subject ?? null,
			images: [],
			diagnostics: [],
			output: "",
		};
		const item =
			card?.standalone === true ||
			(typeof card?.standalone === "function" && card.standalone(nested.args));
		const Result = item ? card?.item : card?.result;
		// Web's compact result already identifies the sources. Keep the timing in Steps.
		if (
			inline &&
			name === "howaboua__web__settings__run" &&
			!entry.failed &&
			Result &&
			card?.hasResult?.(nested)
		) {
			return <Result key={nested.toolCall} call={nested} inline={inline} />;
		}
		const title =
			name === "write_stdin"
				? t(entry.terminate ? "shellStop" : "shell")
				: name === "exec_command" && (!rename || !entry.cmd)
					? t("shell")
					: subjectLine(entry, rename);
		const state = entry.failed
			? t("failed")
			: typeof entry.exitCode === "number"
				? t("exit", entry.exitCode)
				: typeof entry.sessionId === "number" && name === "exec_command"
					? t("shellRunning")
					: undefined;
		const patch = object(subject?.patch);
		return (
			<div key={nested.toolCall}>
				<div className={styles.line}>
					<code title={title}>{title}</code>
					{state && <span data-failed={failedCall(entry)}>{state}</span>}
					{nested.durationMs !== undefined && (
						<span>
							{nested.durationMs < 1000
								? nested.durationMs + " ms"
								: (nested.durationMs / 1000).toFixed(1) + " s"}
						</span>
					)}
				</div>
				{patch?.exact === false && t("incomplete")}
				{(!inline || mode === "preview") &&
				subject &&
				!entry.failed &&
				Result &&
				Result !== Activity &&
				(item || card?.hasResult?.(nested) !== false) ? (
					<Result call={nested} inline={inline} />
				) : null}
			</div>
		);
	});
	return (
		<div className={styles.activity}>
			{details?.yielded ? <div>{t("cellRunning")}</div> : null}
			{inline && mode === "preview" && arg(call, "code") ? (
				<pre>{arg(call, "code").slice(0, 800)}</pre>
			) : null}
			{rows.length > 3 ? (
				<details>
					<summary>{t("calls", rows.length, failures)}</summary>
					{rows}
				</details>
			) : (
				rows
			)}
			{typeof omitted === "number" && omitted > 0 ? t("more", omitted) : null}
			{inline && mode !== "minimal" && cellOutput(call).trim() ? (
				<pre>{cellOutput(call).slice(0, 320)}</pre>
			) : null}
			{mixedOutput(call) ? (
				<details>
					<summary>{t("output")}</summary>
					<pre>{cellOutput(call)}</pre>
				</details>
			) : null}
		</div>
	);
}
