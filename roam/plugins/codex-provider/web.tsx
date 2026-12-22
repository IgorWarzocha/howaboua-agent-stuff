// Web facet of howaboua.openai-responses (Howaboua Codex): native `pi.auth` SignInForm, Settings panel, and translations.

import { Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type InputOf,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BoltIcon,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import {
	ModelPicker,
	ModelsRow,
	PromptCacheSettings,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type {
	CodexVerbosity,
	FastModeConfig,
	FastTier,
	ResponsesMode,
	VerbosityScope,
} from "./contract.ts";
import { CustomRoutesKind, OpenAIResponsesKind } from "./contract.ts";
import type { CacheDiagnostics } from "./diagnostics/contract.ts";
import { dashboardPane } from "./dashboard.tsx";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { QuotaSettings } from "./quota/web.tsx";
import { logPane } from "./diagnostics/web.tsx";
import { persistentControl } from "./persistent/web.tsx";
import { messages } from "./messages.ts";

const FLOW = flowOf(OpenAIResponsesKind);
const PROVIDER_NAME = "Howaboua Codex";

export default defineFacet((_host, self) => {
	persistentControl(self);
	self.contribute(SessionParts, [dashboardPane, logPane]);
	thingPage(self, OpenAIResponsesKind, {
		title: messages.message("kindTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		make: { component: ResponsesMake },
		settings: { component: ResponsesSettings },
	});
	thingPage(self, CustomRoutesKind, {
		title: messages.message("customRoutesTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		settings: { component: CustomRoutesSettings },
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

function VerbosityRow({
	value,
	pending,
	set,
}: {
	value: CodexVerbosity;
	pending: boolean;
	set: ((verbosity: CodexVerbosity) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const verbosityOptions: readonly { value: CodexVerbosity; label: string }[] =
		[
			{ value: "low", label: t("verbosityLow") },
			{ value: "medium", label: t("verbosityMedium") },
			{ value: "high", label: t("verbosityHigh") },
		];
	return (
		<PickRow
			description={t("verbosityLine")}
			label={t("verbosity")}
			{...(set ? { onPick: set } : {})}
			options={verbosityOptions}
			pending={pending}
			presentation="dropdown"
			value={value}
		/>
	);
}

function FastRows({
	fast,
	pending,
	set,
}: {
	fast: FastModeConfig;
	pending: boolean;
	set: ((family: keyof FastModeConfig, tier: FastTier) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const fastOptions: readonly { value: FastTier; label: string }[] = [
		{ value: "off", label: t("fastOff") },
		{ value: "priority", label: t("fastPriority") },
		{ value: "ultrafast", label: t("fastUltrafast") },
	];
	const families = {
		astra: t("fastAstra"),
		sol: t("fastSol"),
		terra: t("fastTerra"),
		luna: t("fastLuna"),
		other: t("fastOther"),
	} satisfies Record<keyof FastModeConfig, string>;
	return (
		<>
			<RowHeading>{t("fastMode")}</RowHeading>
			<RowList>
				{(Object.keys(families) as (keyof FastModeConfig)[]).map((family) => (
					<PickRow
						key={family}
						label={families[family]}
						{...(family === "astra" ? { description: t("fastAstraLine") } : {})}
						{...(set ? { onPick: (tier: FastTier) => set(family, tier) } : {})}
						options={fastOptions}
						pending={pending}
						presentation="dropdown"
						value={fast[family]}
					/>
				))}
			</RowList>
		</>
	);
}

function CustomRoutesSettings({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof CustomRoutesKind>) {
	const { t } = useMessages(messages);
	const readable = held.can.configure;
	const edit = readOnly ? undefined : readable;
	const rules = useWatch(readable?.rules);
	const fast = useWatch(readable?.fast);
	const verbosity = useWatch(readable?.verbosity);
	const lite = useWatch(readable?.proxyResponsesLite);
	const place = useWorkspace(workspace, ["info"]);
	const offered = useSessionModels(
		place.kind === "ready" ? workspace : undefined,
		place.kind === "ready" &&
			place.held.data.info.kind === SessionWorkspace.name
			? "own"
			: "new",
	);
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const action = useAction(held);
	const [draft, setDraft] = useState<{ provider: string; model: string }>();
	if (place.kind === "failed") return <ErrorLine text={place.error} />;
	if (!rules || !fast || verbosity === undefined || lite === undefined)
		return null;
	const selected = edit ? draft : undefined;
	const matchesSelection = ({
		provider,
		model,
	}: {
		provider: string;
		model: string;
	}) => provider === selected?.provider && model === selected.model;
	const rows = selected
		? [
				rules.find(matchesSelection) ?? { ...selected, enabled: null },
				...rules.filter((rule) => !matchesSelection(rule)),
			]
		: rules;
	type RuleChoice = "default" | "on" | "off";
	function ruleEdit(provider: string, model: string) {
		if (!edit) return {};
		return {
			onPick: (choice: RuleChoice) => {
				const enabled = choice === "default" ? null : choice === "on";
				if (enabled === null && matchesSelection({ provider, model }))
					setDraft(undefined);
				void action.run((ctx) =>
					edit.setRule({ provider, model, enabled }, ctx),
				);
			},
		};
	}
	return (
		<Stack gap="small">
			<RowNote>{t("customRoutesLine")}</RowNote>
			{edit ? (
				<RowList>
					<ModelPicker
						models={models}
						value={null}
						variant="rows"
						onChange={({ provider, model }) => setDraft({ provider, model })}
					/>
				</RowList>
			) : null}
			{offered.kind === "failed" ? (
				<ErrorLine text={offered.error} />
			) : offered.kind === "unavailable" ? (
				<ErrorLine text={offered.why} />
			) : null}
			{rows.length > 0 ? (
				<>
					<RowList>
						{rows.map(({ provider, model, enabled }) => {
							const name =
								models?.find((row) => row.provider === provider)?.name ??
								provider;
							return (
								<PickRow
									key={JSON.stringify([provider, model])}
									label={model}
									description={name}
									options={
										[
											{ value: "default", label: t("customRuleDefault") },
											{ value: "on", label: t("customRuleOn") },
											{ value: "off", label: t("customRuleOff") },
										] as const
									}
									value={enabled === null ? "default" : enabled ? "on" : "off"}
									presentation="dropdown"
									pending={action.pending}
									{...ruleEdit(provider, model)}
								/>
							);
						})}
					</RowList>
					<RowNote>{t("customRuleLine")}</RowNote>
				</>
			) : null}
			<RowList>
				<VerbosityRow
					value={verbosity}
					pending={action.pending}
					set={
						edit
							? (verbosity) =>
									void action.run((ctx) =>
										edit.setVerbosity({ verbosity }, ctx),
									)
							: undefined
					}
				/>
				<SwitchRow
					label={t("customLite")}
					description={t("customLiteLine")}
					checked={lite}
					{...(edit
						? {
								onChange: (enabled) =>
									void action.run((ctx) =>
										edit.setProxyResponsesLite({ enabled }, ctx),
									),
							}
						: {})}
				/>
			</RowList>
			<FastRows
				fast={fast}
				pending={action.pending}
				set={
					edit
						? (family, tier) =>
								void action.run((ctx) => edit.setFast({ family, tier }, ctx))
						: undefined
				}
			/>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
		</Stack>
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
	const scopeOptions: readonly { value: VerbosityScope; label: string }[] = [
		{ value: "automatic", label: t("scopeAutomatic") },
		{ value: "all", label: t("scopeAll") },
		{ value: "selected", label: t("scopeSelected") },
	];

	return (
		<Stack gap="small">
			<RowList>
				{mode !== undefined ? (
					<PickRow
						label={t("mode")}
						{...(edit
							? {
									onPick: (next: ResponsesMode) =>
										void action.run((ctx) => edit.setMode({ mode: next }, ctx)),
								}
							: {})}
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
						{...(edit
							? {
									onChange: (enabled) =>
										void action.run((ctx) =>
											edit.setSubagentHeaders({ enabled }, ctx),
										),
								}
							: {})}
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
							{...(edit
								? {
										onPick: (level: CacheDiagnostics) =>
											void action.run((ctx) =>
												edit.setDiagnostics({ level }, ctx),
											),
									}
								: {})}
						/>
						{mode === "codex" ? (
							<SwitchRow
								checked={options.daybreak}
								description={t("daybreakLine")}
								label={t("daybreak")}
								{...(edit
									? {
											onChange: (enabled) =>
												void action.run((ctx) =>
													edit.setDaybreak({ enabled }, ctx),
												),
										}
									: {})}
							/>
						) : null}
						<VerbosityRow
							value={options.verbosity}
							pending={action.pending}
							set={
								edit
									? (verbosity) =>
											void action.run((ctx) =>
												edit.setVerbosity({ verbosity }, ctx),
											)
									: undefined
							}
						/>
						{direct && !options.codexFeatures ? (
							<PickRow
								description={t("verbosityScopeLine")}
								label={t("verbosityScope")}
								{...(edit
									? {
											onPick: (scope: VerbosityScope) =>
												void action.run((ctx) =>
													edit.setVerbosityScope({ scope }, ctx),
												),
										}
									: {})}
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
								{...(edit
									? {
											onChange: (enabled) =>
												void action.run((ctx) =>
													edit.setCodexFeatures({ enabled }, ctx),
												),
										}
									: {})}
							/>
						) : null}
						{direct && options.codexFeatures ? (
							<SwitchRow
								checked={options.proxyResponsesLite}
								description={t("proxyResponsesLiteLine")}
								label={t("proxyResponsesLite")}
								{...(edit
									? {
											onChange: (enabled) =>
												void action.run((ctx) =>
													edit.setProxyResponsesLite({ enabled }, ctx),
												),
										}
									: {})}
							/>
						) : null}
					</RowList>
					{codexLike ? (
						<FastRows
							fast={options.fast}
							pending={action.pending}
							set={
								edit
									? (family, tier) =>
											void action.run((ctx) =>
												edit.setFast({ family, tier }, ctx),
											)
									: undefined
							}
						/>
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
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
		</Stack>
	);
}
