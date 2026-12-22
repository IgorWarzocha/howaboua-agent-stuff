// Web facet of howaboua.pcc: native Pi Roam Settings panel and translations.

import { Stack, Tabs } from "@earendil-works/elanor-react";
import {
	contribute,
	defineFacet,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	BuildIcon,
	ErrorLine,
	InputRow,
	PickRow,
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
import {
	entryRenderer,
	ToolCards,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { registerExecutionCards } from "./execution-cards.tsx";
import { registerNotebook } from "./notebook-pane.tsx";
import { ToolExposureSettings } from "./tool-exposure-settings.tsx";
import {
	BindingStatusEntry,
	PccSettingsKind,
	TimeReminderEntry,
} from "./contract.ts";
import styles from "./execution.module.css";
import { messages } from "./messages.ts";
import { pccPlugin, ShellCompletion } from "./plugin.ts";
import {
	type ExecutionMode,
	type ModelScopeMode,
	normalizeModelOverrideKey,
} from "./model-scope.ts";

export default defineFacet((host, self) => {
	contribute(host, pccPlugin.id("execution-cards"), (store) => {
		const cards = store.registry(ToolCards);
		registerExecutionCards(store, (name) => cards.value?.get(name)?.value.card);
	});
	entryRenderer(self, ShellCompletion, function ShellNotice({ entry }) {
		const { t } = useMessages(messages);
		const { exitCode, output } = entry.data;
		const status =
			exitCode === null
				? t("shellLost")
				: exitCode === 0
					? t("shellFinished")
					: t("shellFailed", exitCode);
		return output ? (
			<details className={styles["shellNotice"]}>
				<summary>{status}</summary>
				<pre>{output}</pre>
			</details>
		) : (
			<span className={styles["shellNotice"]}>{status}</span>
		);
	});
	entryRenderer(
		self,
		BindingStatusEntry,
		function BindingNotice({ entry, committed }) {
			const message = committed?.model?.[0];
			return (
				<details className={styles["activity"]}>
					<summary>{entry.data.title}</summary>
					<pre>
						{typeof message?.content === "string" ? message.content : undefined}
					</pre>
				</details>
			);
		},
	);
	entryRenderer(self, TimeReminderEntry, function TimeNotice({ entry }) {
		const { t } = useMessages(messages);
		const stamp = new Date(entry.data.observedAt).toISOString();
		return (
			<time
				className={styles["activity"]}
				dateTime={stamp}
				title={stamp.slice(0, 10)}
			>
				{t("timeNotice", stamp.slice(11, 16))}
			</time>
		);
	});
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

type OverrideChoice = "on" | "off" | "remove";

function PccSettings(props: ThingSettingsProps<typeof PccSettingsKind>) {
	const { held, readOnly } = props;
	const { t } = useMessages(messages);
	// Watch values directly so inherited (read-only) settings panels still display current configuration.
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const viewImageFallback = useWatch(readable?.viewImageFallback);
	const imageDescriptionModel = useWatch(readable?.imageDescriptionModel);
	const [imageDraft, setImageDraft] = useState<string>();
	const compactGuidelines = useWatch(readable?.compactGuidelines);
	const autoReasoning = useWatch(readable?.autoReasoning);
	const timeReminderMinutes = useWatch(readable?.timeReminderMinutes);
	const modelScope = useWatch(readable?.modelScope);
	const modelOverrides = useWatch(readable?.modelOverrides);
	const executionMode = useWatch(readable?.executionMode);
	const allowShell = useWatch(readable?.allowShell);
	const action = useAction(held);
	const [draftOverride, setDraftOverride] = useState("");
	const [overrideError, setOverrideError] = useState<string | undefined>(
		undefined,
	);

	if (
		!readable ||
		viewImageFallback === undefined ||
		imageDescriptionModel === undefined ||
		compactGuidelines === undefined ||
		autoReasoning === undefined ||
		timeReminderMinutes === undefined ||
		modelScope === undefined ||
		modelOverrides === undefined ||
		executionMode === undefined ||
		allowShell === undefined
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

	return (
		<Tabs.Root defaultValue="general">
			<Stack gap="medium">
				<div className={styles["settingsTabs"]}>
					<Tabs.List aria-label={t("kindTitle")}>
						<Tabs.Tab value="general">{t("groupGeneral")}</Tabs.Tab>
						<Tabs.Tab value="tools">{t("toolExposure")}</Tabs.Tab>
						<Tabs.Tab value="overrides">{t("groupOverrides")}</Tabs.Tab>
						<Tabs.Indicator />
					</Tabs.List>
				</div>
				<Tabs.Panel value="general">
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
						<SwitchRow
							label={t("viewImageFallback")}
							description={t("viewImageFallbackLine")}
							checked={viewImageFallback}
							onChange={
								configure
									? (value) =>
											void action.run((ctx) =>
												configure.setViewImageFallback({ value }, ctx),
											)
									: undefined
							}
						/>
						{configure ? (
							<>
								<InputRow
									label={t("imageDescriptionModel")}
									value={imageDraft ?? imageDescriptionModel}
									placeholder={t("overrideAddPlaceholder")}
									onChange={setImageDraft}
									onSubmit={() =>
										void action.run(async (ctx) => {
											await configure.setImageDescriptionModel(
												{ value: imageDraft ?? imageDescriptionModel },
												ctx,
											);
											setImageDraft(undefined);
										})
									}
								/>
								<RowNote>{t("imageDescriptionHint")}</RowNote>
							</>
						) : (
							<ValueRow
								label={t("imageDescriptionModel")}
								value={imageDescriptionModel}
							/>
						)}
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
					</RowList>
				</Tabs.Panel>
				<Tabs.Panel value="tools">
					<ToolExposureSettings {...props} />
				</Tabs.Panel>
				<Tabs.Panel value="overrides">
					<Stack gap="small">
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
				</Tabs.Panel>
				<ErrorLine text={action.error} />
			</Stack>
		</Tabs.Root>
	);
}
