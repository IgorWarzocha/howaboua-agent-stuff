import { Stack } from "@earendil-works/elanor-react";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	ModelPicker,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { Fragment } from "react";
import type { CustomRoutes, CustomRoutesKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { FastRows, VerbosityRow } from "./rows.tsx";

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

/** Codex features for models of providers the person already has. */
export function OtherProvidersSettings({
	workspace,
	held,
	readOnly,
}: Pick<
	ThingSettingsProps<typeof CustomRoutesKind>,
	"workspace" | "held" | "readOnly"
>) {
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
