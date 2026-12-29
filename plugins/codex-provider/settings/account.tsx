import { Stack, Tabs } from "@earendil-works/elanor-react";
import type { ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";
import {
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import {
	ModelsRow,
	PromptCacheSettings,
} from "@earendil-works/pi-roam/v1/web/providers";
import type {
	NativeSignIn,
	OpenAIResponsesKind,
	ResponsesMode,
	VerbosityScope,
} from "../contract.ts";
import type { CacheDiagnostics } from "../diagnostics/contract.ts";
import { messages } from "../messages.ts";
import styles from "../panels.module.css";
import { QuotaSettings } from "../quota/web.tsx";
import { RecommendedSettings } from "../recommended.tsx";
import { FLOW, NativeSignInRow, PROVIDER_NAME } from "../sign-in.tsx";
import {
	CompactionRows,
	FastRows,
	KeepaliveRows,
	VerbosityRow,
} from "./rows.tsx";

type Props = Pick<
	ThingSettingsProps<typeof OpenAIResponsesKind>,
	"workspace" | "thing" | "held" | "readOnly"
>;

/** One account. Only a ChatGPT subscription has usage to show. */
export function AccountSettings(props: Props) {
	const { t } = useMessages(messages);
	const { held, readOnly } = props;
	const info = useWatch(held.can.read?.info);
	const native = useWatch(
		held.can.edit?.nativeSignIn ?? held.can.manageUsage?.nativeSignIn,
	);
	if (!info) return null;
	const settings = <Settings {...props} info={info} native={native} />;
	const hasUsage =
		info.providerType === "openai-codex" &&
		info.method === "oauth" &&
		info.status === "signedIn" &&
		native === null &&
		held.can.manageUsage &&
		!readOnly;
	if (!hasUsage) return settings;
	return (
		<Tabs.Root defaultValue="settings">
			<Stack gap="medium">
				<div className={styles["settingsTabs"]}>
					<Tabs.List aria-label={t("kindTitle")}>
						<Tabs.Tab value="settings">{t("settings")}</Tabs.Tab>
						<Tabs.Tab value="usage">{t("usage")}</Tabs.Tab>
						<Tabs.Indicator />
					</Tabs.List>
				</div>
				<Tabs.Panel value="settings" keepMounted>
					{settings}
				</Tabs.Panel>
				<Tabs.Panel value="usage">
					<QuotaSettings held={held} readOnly={readOnly} />
				</Tabs.Panel>
			</Stack>
		</Tabs.Root>
	);
}

function Settings({
	workspace,
	thing,
	held,
	readOnly,
	info,
	native,
}: Props & {
	info: ModelProviderInfo;
	native: NativeSignIn | null | undefined;
}) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const manage = readOnly ? undefined : held.can.manage;
	const readableEdit = held.can.edit;
	const edit = readOnly ? undefined : readableEdit;
	const models = useWatch(read?.models);
	const mode = useWatch(readableEdit?.mode);
	const subagentHeaders = useWatch(readableEdit?.subagentHeaders);
	const options = useWatch(readableEdit?.options);
	const latestModelsOnly = useWatch(readableEdit?.latestModelsOnly);
	const promptCache = useWatch(read?.promptCache);
	const action = useAction(held);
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
						{...(edit && native === null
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
				{native ? (
					<NativeSignInRow workspace={workspace} native={native} />
				) : (
					<ValueRow
						label={t("signInSource")}
						value={
							info.status === "signedIn" ? t("signedIn") : t("signInAgain")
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
							void action.run((ctx) => manage.signInAgain({ attempt }, ctx))
						}
						press="row"
					/>
				</RowList>
			) : null}
			{models ? (
				<RowList>
					<ModelsRow models={models.rows} providerName={info.providerName} />
					{latestModelsOnly !== undefined ? (
						<SwitchRow
							checked={latestModelsOnly}
							description={t("latestModelsOnlyLine")}
							label={t("latestModelsOnly")}
							{...(edit
								? {
										onChange: (enabled) =>
											void action.run((ctx) =>
												edit.setLatestModelsOnly({ enabled }, ctx),
											),
									}
								: {})}
						/>
					) : null}
				</RowList>
			) : null}
			{options ? (
				<>
					<RowHeading>{t("openaiControls")}</RowHeading>
					<RowList>
						{mode === "codex" ? (
							<PickRow
								label={t("daybreak")}
								description={t("daybreakLine")}
								value={
									options.daybreak === null
										? "auto"
										: options.daybreak
											? "on"
											: "off"
								}
								options={[
									{ value: "auto", label: t("scopeAutomatic") },
									{ value: "on", label: t("dashboardOn") },
									{ value: "off", label: t("dashboardOff") },
								]}
								pending={action.pending}
								presentation="dropdown"
								{...(edit
									? {
											onPick: (choice: string) =>
												void action.run((ctx) =>
													edit.setDaybreak(
														{
															enabled:
																choice === "auto" ? null : choice === "on",
														},
														ctx,
													),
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
			{options && codexLike ? (
				<FastRows
					fast={options.fast}
					pending={action.pending}
					set={
						edit
							? (family, tier) =>
									void action.run((ctx) => edit.setFast({ family, tier }, ctx))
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
							? (next) => void action.run((ctx) => edit.setKeepalive(next, ctx))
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
			{options ? (
				<>
					<RowHeading>{t("troubleshooting")}</RowHeading>
					<RowList>
						<PickRow
							label={t("diagnostics")}
							description={t("diagnosticsLocation")}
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
				</>
			) : null}
			{edit && mode === "codex" ? <RecommendedSettings held={held} /> : null}
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
		</Stack>
	);
}
