import { Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	RowHeading,
	RowNote,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import { NO_RULES } from "../tool-copy.ts";

/** What a person allows and forbids the bot. */
export function RulesSettings({
	rules,
	save,
	busy,
}: {
	rules: string;
	/** Not given: read only. */
	save?: ((rules: string) => void) | undefined;
	busy: boolean;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const text = draft ?? rules;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{t("rules")}</RowHeading>
			<TextArea
				aria-label={t("rules")}
				onChange={({ currentTarget }) => setDraft(currentTarget.value)}
				placeholder={NO_RULES}
				readOnly={!save}
				rows={6}
				value={text}
			/>
			<RowNote>{t("rulesNote")}</RowNote>
			{save && text !== rules ? (
				<ActionRow
					disabled={busy}
					Icon={CheckIcon}
					label={t("save")}
					onChoose={() => {
						save(text);
						setDraft(undefined);
					}}
				/>
			) : null}
		</Stack>
	);
}
