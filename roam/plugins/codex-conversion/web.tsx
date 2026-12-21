// Web facet of howaboua.pcc: native Pi Roam Settings panel and translations.

import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	BuildIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { registerExecutionCards } from "./execution-cards.tsx";
import { registerNotebook } from "./notebook-pane.tsx";
import { PccSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	type ExecutionMode,
	type ModelScopeMode,
	normalizeModelOverrideKey,
} from "./model-scope.ts";

export default defineFacet((_host, self) => {
	registerExecutionCards(self);
	registerNotebook(self);
	thingPage(self, PccSettingsKind, {
		title: messages.message("kindTitle"),
		icon: BuildIcon,
		views: [],
		configuration: true,
		settings: { component: PccSettings },
	});
	self.contribute(Translations, messages.translations);
});

const STANDARD_REMINDER_MINUTES = [0, 30, 60] as const;
const STANDARD_YIELD_MS = [5_000, 10_000, 30_000, 60_000, 120_000] as const;

type OverrideChoice = "on" | "off" | "remove";

function useDraft<T>(saved: T) {
	const [baseline, setBaseline] = useState(saved);
	const [draft, setDraft] = useState(saved);
	if (saved !== baseline) {
		setBaseline(saved);
		setDraft(saved);
	}
	return [draft, setDraft] as const;
}

function PccSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof PccSettingsKind>) {
	const { t } = useMessages(messages);
	// Watch values directly so inherited (read-only) settings panels still display current configuration.
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const applyPatch = useWatch(readable?.applyPatch);
	const guidelines = useWatch(readable?.guidelines);
	const compactGuidelines = useWatch(readable?.compactGuidelines);
	const autoReasoning = useWatch(readable?.autoReasoning);
	const timeReminderMinutes = useWatch(readable?.timeReminderMinutes);
	const modelScope = useWatch(readable?.modelScope);
	const modelOverrides = useWatch(readable?.modelOverrides);
	const viewMedia = useWatch(readable?.viewMedia);
	const blockImages = useWatch(readable?.blockImages);
	const ffmpegPath = useWatch(readable?.ffmpegPath);
	const ffprobePath = useWatch(readable?.ffprobePath);
	const executionMode = useWatch(readable?.executionMode);
	const allowShell = useWatch(readable?.allowShell);
	const yieldMs = useWatch(readable?.yieldMs);
	const action = useAction(held);
	const [draftOverride, setDraftOverride] = useState("");
	const [overrideError, setOverrideError] = useState<string | undefined>(
		undefined,
	);
	const [ffmpegDraft, setFfmpegDraft] = useDraft(ffmpegPath ?? "");
	const [ffprobeDraft, setFfprobeDraft] = useDraft(ffprobePath ?? "");

	if (
		!readable ||
		applyPatch === undefined ||
		guidelines === undefined ||
		compactGuidelines === undefined ||
		autoReasoning === undefined ||
		timeReminderMinutes === undefined ||
		modelScope === undefined ||
		modelOverrides === undefined ||
		viewMedia === undefined ||
		blockImages === undefined ||
		ffmpegPath === undefined ||
		ffprobePath === undefined ||
		executionMode === undefined ||
		allowShell === undefined ||
		yieldMs === undefined
	) {
		return null;
	}

	const executionOptions: readonly { value: ExecutionMode; label: string }[] = [
		{ value: "psychoscript-code", label: t("executionModeCode") },
		{ value: "psychoscript-notebook", label: t("executionModeNotebook") },
		{ value: "off", label: t("executionModeOff") },
	];

	const scopeOptions: readonly { value: ModelScopeMode; label: string }[] = [
		{ value: "all", label: t("modelScopeAll") },
		{ value: "automatic", label: t("modelScopeAutomatic") },
		{ value: "selected", label: t("modelScopeSelected") },
	];

	const reminderValues: number[] = STANDARD_REMINDER_MINUTES.includes(
		timeReminderMinutes as (typeof STANDARD_REMINDER_MINUTES)[number],
	)
		? [...STANDARD_REMINDER_MINUTES]
		: [...STANDARD_REMINDER_MINUTES, timeReminderMinutes].sort((a, b) => a - b);

	const reminderOptions = reminderValues.map((minutes) => ({
		value: String(minutes),
		label:
			minutes === 0
				? t("timeReminderOff")
				: t("timeReminderMinutesValue", minutes),
	}));

	const yieldValues: number[] = STANDARD_YIELD_MS.includes(
		yieldMs as (typeof STANDARD_YIELD_MS)[number],
	)
		? [...STANDARD_YIELD_MS]
		: [...STANDARD_YIELD_MS, yieldMs].sort((a, b) => a - b);

	const yieldOptions = yieldValues.map((ms) => ({
		value: String(ms),
		label:
			ms % 1000 === 0
				? t("yieldSecondsValue", ms / 1000)
				: t("yieldMsValue", ms),
	}));

	const overrideEntries = Object.entries(modelOverrides).sort(([a], [b]) =>
		a.localeCompare(b),
	);
	const overrideOptions: readonly { value: OverrideChoice; label: string }[] = [
		{ value: "on", label: t("overrideOn") },
		{ value: "off", label: t("overrideOff") },
		{ value: "remove", label: t("overrideRemove") },
	];

	const submitOverride = () => {
		if (!configure) return;
		const normalized = normalizeModelOverrideKey(draftOverride);
		if (!normalized) {
			setOverrideError(t("overrideInvalid"));
			return;
		}
		setOverrideError(undefined);
		setDraftOverride("");
		void action.run((ctx) =>
			configure.setModelOverride({ key: normalized, enabled: true }, ctx),
		);
	};

	const saveBinaries = (nextFfmpeg: string, nextFfprobe: string) => {
		if (!configure) return;
		void action.run((ctx) =>
			configure.setMediaBinaries(
				{ ffmpegPath: nextFfmpeg, ffprobePath: nextFfprobe },
				ctx,
			),
		);
	};

	return (
		<Stack gap="medium">
			<Stack gap="small">
				<RowHeading>{t("groupGeneral")}</RowHeading>
				<RowList>
					<PickRow
						description={t("executionModeLine")}
						label={t("executionMode")}
						onPick={
							configure
								? (mode) =>
										void action.run((ctx) =>
											configure.setExecutionMode({ mode }, ctx),
										)
								: undefined
						}
						options={executionOptions}
						value={executionMode}
					/>
					<PickRow
						description={t("modelScopeLine")}
						label={t("modelScope")}
						onPick={
							configure
								? (scope) =>
										void action.run((ctx) =>
											configure.setModelScope({ scope }, ctx),
										)
								: undefined
						}
						options={scopeOptions}
						value={modelScope}
					/>
					<SwitchRow
						checked={compactGuidelines}
						description={t("compactGuidelinesLine")}
						label={t("compactGuidelines")}
						onChange={
							configure
								? (enabled) =>
										void action.run((ctx) =>
											configure.setCompactGuidelines({ enabled }, ctx),
										)
								: undefined
						}
					/>
					<PickRow
						description={t("timeReminderLine")}
						label={t("timeReminder")}
						onPick={
							configure
								? (value) => {
										const minutes = Number(value);
										void action.run((ctx) =>
											configure.setTimeReminderMinutes({ minutes }, ctx),
										);
									}
								: undefined
						}
						options={reminderOptions}
						value={String(timeReminderMinutes)}
					/>
				</RowList>
			</Stack>
			<Stack gap="small">
				<RowHeading>{t("groupExecution")}</RowHeading>
				<RowList>
					<SwitchRow
						checked={allowShell}
						description={t("allowShellLine")}
						label={t("allowShell")}
						onChange={
							configure
								? (enabled) =>
										void action.run((ctx) =>
											configure.setAllowShell({ enabled }, ctx),
										)
								: undefined
						}
					/>
					<PickRow
						description={t("yieldMsLine")}
						label={t("yieldMs")}
						onPick={
							configure
								? (value) => {
										const ms = Number(value);
										void action.run((ctx) =>
											configure.setYieldMs({ yieldMs: ms }, ctx),
										);
									}
								: undefined
						}
						options={yieldOptions}
						value={String(yieldMs)}
					/>
				</RowList>
			</Stack>
			<Stack gap="small">
				<RowHeading>{t("groupTools")}</RowHeading>
				<RowList>
					<SwitchRow
						checked={applyPatch}
						description={t("applyPatchLine")}
						label={t("applyPatch")}
						onChange={
							configure
								? (enabled) =>
										void action.run((ctx) =>
											configure.setApplyPatch({ enabled }, ctx),
										)
								: undefined
						}
					/>
					<SwitchRow
						checked={guidelines}
						description={t("guidelinesLine")}
						label={t("guidelines")}
						onChange={
							configure
								? (enabled) =>
										void action.run((ctx) =>
											configure.setGuidelines({ enabled }, ctx),
										)
								: undefined
						}
					/>
					<SwitchRow
						checked={autoReasoning}
						description={t("autoReasoningLine")}
						label={t("autoReasoning")}
						onChange={
							configure
								? (enabled) =>
										void action.run((ctx) =>
											configure.setAutoReasoning({ enabled }, ctx),
										)
								: undefined
						}
					/>
					<SwitchRow
						checked={viewMedia}
						description={t("viewMediaLine")}
						label={t("viewMedia")}
						onChange={
							configure
								? (enabled) =>
										void action.run((ctx) =>
											configure.setViewMedia({ enabled }, ctx),
										)
								: undefined
						}
					/>
				</RowList>
			</Stack>
			<Stack gap="small">
				<RowHeading>{t("groupMedia")}</RowHeading>
				<RowList>
					<SwitchRow
						checked={blockImages}
						description={t("blockImagesLine")}
						label={t("blockImages")}
						onChange={
							configure
								? (blocked) =>
										void action.run((ctx) =>
											configure.setBlockImages({ blocked }, ctx),
										)
								: undefined
						}
					/>
					{configure ? (
						<InputRow
							description={t("ffmpegPathLine")}
							label={t("ffmpegPath")}
							onChange={setFfmpegDraft}
							onSubmit={() => saveBinaries(ffmpegDraft, ffprobePath)}
							placeholder={t("defaultBinary")}
							value={ffmpegDraft}
						/>
					) : (
						<ValueRow
							description={t("ffmpegPathLine")}
							label={t("ffmpegPath")}
							value={ffmpegPath || t("defaultBinary")}
						/>
					)}
					{configure ? (
						<InputRow
							description={t("ffprobePathLine")}
							label={t("ffprobePath")}
							onChange={setFfprobeDraft}
							onSubmit={() => saveBinaries(ffmpegPath, ffprobeDraft)}
							placeholder={t("defaultBinary")}
							value={ffprobeDraft}
						/>
					) : (
						<ValueRow
							description={t("ffprobePathLine")}
							label={t("ffprobePath")}
							value={ffprobePath || t("defaultBinary")}
						/>
					)}
				</RowList>
			</Stack>
			<Stack gap="small">
				<RowHeading>{t("groupOverrides")}</RowHeading>
				<RowNote>{t("overridesNote")}</RowNote>
				<RowList>
					{overrideEntries.map(([key, enabled]) =>
						configure ? (
							<PickRow
								key={key}
								label={key}
								onPick={(choice) => {
									const next = choice === "remove" ? null : choice === "on";
									void action.run((ctx) =>
										configure.setModelOverride({ key, enabled: next }, ctx),
									);
								}}
								options={overrideOptions}
								value={enabled ? "on" : "off"}
							/>
						) : (
							<ValueRow
								key={key}
								label={key}
								value={enabled ? t("overrideOn") : t("overrideOff")}
							/>
						),
					)}
					{configure ? (
						<InputRow
							label={t("overrideAdd")}
							onChange={(value) => {
								setDraftOverride(value);
								if (overrideError) setOverrideError(undefined);
							}}
							onSubmit={submitOverride}
							placeholder={t("overrideAddPlaceholder")}
							value={draftOverride}
						/>
					) : null}
				</RowList>
				<ErrorLine text={overrideError} />
			</Stack>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
