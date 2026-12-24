import { Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Rest } from "../contract.ts";
import { messages } from "../messages.ts";
import { AWAY } from "../tool-copy.ts";

const LIMITS = [32, 48, 64, 96, 128, 200, 256, 400].map((size) => size * 1000);

/** What a bot does with quiet time, and how much its window may hold. */
export function RestSettings({
	rest,
	save,
	busy,
}: {
	rest: Rest;
	/** Not given: read only. */
	save?: ((rest: Rest) => void) | undefined;
	busy: boolean;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const prompt = draft ?? rest.prompt;
	const limits = [...new Set([...LIMITS, rest.freshAt])].sort((a, b) => a - b);
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{t("rest")}</RowHeading>
			<RowNote>{t("restNote")}</RowNote>
			<RowList>
				<SwitchRow
					checked={rest.away}
					description={t("awayNote")}
					disabled={!save}
					label={t("away")}
					onChange={(away) => save?.({ ...rest, away })}
				/>
			</RowList>
			{rest.away ? (
				<>
					<TextArea
						aria-label={t("awayPrompt")}
						onChange={({ currentTarget }) => setDraft(currentTarget.value)}
						placeholder={AWAY}
						readOnly={!save}
						rows={8}
						value={prompt}
					/>
					<RowNote>{t("awayPromptNote")}</RowNote>
					{save && prompt !== rest.prompt ? (
						<ActionRow
							disabled={busy}
							Icon={CheckIcon}
							label={t("save")}
							onChoose={() => {
								save({ ...rest, prompt });
								setDraft(undefined);
							}}
						/>
					) : null}
				</>
			) : null}
			<RowList>
				<PickRow
					label={t("freshAt")}
					options={limits.map((value) => ({
						value: String(value),
						label: `${value / 1000}k`,
					}))}
					presentation="dropdown"
					value={String(rest.freshAt)}
					{...(save && {
						onPick: (value: string) =>
							save({ ...rest, freshAt: Number(value) }),
					})}
				/>
			</RowList>
			<RowNote>{t("freshAtNote")}</RowNote>
		</Stack>
	);
}
