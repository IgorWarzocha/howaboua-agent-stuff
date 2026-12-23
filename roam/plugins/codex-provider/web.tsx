// Web facet of howaboua.openai-responses (Howaboua Codex): native `pi.auth` SignInForm, Settings panel, and translations.

import { Stack, Tabs } from "@earendil-works/elanor-react";
import styles from "./panels.module.css";
import { defineFacet, idOf, Translations } from "@earendil-works/pi-roam/v1";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BoltIcon,
	ErrorLine,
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
	useThing,
	useThings,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import {
	ModelPicker,
	ModelsRow,
	PromptCacheSettings,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { Fragment, type ReactElement, useState } from "react";
import type {
	CacheKeepalive,
	Compaction,
	CompactionMethod,
	KeptUserMessages,
	Keepalive,
	LunaKeepalive,
	LunaKeepaliveInterval,
	CodexVerbosity,
	CustomRoutes,
	FastModeConfig,
	FastTier,
	ResponsesMode,
	VerbosityScope,
} from "./contract.ts";
import { CustomRoutesKind, OpenAIResponsesKind } from "./contract.ts";
import type { CacheDiagnostics } from "./diagnostics/contract.ts";
import { dashboardPane } from "./dashboard.tsx";
import {
	composerPart,
	SessionParts,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { CodexUsageLine } from "./quota/footer.tsx";
import { QuotaSettings } from "./quota/web.tsx";
import { RecommendedSettings } from "./recommended.tsx";
import { logPane } from "./diagnostics/web.tsx";
import { persistentControl } from "./shared/roam-persistent/web.tsx";
import { persistent } from "./persistent/contract.ts";
import { openaiResponsesPlugin } from "./plugin.ts";
import { messages } from "./messages.ts";
import {
	FLOW,
	PROVIDER_NAME,
	NativeSignInRow,
	ResponsesMake,
} from "./sign-in.tsx";

export default defineFacet((host, self) => {
	persistentControl(host, self, openaiResponsesPlugin, persistent);
	composerPart(self, {
		slot: "below",
		part: openaiResponsesPlugin.id("usage"),
		component: ({ where }) =>
			where.session && where.conversation ? (
				<CodexUsageLine
					session={where.session}
					conversation={where.conversation}
				/>
			) : null,
	});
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
		title: messages.message("modelSettingsTitle"),
		icon: BoltIcon,
		views: [],
		configuration: true,
		settings: { component: ModelEntry },
	});
	self.contribute(Translations, messages.translations);
});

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

function CompactionRows({
	value,
	pending,
	set,
}: {
	value: Compaction;
	pending: boolean;
	set: ((value: Compaction) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const row = { pending, presentation: "dropdown" as const };
	const methods: { value: CompactionMethod; label: string }[] = [
		{ value: "pi", label: t("compactionPi") },
		{ value: "v2", label: t("compactionV2") },
		{ value: "both", label: t("compactionBoth") },
	];
	return (
		<>
			<RowHeading>{t("compaction")}</RowHeading>
			<RowList>
				<PickRow
					{...row}
					label={t("compactionMethod")}
					description={t("compactionMethodLine")}
					options={methods}
					value={value.method}
					{...(set && {
						onPick: (method: CompactionMethod) => set({ ...value, method }),
					})}
				/>
				{value.method === "pi" ? null : (
					<PickRow
						{...row}
						label={t("compactionKeep")}
						description={t("compactionKeepLine")}
						options={(["8", "16", "32", "64"] as const).map((keep) => ({
							value: keep,
							label: keep + "k",
						}))}
						value={value.keep}
						{...(set && {
							onPick: (keep: KeptUserMessages) => set({ ...value, keep }),
						})}
					/>
				)}
			</RowList>
		</>
	);
}

function KeepaliveRows({
	value,
	pending,
	set,
}: {
	value: Keepalive;
	pending: boolean;
	set: ((value: Keepalive) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const row = { pending, presentation: "dropdown" as const };
	return (
		<>
			<RowHeading>{t("keepalive")}</RowHeading>
			<RowList>
				<PickRow
					{...row}
					label={t("keepaliveStandard")}
					description={t("keepaliveStandardLine")}
					options={(["off", "25", "55"] as const).map((minutes) => ({
						value: minutes,
						label:
							minutes === "off" ? t("fastOff") : t("keepaliveEvery", minutes),
					}))}
					value={value.standard}
					{...(set && {
						onPick: (standard: CacheKeepalive) => set({ ...value, standard }),
					})}
				/>
				<PickRow
					{...row}
					label={t("keepaliveLuna")}
					description={t("keepaliveLunaLine")}
					options={(["off", "5", "10", "15"] as const).map((minutes) => ({
						value: minutes,
						label:
							minutes === "off" ? t("fastOff") : t("keepaliveFor", minutes),
					}))}
					value={value.luna}
					{...(set && {
						onPick: (luna: LunaKeepalive) => set({ ...value, luna }),
					})}
				/>
				{value.luna === "off" ? null : (
					<PickRow
						{...row}
						label={t("keepaliveLunaInterval")}
						options={(["2.5", "4.5"] as const).map((minutes) => ({
							value: minutes,
							label: t("keepaliveEvery", minutes),
						}))}
						value={value.lunaInterval}
						{...(set && {
							onPick: (lunaInterval: LunaKeepaliveInterval) =>
								set({ ...value, lunaInterval }),
						})}
					/>
				)}
			</RowList>
		</>
	);
}

function modelGroups(
	rows: readonly ProviderRows[],
	rules: CustomRoutes["rules"],
) {
	const byName = Map.groupBy(rows, (row) => row.name);
	const names = new Map<string, string>();
	const configured = Map.groupBy(rules, (rule) => rule.provider);
	const available = rows.map((row) => {
		const name =
			byName.get(row.name)?.length === 1
				? row.name
				: row.name + " · " + row.provider.slice(-8);
		names.set(row.provider, name);
		const saved = new Set(
			configured.get(row.provider)?.map((rule) => rule.model),
		);
		return {
			...row,
			name,
			models: row.models.filter(({ model }) => !saved.has(model)),
		};
	});
	// setRule appends edits. Keep each model in place when it changes.
	const groups = Array.from(configured, ([provider, models]) => ({
		provider,
		name: names.get(provider) ?? provider,
		models: models.sort((a, b) => a.model.localeCompare(b.model)),
	})).sort((a, b) => a.name.localeCompare(b.name));
	return { groups, available };
}

function AddModel({
	offered,
	available,
	add,
}: {
	offered: ReturnType<typeof useSessionModels>;
	available: readonly ProviderRows[];
	add: (provider: string, model: string) => void;
}) {
	const { t } = useMessages(messages);
	if (offered.kind === "failed") return <ErrorLine text={offered.error} />;
	if (offered.kind === "unavailable") return <ErrorLine text={offered.why} />;
	if (offered.kind === "ready" && !available.some((row) => row.models.length)) {
		return (
			<RowNote>
				{offered.rows.some((row) => row.models.length)
					? t("allModelsAdded")
					: t("noModels")}
			</RowNote>
		);
	}
	return (
		<>
			<RowNote>{t("addModelLine")}</RowNote>
			<RowList>
				<ModelPicker
					models={offered.kind === "ready" ? available : undefined}
					value={null}
					variant="rows"
					onChange={({ provider, model }) => add(provider, model)}
				/>
			</RowList>
		</>
	);
}

type ModelProps = Pick<
	ThingSettingsProps<typeof CustomRoutesKind>,
	"workspace" | "held" | "readOnly"
>;
const noFields = [] as const;

// The same nearest override as the worker. A provider editor does not inherit
// permission to edit a different thing, or a setting owned by a parent place.
function WorkspaceModels({
	workspace,
	readOnly,
}: Pick<ModelProps, "workspace" | "readOnly">) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: CustomRoutesKind });
	const row =
		list.kind === "ready"
			? list.rows.findLast((r) => !r.hidden && r.available && r.letIn)
			: undefined;
	const thing = row && idOf(CustomRoutesKind, row);
	const hold = useThing(CustomRoutesKind, workspace, thing, noFields);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "loading") return null;
	if (!row || !thing) return <RowNote>{t("modelsUnavailable")}</RowNote>;
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready")
		return <RowNote>{hold.why ?? t("modelsUnavailable")}</RowNote>;
	return (
		<ModelSettings
			key={thing}
			workspace={workspace}
			held={hold.held}
			readOnly={readOnly || row.from !== null || row.kept !== null}
		/>
	);
}

// A seeded configuration can exist without a login. When opened directly,
// show the same tabs, starting on Models, without guessing between accounts.
function ModelEntry(props: ModelProps) {
	const { t } = useMessages(messages);
	const [selected, select] = useState<string>();
	const list = useThings(props.workspace, {
		kind: OpenAIResponsesKind,
		from: "here",
	});
	const rows =
		list.kind === "ready"
			? list.rows.filter((r) => r.available && r.letIn && !r.hidden)
			: [];
	const account =
		rows.length === 1 ? rows[0] : rows.find((r) => r.thing === selected);
	const thing = account && idOf(OpenAIResponsesKind, account);
	const hold = useThing(OpenAIResponsesKind, props.workspace, thing, noFields);
	const models = <ModelSettings {...props} />;
	return (
		<Stack gap="medium">
			{rows.length > 1 ? (
				<RowList>
					<PickRow<string>
						label={t("account")}
						options={[
							{ value: "", label: t("chooseAccount") },
							...rows.map((r) => ({ value: r.thing, label: r.name })),
						]}
						presentation="dropdown"
						value={thing ?? ""}
						onPick={select}
					/>
				</RowList>
			) : null}
			{thing && hold.kind === "ready" && account ? (
				<ResponsesSettings
					key={thing}
					workspace={props.workspace}
					thing={thing}
					held={hold.held}
					readOnly={props.readOnly || account.kept !== null}
					modelEntry={models}
				/>
			) : (
				models
			)}
		</Stack>
	);
}

function ModelSettings({ workspace, held, readOnly }: ModelProps) {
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
	const action = useAction(held);
	if (place.kind === "failed") return <ErrorLine text={place.error} />;
	if (place.kind === "unavailable")
		return <ErrorLine text={place.why ?? t("modelsUnavailable")} />;
	if (!readable) return <RowNote>{t("modelsUnavailable")}</RowNote>;
	if (!rules || !fast || verbosity === undefined || lite === undefined)
		return null;
	const rows = offered.kind === "ready" ? offered.rows : [];
	const { groups, available } = modelGroups(rows, rules);
	function setRule(provider: string, model: string, enabled: boolean | null) {
		if (!edit || action.pending) return;
		void action.run((ctx) => edit.setRule({ provider, model, enabled }, ctx));
	}
	return (
		<Stack gap="small">
			{readOnly ? <RowNote>{t("modelsReadOnly")}</RowNote> : null}
			<RowNote>{t("modelEligibility")}</RowNote>
			{edit ? (
				<>
					<RowHeading>{t("addModel")}</RowHeading>
					<AddModel
						offered={offered}
						available={available}
						add={(provider, model) => setRule(provider, model, true)}
					/>
				</>
			) : null}
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
			{groups.map(({ provider, name, models }) => (
				<Fragment key={provider}>
					<RowHeading>{name}</RowHeading>
					<RowList>
						{models.map(({ model, enabled }) => (
							<PickRow
								key={model}
								label={model}
								description={t("modelFeatures")}
								options={
									[
										{ value: "on", label: t("customRuleOn") },
										{ value: "off", label: t("customRuleOff") },
										{ value: "default", label: t("removeModel") },
									] as const
								}
								value={enabled ? "on" : "off"}
								presentation="dropdown"
								pending={action.pending}
								{...(edit
									? {
											onPick: (choice) =>
												setRule(
													provider,
													model,
													choice === "default" ? null : choice === "on",
												),
										}
									: {})}
							/>
						))}
					</RowList>
				</Fragment>
			))}
			{edit && rules.length ? <RowNote>{t("customRuleLine")}</RowNote> : null}
			<RowHeading>{t("sharedSettings")}</RowHeading>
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
					disabled={action.pending}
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
		</Stack>
	);
}

function ResponsesSettings({
	workspace,
	modelEntry,
	thing,
	held,
	readOnly,
}: Pick<
	ThingSettingsProps<typeof OpenAIResponsesKind>,
	"workspace" | "thing" | "held" | "readOnly"
> & { modelEntry?: ReactElement }) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const manage = readOnly ? undefined : held.can.manage;
	const readableEdit = held.can.edit;
	const edit = readOnly ? undefined : readableEdit;
	const info = useWatch(read?.info);
	const models = useWatch(read?.models);
	const mode = useWatch(readableEdit?.mode);
	const native = useWatch(
		readableEdit?.nativeSignIn ?? held.can.manageUsage?.nativeSignIn,
	);
	const subagentHeaders = useWatch(readableEdit?.subagentHeaders);
	const options = useWatch(readableEdit?.options);
	const promptCache = useWatch(read?.promptCache);
	const action = useAction(held);

	if (!info) return modelEntry ?? null;
	const direct = mode === "direct";
	const codexLike =
		mode === "codex" || (direct && options?.codexFeatures === true);

	const hasSpeed = !!promptCache || (!!options && codexLike);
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
		<Tabs.Root defaultValue={modelEntry ? "models" : "general"}>
			<Stack gap="medium">
				<div className={styles["settingsTabs"]}>
					<Tabs.List aria-label={t("kindTitle")}>
						<Tabs.Tab value="general">{t("general")}</Tabs.Tab>
						<Tabs.Tab value="models">{t("models")}</Tabs.Tab>
						{hasSpeed ? <Tabs.Tab value="speed">{t("speed")}</Tabs.Tab> : null}
						{native === null ? (
							<Tabs.Tab value="usage">{t("usage")}</Tabs.Tab>
						) : null}
						<Tabs.Tab value="diagnostics">{t("diagnosticsTab")}</Tabs.Tab>
						<Tabs.Indicator />
					</Tabs.List>
				</div>
				<Tabs.Panel value="general" keepMounted>
					<Stack gap="small">
						<RowList>
							{mode !== undefined ? (
								<PickRow
									label={t("mode")}
									{...(edit && native === null
										? {
												onPick: (next: ResponsesMode) =>
													void action.run((ctx) =>
														edit.setMode({ mode: next }, ctx),
													),
											}
										: {})}
									options={modeOptions}
									pending={action.pending}
									presentation="dropdown"
									value={mode}
								/>
							) : null}
							{native ? (
								<NativeSignInRow workspace={workspace} native={native} />
							) : (
								<ValueRow
									label={t("signInSource")}
									value={
										info.status === "signedIn"
											? t("signedIn")
											: t("signInAgain")
									}
								/>
							)}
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
						{manage && native === null ? (
							<RowList>
								<SignInForm
									flow={FLOW}
									label={t("signInAgainAction")}
									name={PROVIDER_NAME}
									onDone={(attempt) =>
										void action.run((ctx) =>
											manage.signInAgain({ attempt }, ctx),
										)
									}
									press="row"
								/>
							</RowList>
						) : null}
						{options ? (
							<>
								<RowHeading>{t("openaiControls")}</RowHeading>
								<RowList>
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
							</>
						) : null}
						{options && mode === "codex" ? (
							<CompactionRows
								value={options.compaction}
								pending={action.pending}
								set={
									edit
										? (next) =>
												void action.run((ctx) => edit.setCompaction(next, ctx))
										: undefined
								}
							/>
						) : null}
						{edit && mode === "codex" ? (
							<RecommendedSettings held={held} />
						) : null}
					</Stack>
				</Tabs.Panel>
				<Tabs.Panel value="models">
					{modelEntry ?? (
						<Stack gap="small">
							<RowList>
								{models ? (
									<ModelsRow
										models={models.rows}
										providerName={info.providerName}
									/>
								) : null}
							</RowList>
							<WorkspaceModels workspace={workspace} readOnly={readOnly} />
						</Stack>
					)}
				</Tabs.Panel>
				{hasSpeed ? (
					<Tabs.Panel value="speed" keepMounted>
						<Stack gap="small">
							{options && codexLike ? (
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
							{options && mode === "codex" ? (
								<KeepaliveRows
									value={options.keepalive}
									pending={action.pending}
									set={
										edit
											? (next) =>
													void action.run((ctx) => edit.setKeepalive(next, ctx))
											: undefined
									}
								/>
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
						</Stack>
					</Tabs.Panel>
				) : null}
				{native === null ? (
					<Tabs.Panel value="usage" keepMounted>
						{mode === "codex" &&
						info.method === "oauth" &&
						info.status === "signedIn" &&
						held.can.manageUsage &&
						!readOnly ? (
							<Stack gap="small">
								<QuotaSettings held={held} readOnly={readOnly} />
							</Stack>
						) : (
							<RowNote>{t("usageRequirements")}</RowNote>
						)}
					</Tabs.Panel>
				) : null}
				<Tabs.Panel value="diagnostics">
					{options ? (
						<Stack gap="small">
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
							</RowList>
							<RowNote>{t("diagnosticsLocation")}</RowNote>
						</Stack>
					) : (
						<RowNote>{t("diagnosticsUnavailable")}</RowNote>
					)}
				</Tabs.Panel>
				{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
			</Stack>
		</Tabs.Root>
	);
}
