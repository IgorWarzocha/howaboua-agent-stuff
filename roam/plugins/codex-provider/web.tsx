// Web facet of howaboua.openai-responses (Howaboua Codex): native `pi.auth` SignInForm, Settings panel, and translations.

import { Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type InputOf,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	BoltIcon,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import {
	ModelsRow,
	PromptCacheSettings,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type {
	CodexVerbosity,
	FastTier,
	ResponsesMode,
	VerbosityScope,
} from "./contract.ts";
import { OpenAIResponsesKind } from "./contract.ts";
import { usagePane } from "./usage-pane.tsx";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { QuotaSettings } from "./quota-web.tsx";
import { registerDiagnostics } from "./diagnostic-web.tsx";
import { persistentControl } from "./persistent-web.tsx";
import { messages } from "./messages.ts";

const FLOW = flowOf(OpenAIResponsesKind);
const PROVIDER_NAME = "Howaboua Codex";

export default defineFacet((_host, self) => {
	registerDiagnostics(self);
	persistentControl(self);
	self.contribute(SessionParts, [usagePane]);
	thingPage(self, OpenAIResponsesKind, {
		title: messages.message("kindTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		make: { component: ResponsesMake },
		settings: { component: ResponsesSettings },
	});
	self.contribute(Translations, messages.translations);
});

function ResponsesMake({
	onState,
	blocked,
}: MakeProps<InputOf<typeof OpenAIResponsesKind>>) {
	const { t } = useMessages(messages);
	const [done, setDone] = useState<AttemptId | undefined>(undefined);
	useMakeState(
		onState,
		() =>
			done === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt: done } },
		[done, t],
	);
	return (
		<div inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={FLOW}
					name={PROVIDER_NAME}
					onDone={setDone}
					onUndone={() => setDone(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

function ResponsesSettings({
	thing,
	held,
	readOnly,
}: ThingSettingsProps<typeof OpenAIResponsesKind>) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const manage = readOnly ? undefined : held.can.manage;
	const readableEdit = held.can.edit;
	const edit = readOnly ? undefined : readableEdit;
	const info = useWatch(read?.info);
	const models = useWatch(read?.models);
	const mode = useWatch(readableEdit?.mode);
	const subagentHeaders = useWatch(readableEdit?.subagentHeaders);
	const options = useWatch(readableEdit?.options);
	const promptCache = useWatch(read?.promptCache);
	const action = useAction(held);

	if (!info) return null;
	const direct = mode === "direct";
	const codexLike =
		mode === "codex" || (direct && options?.codexFeatures === true);

	const modeOptions: readonly { value: ResponsesMode; label: string }[] = [
		{ value: "codex", label: t("modeCodex") },
		{ value: "direct", label: t("modeDirect") },
	];
	const verbosityOptions: readonly { value: CodexVerbosity; label: string }[] =
		[
			{ value: "low", label: t("verbosityLow") },
			{ value: "medium", label: t("verbosityMedium") },
			{ value: "high", label: t("verbosityHigh") },
		];
	const scopeOptions: readonly { value: VerbosityScope; label: string }[] = [
		{ value: "automatic", label: t("scopeAutomatic") },
		{ value: "all", label: t("scopeAll") },
		{ value: "selected", label: t("scopeSelected") },
	];
	const fastOptions: readonly { value: FastTier; label: string }[] = [
		{ value: "off", label: t("fastOff") },
		{ value: "priority", label: t("fastPriority") },
		{ value: "ultrafast", label: t("fastUltrafast") },
	];

	return (
		<Stack gap="small">
			<RowList>
				{mode !== undefined ? (
					<PickRow
						label={t("mode")}
						onPick={
							edit
								? (next) =>
										void action.run((ctx) => edit.setMode({ mode: next }, ctx))
								: undefined
						}
						options={modeOptions}
						pending={action.pending}
						presentation="dropdown"
						value={mode}
					/>
				) : null}
				<ValueRow
					label={t("signInAgainAction")}
					value={info.status === "signedIn" ? t("signedIn") : t("signInAgain")}
				/>
				{models ? (
					<ModelsRow models={models.rows} providerName={info.providerName} />
				) : null}
				{codexLike && subagentHeaders !== undefined ? (
					<SwitchRow
						checked={subagentHeaders}
						description={t("subagentHeadersLine")}
						label={t("subagentHeaders")}
						onChange={
							edit
								? (enabled) =>
										void action.run((ctx) =>
											edit.setSubagentHeaders({ enabled }, ctx),
										)
								: undefined
						}
					/>
				) : null}
			</RowList>
			{mode === "codex" &&
			info.method === "oauth" &&
			info.status === "signedIn" ? (
				<QuotaSettings held={held} readOnly={readOnly} />
			) : null}
			{options ? (
				<>
					<RowHeading>{t("openaiControls")}</RowHeading>
					<RowList>
						<PickRow
							label={t("diagnostics")}
							options={
								[
									{ value: "off", label: t("fastOff") },
									{ value: "status", label: t("status") },
									{ value: "status-and-log", label: t("statusLog") },
								] as const
							}
							value={options.cacheDiagnostics}
							pending={action.pending}
							presentation="dropdown"
							onPick={
								edit
									? (level) =>
											void action.run((ctx) =>
												edit.setDiagnostics({ level }, ctx),
											)
									: undefined
							}
						/>
						{mode === "codex" ? (
							<SwitchRow
								checked={options.daybreak}
								description={t("daybreakLine")}
								label={t("daybreak")}
								onChange={
									edit
										? (enabled) =>
												void action.run((ctx) =>
													edit.setDaybreak({ enabled }, ctx),
												)
										: undefined
								}
							/>
						) : null}
						<PickRow
							description={t("verbosityLine")}
							label={t("verbosity")}
							onPick={
								edit
									? (verbosity) =>
											void action.run((ctx) =>
												edit.setVerbosity({ verbosity }, ctx),
											)
									: undefined
							}
							options={verbosityOptions}
							pending={action.pending}
							presentation="dropdown"
							value={options.verbosity}
						/>
						{direct && !options.codexFeatures ? (
							<PickRow
								description={t("verbosityScopeLine")}
								label={t("verbosityScope")}
								onPick={
									edit
										? (scope) =>
												void action.run((ctx) =>
													edit.setVerbosityScope({ scope }, ctx),
												)
										: undefined
								}
								options={scopeOptions}
								pending={action.pending}
								presentation="dropdown"
								value={options.verbosityScope}
							/>
						) : null}
						{direct ? (
							<SwitchRow
								checked={options.codexFeatures}
								description={t("codexFeaturesLine")}
								label={t("codexFeatures")}
								onChange={
									edit
										? (enabled) =>
												void action.run((ctx) =>
													edit.setCodexFeatures({ enabled }, ctx),
												)
										: undefined
								}
							/>
						) : null}
						{direct && options.codexFeatures ? (
							<SwitchRow
								checked={options.proxyResponsesLite}
								description={t("proxyResponsesLiteLine")}
								label={t("proxyResponsesLite")}
								onChange={
									edit
										? (enabled) =>
												void action.run((ctx) =>
													edit.setProxyResponsesLite({ enabled }, ctx),
												)
										: undefined
								}
							/>
						) : null}
					</RowList>
					{codexLike ? (
						<>
							<RowHeading>{t("fastMode")}</RowHeading>
							<RowList>
								<PickRow
									description={t("fastAstraLine")}
									label={t("fastAstra")}
									onPick={
										edit
											? (tier) =>
													void action.run((ctx) =>
														edit.setFast({ family: "astra", tier }, ctx),
													)
											: undefined
									}
									options={fastOptions}
									pending={action.pending}
									presentation="dropdown"
									value={options.fast.astra}
								/>
								<PickRow
									label={t("fastSol")}
									onPick={
										edit
											? (tier) =>
													void action.run((ctx) =>
														edit.setFast({ family: "sol", tier }, ctx),
													)
											: undefined
									}
									options={fastOptions}
									pending={action.pending}
									presentation="dropdown"
									value={options.fast.sol}
								/>
								<PickRow
									label={t("fastTerra")}
									onPick={
										edit
											? (tier) =>
													void action.run((ctx) =>
														edit.setFast({ family: "terra", tier }, ctx),
													)
											: undefined
									}
									options={fastOptions}
									pending={action.pending}
									presentation="dropdown"
									value={options.fast.terra}
								/>
								<PickRow
									label={t("fastLuna")}
									onPick={
										edit
											? (tier) =>
													void action.run((ctx) =>
														edit.setFast({ family: "luna", tier }, ctx),
													)
											: undefined
									}
									options={fastOptions}
									pending={action.pending}
									presentation="dropdown"
									value={options.fast.luna}
								/>
								<PickRow
									label={t("fastOther")}
									onPick={
										edit
											? (tier) =>
													void action.run((ctx) =>
														edit.setFast({ family: "other", tier }, ctx),
													)
											: undefined
									}
									options={fastOptions}
									pending={action.pending}
									presentation="dropdown"
									value={options.fast.other}
								/>
							</RowList>
						</>
					) : null}
				</>
			) : null}
			{manage ? (
				<RowList>
					<SignInForm
						flow={FLOW}
						label={t("signInAgainAction")}
						name={PROVIDER_NAME}
						onDone={(attempt) =>
							void action.run((ctx) => manage.signInAgain({ attempt }, ctx))
						}
						press="row"
					/>
				</RowList>
			) : null}
			{promptCache ? (
				<PromptCacheSettings
					promptCache={promptCache}
					provider={thing}
					set={
						manage
							? (change, ctx) => manage.setPromptCache(change, ctx)
							: undefined
					}
				/>
			) : null}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
