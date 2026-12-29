import { Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	CloseIcon,
	EditIcon,
	UndoIcon,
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
import { HoursRows } from "./hours.tsx";
import styles from "./bots.module.css";

const LIMITS = [32, 48, 64, 96, 128, 200, 256, 400].map((size) => size * 1000);

/** When a bot wakes up, what it does with quiet time, and how much its window may hold. */
export function RestSettings({
	rest,
	delegated,
	save,
	busy,
}: {
	rest: Rest;
	delegated: boolean;
	/** Not given: read only. */
	save?: ((rest: Rest) => void) | undefined;
	busy: boolean;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const custom = !!rest.prompt.trim();
	const prompt = custom ? rest.prompt : AWAY;
	const limits = [...new Set([...LIMITS, rest.freshAt])].sort((a, b) => a - b);
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowList>
				<SwitchRow
					checked={rest.wakes}
					disabled={!save}
					label={<span className={styles["wrap"]}>{t("wakesUp")}</span>}
					onChange={(wakes) => save?.({ ...rest, wakes })}
				/>
				{rest.wakes ? (
					<HoursRows
						hours={rest.hours}
						save={save && ((hours) => save({ ...rest, hours }))}
					/>
				) : null}
			</RowList>
			{delegated ? null : (
				<>
					<RowHeading>{t("rest")}</RowHeading>
					<RowNote>{t("restNote")}</RowNote>
					<RowList>
						<SwitchRow
							checked={rest.away}
							description={t("awayNote")}
							disabled={!save}
							label={<span className={styles["wrap"]}>{t("away")}</span>}
							onChange={(away) => save?.({ ...rest, away })}
						/>
					</RowList>
					{rest.away ? (
						<>
							{draft === undefined || !save ? (
								<details className={styles["instructions"]}>
									<summary>
										{t(custom ? "customReview" : "defaultReview")}
									</summary>
									<div>{prompt}</div>
								</details>
							) : (
								<>
									<RowHeading>{t("customReview")}</RowHeading>
									<TextArea
										aria-label={t("customReview")}
										maxLength={8000}
										rows={7}
										value={draft}
										readOnly={busy}
										onChange={({ currentTarget }) =>
											setDraft(currentTarget.value)
										}
									/>
								</>
							)}
							{save ? (
								<RowList>
									{draft === undefined ? (
										<ActionRow
											Icon={EditIcon}
											disabled={busy}
											label={t("editReview")}
											onChoose={() => setDraft(prompt)}
										/>
									) : (
										<>
											<ActionRow
												disabled={busy || !draft.trim() || draft === prompt}
												Icon={CheckIcon}
												label={t("save")}
												onChoose={() => {
													save({ ...rest, prompt: draft });
													setDraft(undefined);
												}}
											/>
											<ActionRow
												disabled={busy}
												Icon={CloseIcon}
												label={t("cancel")}
												onChoose={() => setDraft(undefined)}
											/>
										</>
									)}
									{custom && draft === undefined ? (
										<ActionRow
											Icon={UndoIcon}
											label={t("resetDefault")}
											disabled={busy}
											onChoose={() => save({ ...rest, prompt: "" })}
										/>
									) : null}
								</RowList>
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
				</>
			)}
		</Stack>
	);
}
