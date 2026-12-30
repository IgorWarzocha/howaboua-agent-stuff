import { Stack } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ErrorLine,
	PickRow,
	RestartAltIcon,
	RowHeading,
	RowList,
	SwitchRow,
	useAction,
	useMessages,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useState } from "react";
import type { ReactionView } from "./contract.ts";
import { settingsMessages } from "./messages.ts";
import {
	personalPicker,
	PickerPreferences,
	type PersonalPicker,
} from "./picker.ts";
import { PersonalReactions } from "./personal.ts";
import { Shortcut, shortcutLabel } from "./shortcut.tsx";

import { ReactionList } from "./settings.tsx";
import { defaultReactions } from "./shared/settings.ts";

type Catalogue = {
	session: SessionId;
	catalogue: ReactionView["reactions"];
};

// Only offer copies from authorized open composers.
export function PickerPreferencesPage({ open }: { open: Catalogue[] }) {
	const { t } = useMessages(settingsMessages);
	const [personal, set] = usePreference(PersonalReactions);
	const action = useAction();
	if (personal !== null)
		return (
			<ReactionList
				personal
				list={personal}
				readOnly={false}
				write={set}
				reset={(ctx) => set(null, ctx)}
			/>
		);
	const catalogues = new Map(
		open.map((source) => [JSON.stringify(source.catalogue), source]),
	);
	return (
		<Stack gap="small">
			<RowHeading>{t("mine")}</RowHeading>
			<RowList>
				<ActionRow
					label={t("create")}
					disabled={action.pending}
					onChoose={() =>
						void action.run((ctx) => set([...defaultReactions], ctx))
					}
				/>
			</RowList>
			{action.error && <ErrorLine text={action.error} />}
			{[...catalogues].map(([key, source]) => (
				<CataloguePreferences
					key={key}
					session={source.session}
					catalogue={source.catalogue}
				/>
			))}
		</Stack>
	);
}

function CataloguePreferences({ session, catalogue }: Catalogue) {
	const { t } = useMessages(settingsMessages);
	const workspace = useWorkspace(session, ["info"]);
	const [preferences, set] = usePreference(PickerPreferences);
	const [, setPersonal] = usePreference(PersonalReactions);
	const { saved, rows, visible } = personalPicker(catalogue, preferences);
	const action = useAction();
	const [editing, edit] = useState<string>();
	const [problem, report] = useState<string>();
	function save(next?: PersonalPicker) {
		if (action.pending) return;
		report(undefined);
		const others = preferences.filter((p) => p.catalogue !== saved.catalogue);
		void action.run((ctx) => set(next ? [...others, next] : others, ctx));
	}
	return (
		<Stack gap="xxSmall">
			{workspace.kind === "ready" && (
				<RowHeading>{workspace.held.data.info.name}</RowHeading>
			)}
			<RowList>
				<ActionRow
					label={t("copy")}
					disabled={action.pending}
					onChoose={() => void action.run((ctx) => setPersonal(visible, ctx))}
				/>
			</RowList>
			{rows.map(({ item, hidden, key, shortcut }, index) => {
				function change(hide: boolean, binding: string | null | undefined) {
					const conflict =
						binding &&
						binding !== shortcut &&
						rows.find((row) => row.item.id !== item.id && row.key === binding);
					if (conflict) {
						report(t("duplicateKey", conflict.item.label));
						return;
					}
					const overrides = saved.overrides.filter((row) => row.id !== item.id);
					if (hide || binding !== undefined)
						overrides.push({
							id: item.id,
							hidden: hide,
							...(binding !== undefined && { shortcut: binding }),
						});
					save({ ...saved, overrides });
				}
				return (
					<RowList key={item.id}>
						<ValueRow
							label={item.icon + "  " + item.label}
							description={t(item.startTurn ? "now" : "later")}
							value={
								hidden
									? t("off")
									: key && editing !== item.id
										? shortcutLabel(key)
										: ""
							}
							onChoose={() => {
								edit(editing === item.id ? undefined : item.id);
								report(undefined);
							}}
						/>
						{editing === item.id && (
							<>
								<SwitchRow
									label={t("show")}
									checked={!hidden}
									disabled={action.pending}
									onChange={(show) => change(!show, shortcut)}
								/>
								{rows.length > 1 && (
									<PickRow
										label={t("position")}
										presentation="dropdown"
										value={String(index)}
										options={rows.map((_, i) => ({
											value: String(i),
											label: t("place", i + 1, rows.length),
										}))}
										pending={action.pending}
										onPick={(to) => {
											const order = rows.map((row) => row.item.id);
											order.splice(index, 1);
											order.splice(Number(to), 0, item.id);
											save({ ...saved, order });
										}}
									/>
								)}
								<Shortcut
									label={t(
										shortcut === undefined
											? "shared"
											: shortcut === null
												? "disabledShortcut"
												: "custom",
									)}
									value={key}
									change={(next) => change(hidden, next ?? null)}
								/>
								{shortcut !== undefined && (
									<ActionRow
										label={t("inherit")}
										disabled={action.pending}
										onChoose={() => change(hidden, undefined)}
									/>
								)}
								{problem && <ErrorLine text={problem} />}
							</>
						)}
					</RowList>
				);
			})}
			{preferences.includes(saved) && (
				<RowList>
					<ActionRow
						Icon={RestartAltIcon}
						label={t("personalReset")}
						disabled={action.pending}
						onChoose={() => save()}
					/>
				</RowList>
			)}
			{action.error && <ErrorLine text={action.error} />}
		</Stack>
	);
}
