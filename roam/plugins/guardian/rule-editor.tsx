import { Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	DeleteIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Rule } from "./contract.ts";
import { messages } from "./messages.ts";

const ACTIONS = ["ask", "review", "block"] as const;

export function RuleEditor({
	close,
	rule,
	rules,
	save,
	stale,
}: {
	readonly close: () => void;
	readonly rule: Rule | undefined;
	readonly rules: readonly Rule[];
	readonly save: (rules: Rule[], ctx: Context) => Promise<unknown>;
	/** The rules changed since the sheet opened. */
	readonly stale: boolean;
}) {
	const { t } = useMessages(messages);
	const run = useAction();
	const [scope, setScope] = useState<"shell" | "tool">(
		rule?.tool ? "tool" : "shell",
	);
	const [tool, setTool] = useState(rule?.tool ?? "");
	const [pattern, setPattern] = useState(rule?.pattern ?? "");
	const [action, setAction] = useState<Rule["action"]>(rule?.action ?? "ask");
	const submit = async (next: Rule[]) => {
		const result = await run.run((ctx) => save(next, ctx));
		if (result.kind === "done") close();
	};
	const keep = () => {
		const next: Rule = {
			id: rule?.id ?? crypto.randomUUID(),
			tool: scope === "shell" ? "" : tool.trim(),
			pattern,
			action,
		};
		return submit(
			rule
				? rules.map((old) => (old.id === rule.id ? next : old))
				: [...rules, next],
		);
	};
	const error = stale ? t("stale") : run.error;
	return (
		<Stack align="stretch" gap="small">
			<RowList>
				<PickRow
					label={t("appliesTo")}
					onPick={setScope}
					options={(["shell", "tool"] as const).map((value) => ({
						value,
						label: t(value),
					}))}
					presentation="dropdown"
					value={scope}
				/>
				{scope === "tool" ? (
					<InputRow label={t("toolName")} onChange={setTool} value={tool} />
				) : null}
				<InputRow
					label={t("pattern")}
					onChange={setPattern}
					placeholder={scope === "shell" ? "git push|rm -rf" : ""}
					value={pattern}
				/>
				<PickRow
					label={t("action")}
					onPick={setAction}
					options={ACTIONS.map((value) => ({ value, label: t(value) }))}
					presentation="dropdown"
					value={action}
				/>
			</RowList>
			<RowNote>
				{[
					...(scope === "tool" ? [t("toolNameNote")] : []),
					t("patternNote"),
				].join(" ")}
			</RowNote>
			{error === undefined ? null : <ErrorLine text={error} />}
			<RowList>
				<ActionRow
					disabled={run.pending || stale || (scope === "tool" && !tool.trim())}
					Icon={CheckIcon}
					label={t("save")}
					onChoose={() => void keep()}
				/>
				{rule ? (
					<ActionRow
						danger
						disabled={run.pending || stale}
						Icon={DeleteIcon}
						label={t("remove")}
						onChoose={() =>
							void submit(rules.filter((old) => old.id !== rule.id))
						}
					/>
				) : null}
			</RowList>
		</Stack>
	);
}
