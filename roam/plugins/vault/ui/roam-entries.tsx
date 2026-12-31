import { ButtonLink } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	homePath,
	inEffectOf,
	InputRow,
	NeurologyIcon,
	PickRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMessages,
	usePageView,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type {
	HomeTileProps,
	PixelGlyph,
} from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect, useState } from "react";
import {
	type DefaultWriteScope,
	VAULT_SWITCHES,
	VaultKind,
	type VaultSwitch,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { VaultApp } from "../plugin.ts";
import styles from "./vault.module.css";

// Constellation glyph for the Roam Home tile.
const VAULT_GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 2, "blue"],
		[1, 0, "cyan"],
		[1, 2, "blue"],
		[1, 4, "yellow"],
		[2, 1, "blue"],
		[2, 2, "coral"],
		[2, 3, "blue"],
		[3, 0, "yellow"],
		[3, 4, "cyan"],
		[4, 2, "blue"],
	],
};

export function VaultHomeTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("title");
	useLayoutEffect(() => {
		onTile({ title, glyph: VAULT_GLYPH, path: homePath([], VaultApp) });
	}, [onTile, title]);
	return null;
}

export function VaultRailButton({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const page = usePageView();
	const listed = useThings(root, { kind: VaultKind });
	const row =
		listed.kind === "ready"
			? inEffectOf(listed.rows, VaultKind.name)
			: undefined;

	const href = row
		? links.href({
				kind: "thing",
				workspace: row.from ?? root,
				thing: row.thing,
			})
		: homePath([], VaultApp);

	const target = page.kind === "app" ? page.focus : null;
	const current = Boolean(
		row && target?.kind === "thing" && target.thing === row.thing,
	);

	return (
		<ButtonLink
			hierarchy="tertiary"
			aria-current={current ? "page" : undefined}
			aria-label={t("title")}
			iconStart={<NeurologyIcon />}
			href={href}
			title={t("title")}
		>
			<span className={styles["railVaultLabel"]}>{t("title")}</span>
		</ButtonLink>
	);
}

const SWITCH_LABELS: Record<VaultSwitch, "toolRead" | "toolWrite"> = {
	read: "toolRead",
	write: "toolWrite",
};

export function VaultSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof VaultKind>) {
	const { t } = useMessages(messages);
	const { configure, read } = held.can;
	const source = configure ?? read;
	const disabled = useWatch(source?.disabled);
	const defaultScope = useWatch(source?.defaultScope);
	const dailyFolder = useWatch(source?.dailyFolder);
	const action = useAction(configure);

	const [folderDraft, setFolderDraft] = useState<string | null>(null);

	if (
		!source ||
		disabled === undefined ||
		defaultScope === undefined ||
		dailyFolder === undefined
	) {
		return null;
	}

	const canEdit = Boolean(configure && !readOnly);
	const shownFolder = folderDraft ?? dailyFolder;
	const folderDirty =
		folderDraft !== null && folderDraft.trim() !== dailyFolder;

	const commitFolder = () => {
		if (!configure || readOnly || !shownFolder.trim()) return;
		const next = shownFolder.trim();
		setFolderDraft(null);
		void action.run((ctx) =>
			configure.updateSettings({ dailyFolder: next }, ctx),
		);
	};

	return (
		<div>
			<RowHeading>{t("toolSwitches")}</RowHeading>
			<RowList>
				{VAULT_SWITCHES.map((tool) => {
					const isOn = !disabled.includes(tool);
					return (
						<SwitchRow
							checked={isOn}
							disabled={!canEdit}
							key={tool}
							label={t(SWITCH_LABELS[tool])}
							onChange={(on) => {
								if (!configure || readOnly) return;
								void action.run((ctx) =>
									configure.switchTool({ tool, on }, ctx),
								);
							}}
						/>
					);
				})}
			</RowList>

			<RowHeading>{t("vaultDefaults")}</RowHeading>
			<RowList>
				{canEdit ? (
					<>
						<PickRow
							label={t("defaultScope")}
							onPick={(val) => {
								if (!configure || readOnly) return;
								void action.run((ctx) =>
									configure.updateSettings(
										{ defaultScope: val as DefaultWriteScope },
										ctx,
									),
								);
							}}
							options={[
								{ value: "place", label: t("defaultScopePlace") },
								{ value: "global", label: t("defaultScopeGlobal") },
							]}
							value={defaultScope}
						/>
						<InputRow
							label={t("dailyFolder")}
							onChange={(val) => setFolderDraft(val)}
							onSubmit={commitFolder}
							value={shownFolder}
						/>
						{folderDirty ? (
							<ActionRow
								disabled={!shownFolder.trim() || action.pending}
								Icon={CheckIcon}
								label={t("save")}
								onChoose={commitFolder}
							/>
						) : null}
					</>
				) : (
					<>
						<ValueRow
							label={t("defaultScope")}
							value={
								defaultScope === "global"
									? t("defaultScopeGlobal")
									: t("defaultScopePlace")
							}
						/>
						<ValueRow label={t("dailyFolder")} value={dailyFolder} />
					</>
				)}
			</RowList>

			{action.error ? <ErrorLine text={action.error} /> : null}
		</div>
	);
}
