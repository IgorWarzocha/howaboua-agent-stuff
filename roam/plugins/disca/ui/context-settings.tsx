import { Stack } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type AgentSettings, REASONING } from "../contract.ts";
import { STAGES } from "../memory/stages.ts";
import { settingsMessages } from "../messages.ts";
import { SideModelRow } from "./side-model.tsx";

const LIMITS = [32, 48, 64, 96, 128, 200, 256, 400].map((size) => size * 1000);
const QUIET = [5, 10, 15, 20, 30, 45, 60, 120];

const tokens = (count: number) =>
	count % 1000 ? count.toLocaleString("en") : `${count / 1000}k`;
/** The usual choices, and whatever is set now. */
const choices = (
	usual: readonly number[],
	now: number,
	label: (value: number) => string,
) =>
	[...new Set([...usual, now])]
		.sort((a, b) => a - b)
		.map((value) => ({ value: String(value), label: label(value) }));

/** How much each conversation may hold, how threads think, and what they and dreams run on. */
export function ContextSettings({
	settings,
	set,
	threads: hasThreads,
	workspace,
}: {
	readonly settings: AgentSettings;
	/** Not given: read only. */
	readonly set?: ((change: Partial<AgentSettings>) => void) | undefined;
	readonly threads: boolean;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(settingsMessages);
	const { contextTokens, threads, side } = settings;
	const setThreads = (change: Partial<AgentSettings["threads"]>) =>
		set?.({ threads: { ...threads, ...change } });
	const limit = (label: string, now: number, pick: (value: number) => void) => (
		<PickRow
			label={label}
			options={choices(LIMITS, now, tokens)}
			presentation="dropdown"
			value={String(now)}
			{...(set && { onPick: (value: string) => pick(Number(value)) })}
		/>
	);
	const [save, wrapUp] = STAGES.map((stage) =>
		tokens(Math.round(contextTokens * stage.limit)),
	);
	return (
		<>
			<Stack align="stretch" gap="xxSmall">
				<RowHeading>{t("contextHeading")}</RowHeading>
				<RowList>
					{limit(t("contextMain"), contextTokens, (value) =>
						set?.({ contextTokens: value }),
					)}
				</RowList>
				<RowNote>
					{t("contextNote", save ?? "", wrapUp ?? "", tokens(contextTokens))}
				</RowNote>
			</Stack>
			{hasThreads ? (
				<Stack align="stretch" gap="xxSmall">
					<RowHeading>{t("threadsHeading")}</RowHeading>
					<RowList>
						<SwitchRow
							label={t("threadsSeparate")}
							description={t("threadsSeparateNote")}
							disabled={!set}
							checked={threads.separate}
							onChange={(separate) => setThreads({ separate })}
						/>
						{threads.separate
							? limit(t("threadsContext"), threads.contextTokens, (value) =>
									setThreads({ contextTokens: value }),
								)
							: null}
						{threads.separate ? (
							<PickRow
								label={t("threadsQuiet")}
								options={choices(QUIET, threads.quietMinutes, (value) =>
									t("minutes", value),
								)}
								presentation="dropdown"
								value={String(threads.quietMinutes)}
								{...(set && {
									onPick: (value: string) =>
										setThreads({ quietMinutes: Number(value) }),
								})}
							/>
						) : null}
					</RowList>
					{threads.separate ? <RowNote>{t("threadsNote")}</RowNote> : null}
				</Stack>
			) : null}
			<Stack align="stretch" gap="xxSmall">
				<RowHeading>
					{t(hasThreads && threads.separate ? "sideHeading" : "sideDreams")}
				</RowHeading>
				<RowList>
					<SideModelRow
						model={side.model}
						workspace={workspace}
						{...(set && {
							onPick: (model: AgentSettings["side"]["model"]) =>
								set({ side: { ...side, model } }),
						})}
					/>
					<PickRow
						label={t("sideReasoning")}
						options={[
							{ value: "same" as const, label: t("sideReasoningSame") },
							...REASONING.map((value) => ({
								value,
								label: t(`reasoning_${value}`),
							})),
						]}
						presentation="dropdown"
						value={side.reasoning ?? "same"}
						{...(set && {
							onPick: (value: (typeof REASONING)[number] | "same") =>
								set({
									side: { ...side, reasoning: value === "same" ? null : value },
								}),
						})}
					/>
				</RowList>
				<RowNote>{t("sideNote")}</RowNote>
			</Stack>
		</>
	);
}
