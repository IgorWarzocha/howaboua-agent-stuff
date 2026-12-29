import { Button, CodeSnippet, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	InputRow,
	PolicyIcon,
	type RequestFormProps,
	RowList,
	RowNote,
	RowSheet,
	useAction,
	useMessages,
	useThing,
	useWatch,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	type ApprovalRequest,
	checkPattern,
	GuardianKind,
	type Rule,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { runsShell } from "./shared/rules.ts";

type Input = Static<typeof ApprovalRequest.input>;
type Answer = Static<typeof ApprovalRequest.answer>;
type Props = RequestFormProps<Input, Answer>;
type OwningRule = NonNullable<Input["rule"]>;

const THING_FIELDS = ["name"] as const;
const PLACE_FIELDS = ["info"] as const;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function suggestedRuleTarget(
	input: Input,
	rule: OwningRule,
): {
	readonly tool: string;
	readonly pattern: string;
} {
	if (rule.matchedSubject === "semantic" && input.actionName) {
		const raw = input.target || input.call;
		return {
			tool: input.actionName,
			pattern: raw ? `^${escapeRegExp(raw)}$` : "",
		};
	}
	return {
		tool: runsShell(input.tool) ? "" : input.tool,
		pattern: input.call ? `^${escapeRegExp(input.call)}$` : "",
	};
}

export function ApprovalTitle({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	if (input.summary) return input.summary;
	return runsShell(input.tool) ? t("runCommand") : t("run", input.tool);
}

export function ApprovalForm({
	answer,
	canAnswer,
	failed,
	input,
	pending,
}: Props) {
	const { t } = useMessages(messages);
	const canAllowSession = input.rule?.action === "ask";
	return (
		<Stack align="stretch" gap="medium">
			{input.summary ? (
				<>
					<Text>{input.summary}</Text>
					<details>
						<summary>{t("details")}</summary>
						<CodeSnippet>{input.call}</CodeSnippet>
					</details>
				</>
			) : (
				<CodeSnippet>{input.call}</CodeSnippet>
			)}
			{input.because ? <Text>{input.because}</Text> : null}
			{failed ? <ErrorLine text={t("answerFailed")} /> : null}
			{canAnswer ? (
				<Stack align="stretch" gap="small">
					<Stack direction="row" gap="small">
						<Button
							disabled={pending}
							hierarchy="tertiary"
							onClick={() => void answer({ allow: false, scope: "once" })}
						>
							{t("no")}
						</Button>
						<Button
							onClick={() => void answer({ allow: true, scope: "once" })}
							pending={pending}
						>
							{t("yes")}
						</Button>
						{canAllowSession ? (
							<Button
								disabled={pending}
								hierarchy="secondary"
								onClick={() => void answer({ allow: true, scope: "session" })}
							>
								{t("allowSession")}
							</Button>
						) : null}
						{input.rule ? (
							<SaveRuleAction
								answer={answer}
								input={input}
								pending={pending}
								rule={input.rule}
							/>
						) : null}
					</Stack>
				</Stack>
			) : null}
		</Stack>
	);
}

function SaveRuleAction({
	answer,
	input,
	pending,
	rule,
}: {
	readonly answer: Props["answer"];
	readonly input: Input;
	readonly pending: boolean;
	readonly rule: OwningRule;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const held = useThing(GuardianKind, rule.workspace, rule.thing, THING_FIELDS);
	const place = useWorkspace(rule.workspace, PLACE_FIELDS);
	const configure = held.kind === "ready" ? held.held.can.configure : undefined;
	const existing = useWatch(configure?.rules);
	const action = useAction(configure);
	const suggested = suggestedRuleTarget(input, rule);
	const [pattern, setPattern] = useState(suggested.pattern);

	if (!configure || !existing) return null;

	const placeName = place.kind === "ready" ? place.held.data.info.name : "";
	const thingName =
		held.kind === "ready" ? held.held.data.name : t("kindTitle");
	const targetLabel = placeName ? `${placeName} · ${thingName}` : thingName;

	const saveAndAllow = async (close: () => void) => {
		const res = await action.run(async (ctx) => {
			checkPattern(pattern);
			const duplicate = existing.some(
				(item) =>
					item.action === "allow" &&
					item.tool === suggested.tool &&
					item.pattern === pattern,
			);
			if (!duplicate) {
				const next: Rule = {
					id: crypto.randomUUID(),
					tool: suggested.tool,
					pattern,
					action: "allow",
				};
				await configure.setRules({ rules: [...existing, next] }, ctx);
			}
		});
		if (res.kind !== "done") return;
		close();
		await answer({ allow: true, scope: "once" });
	};

	return (
		<>
			<Button
				disabled={pending || action.pending}
				hierarchy="secondary"
				onClick={() => {
					setPattern(suggested.pattern);
					setOpen(true);
				}}
			>
				{t("saveRule")}
			</Button>
			{open ? (
				<RowSheet
					Icon={PolicyIcon}
					line={targetLabel}
					onClose={() => setOpen(false)}
					title={t("saveRuleTitle")}
				>
					{({ close }) => (
						<Stack align="stretch" gap="small">
							<RowNote>{t("saveRuleTarget", targetLabel)}</RowNote>
							<RowList>
								<ValueRow
									label={t("appliesTo")}
									value={suggested.tool || t("shell")}
								/>
								<InputRow
									label={t("pattern")}
									onChange={setPattern}
									value={pattern}
								/>
							</RowList>
							{action.error !== undefined ? (
								<ErrorLine text={action.error} />
							) : null}
							<RowList>
								<ActionRow
									disabled={action.pending || pending}
									Icon={CheckIcon}
									label={t("saveRuleConfirm")}
									onChoose={() => void saveAndAllow(close)}
								/>
							</RowList>
						</Stack>
					)}
				</RowSheet>
			) : null}
		</>
	);
}
