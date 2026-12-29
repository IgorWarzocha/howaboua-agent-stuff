import { Stack } from "@earendil-works/elanor-react";
import type { Context, InputOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	ErrorLine,
	type MakeProps,
	PolicyIcon,
	RowList,
	RowNote,
	RowSheet,
	type ThingSettingsProps,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	checkPattern,
	type GuardianKind,
	type Reviewer,
	type Rule,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { ReviewerRow } from "./reviewer.tsx";
import { RuleEditor } from "./rule-editor.tsx";

function isValidPattern(pattern: string): boolean {
	try {
		new RegExp(pattern);
		return true;
	} catch {
		return false;
	}
}

export function GuardianMake({
	blocked,
	onState,
	prefill,
	workspace,
}: MakeProps<InputOf<typeof GuardianKind>>) {
	const { t } = useMessages(messages);
	const [rules, setRules] = useState<Rule[]>(() =>
		(prefill?.rules ?? []).map((rule) => ({
			id: rule.id?.trim() || crypto.randomUUID(),
			tool: rule.tool.trim(),
			pattern: rule.pattern,
			action: rule.action,
		})),
	);
	const [reviewer, setReviewer] = useState<Reviewer>(
		() => prefill?.reviewer ?? null,
	);
	const invalid = rules.some((rule) => !isValidPattern(rule.pattern));
	const badPattern = t("badPattern");
	useMakeState(
		onState,
		() =>
			invalid
				? { kind: "missing", line: badPattern }
				: { kind: "ready", input: { rules, reviewer } },
		[invalid, badPattern, rules, reviewer],
	);
	return (
		<GuardianFields
			error={invalid ? badPattern : undefined}
			readOnly={blocked}
			reviewer={reviewer}
			rules={rules}
			saveReviewer={async (next) => {
				setReviewer(next);
			}}
			saveRules={async (next) => {
				for (const { pattern } of next) checkPattern(pattern);
				setRules(next);
			}}
			workspace={workspace}
		/>
	);
}

export function GuardianSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof GuardianKind>) {
	const { configure } = held.can;
	const rules = useWatch(configure?.rules);
	const reviewer = useWatch(configure?.reviewer);
	if (!configure || !rules || reviewer === undefined) return null;
	return (
		<GuardianFields
			readOnly={readOnly}
			reviewer={reviewer}
			rules={rules}
			saveReviewer={(next, ctx) =>
				configure.setReviewer({ reviewer: next }, ctx)
			}
			saveRules={(next, ctx) => configure.setRules({ rules: next }, ctx)}
			workspace={workspace}
		/>
	);
}

function GuardianFields({
	error,
	readOnly,
	reviewer,
	rules,
	saveReviewer,
	saveRules,
	workspace,
}: {
	readonly error?: string | undefined;
	readonly readOnly?: boolean | undefined;
	readonly reviewer: Reviewer;
	readonly rules: readonly Rule[];
	readonly saveReviewer: (reviewer: Reviewer, ctx: Context) => Promise<unknown>;
	readonly saveRules: (rules: Rule[], ctx: Context) => Promise<unknown>;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const [edit, setEdit] = useState<{ base: readonly Rule[]; rule?: Rule }>();
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowNote>{t(rules.length > 0 ? "intro" : "empty")}</RowNote>
			<RowList>
				{rules.map((rule) => (
					<ValueRow
						description={rule.pattern || t("anything")}
						key={rule.id}
						label={rule.tool || t("shell")}
						value={t(rule.action)}
						{...(readOnly
							? {}
							: { onChoose: () => setEdit({ base: rules, rule }) })}
					/>
				))}
				{readOnly ? null : (
					<ActionRow
						Icon={AddIcon}
						label={t("add")}
						onChoose={() => setEdit({ base: rules })}
					/>
				)}
			</RowList>
			{rules.some(({ action }) => action === "review") || reviewer !== null ? (
				<ReviewerRow
					reviewer={reviewer}
					workspace={workspace}
					{...(readOnly ? {} : { save: saveReviewer })}
				/>
			) : null}
			{error !== undefined ? <ErrorLine text={error} /> : null}
			{edit && !readOnly ? (
				<RowSheet
					Icon={PolicyIcon}
					line={null}
					onClose={() => setEdit(undefined)}
					title={t(edit.rule ? "edit" : "add")}
				>
					{({ close }) => (
						<RuleEditor
							close={close}
							rule={edit.rule}
							rules={rules}
							save={saveRules}
							stale={rules !== edit.base}
						/>
					)}
				</RowSheet>
			) : null}
		</Stack>
	);
}
