import { Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	RowList,
	RowNote,
	RowSheet,
	PolicyIcon,
	type ThingSettingsProps,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { GuardianKind, Rule } from "./contract.ts";
import { messages } from "./messages.ts";
import { ReviewerRow } from "./reviewer.tsx";
import { RuleEditor } from "./rule-editor.tsx";

export function GuardianSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof GuardianKind>) {
	const { t } = useMessages(messages);
	const { configure } = held.can;
	const rules = useWatch(configure?.rules);
	const reviewer = useWatch(configure?.reviewer);
	const [edit, setEdit] = useState<{ base: readonly Rule[]; rule?: Rule }>();
	if (!configure || !rules || reviewer === undefined) return null;
	const save = (next: Rule[], ctx: Context) =>
		configure.setRules({ rules: next }, ctx);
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
			{rules.some(({ action }) => action === "review") ? (
				<ReviewerRow
					reviewer={reviewer}
					workspace={workspace}
					{...(readOnly
						? {}
						: {
								save: (next, ctx) =>
									configure.setReviewer({ reviewer: next }, ctx),
							})}
				/>
			) : null}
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
							save={save}
							stale={rules !== edit.base}
						/>
					)}
				</RowSheet>
			) : null}
		</Stack>
	);
}
