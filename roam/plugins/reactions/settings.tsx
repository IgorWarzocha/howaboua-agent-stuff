import { Stack } from "@earendil-works/elanor-react";
import { type Context } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	CheckIcon,
	ConfirmSheet,
	DeleteIcon,
	ErrorLine,
	HowToVoteIcon,
	InputRow,
	PickRow,
	RestartAltIcon,
	RowList,
	RowNote,
	RowSheet,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { readReactions, type ReactionsSettingsKind } from "./contract.ts";
import { settingsMessages } from "./messages.ts";
import { Shortcut, shortcutLabel } from "./shortcut.tsx";
import { defaultReactions, type Reaction } from "./shared/settings.ts";

type Settings = ThingSettingsProps<typeof ReactionsSettingsKind>;
type Edit = { base: string; item: Reaction | undefined };
export function ReactionSettings({ held, readOnly }: Settings) {
	const { t } = useMessages(settingsMessages);
	const configure = held.can.configure;
	const saved = useWatch(configure?.reactions);
	const [edit, setEdit] = useState<Edit>();
	const [reset, setReset] = useState(false);
	if (!configure || saved === undefined) return null;
	const list = readReactions(saved);
	const write = (items: readonly Reaction[], ctx: Context) =>
		configure.setReactions({ reactions: JSON.stringify(items) }, ctx);
	return (
		<Stack gap="xxSmall">
			<RowNote>{t(list.length ? "intro" : "empty")}</RowNote>
			<RowList>
				{list.map((item) => (
					<ValueRow
						key={item.id}
						label={item.icon + "  " + item.label}
						description={
							item.shortcut ? shortcutLabel(item.shortcut) : undefined
						}
						value={t(item.startTurn ? "now" : "later")}
						{...(!readOnly && {
							onChoose: () => setEdit({ base: saved, item }),
						})}
					/>
				))}
				{!readOnly && (
					<ActionRow
						label={t("add")}
						Icon={AddIcon}
						onChoose={() => setEdit({ base: saved, item: undefined })}
					/>
				)}
			</RowList>
			{!readOnly &&
				JSON.stringify(list) !== JSON.stringify(defaultReactions) && (
					<RowList>
						<ActionRow
							label={t("restore")}
							Icon={RestartAltIcon}
							onChoose={() => setReset(true)}
						/>
					</RowList>
				)}
			{!readOnly && reset && (
				<ConfirmSheet
					title={t("resetTitle")}
					text={t("resetNote")}
					act={t("restore")}
					onClose={() => setReset(false)}
					onConfirm={(ctx) => write(defaultReactions, ctx)}
				/>
			)}
			{!readOnly && edit && (
				<RowSheet
					Icon={HowToVoteIcon}
					title={t(edit.item ? "edit" : "add")}
					line={null}
					onClose={() => setEdit(undefined)}
				>
					{({ close }) => (
						<Editor
							item={edit.item}
							list={list}
							stale={saved !== edit.base}
							save={write}
							close={close}
						/>
					)}
				</RowSheet>
			)}
		</Stack>
	);
}

function Editor({
	item,
	list,
	stale,
	save,
	close,
}: {
	item: Reaction | undefined;
	list: Reaction[];
	stale: boolean;
	save: (items: Reaction[], ctx: Context) => Promise<string>;
	close: () => void;
}) {
	const { t } = useMessages(settingsMessages);
	const action = useAction();
	const [icon, setIcon] = useState(item?.icon ?? "");
	const [label, setLabel] = useState(item?.label ?? "");
	const [start, setStart] = useState(item?.startTurn ?? false);
	const [shortcut, setShortcut] = useState(item?.shortcut);
	const [position, setPosition] = useState(() =>
		item ? list.findIndex((r) => r.id === item.id) : list.length,
	);
	const others = list.filter((r) => r.id !== item?.id);
	const sameIcon = others.find((r) => r.icon === icon.trim());
	const sameKey = shortcut && others.find((r) => r.shortcut === shortcut);
	const [problem, setProblem] = useState<string>();
	const problemText = stale
		? t("stale")
		: sameIcon
			? t("duplicateIcon", sameIcon.label)
			: sameKey
				? t("duplicateKey", sameKey.label)
				: problem;
	const error = problemText ?? action.error;
	async function commit(remove: boolean) {
		if (action.pending || stale) return;
		if (!remove) {
			if (sameIcon || sameKey || !label.trim() || !icon.trim()) return;
			const next = {
				id: item?.id ?? crypto.randomUUID(),
				icon: icon.trim(),
				label: label.trim(),
				...(start && { startTurn: true }),
				...(shortcut && { shortcut }),
			};
			try {
				readReactions(JSON.stringify([next]));
			} catch {
				setProblem(t("invalid"));
				return;
			}
			const updated = others.toSpliced(position, 0, next);
			return submit(updated);
		}
		return submit(others);
	}
	async function submit(items: Reaction[]) {
		const result = await action.run((ctx) => save(items, ctx));
		if (result.kind === "done") close();
	}
	return (
		<Stack gap="small">
			<RowList>
				<InputRow
					label={t("icon")}
					placeholder="👍"
					value={icon}
					onChange={(value) => {
						setIcon(value);
						setProblem(undefined);
					}}
				/>
				<InputRow
					label={t("label")}
					placeholder="Verify"
					value={label}
					onChange={(value) => {
						setLabel(value);
						setProblem(undefined);
					}}
					onSubmit={() => void commit(false)}
				/>
				{others.length > 0 && (
					<PickRow
						presentation="dropdown"
						label={t("position")}
						options={Array.from({ length: others.length + 1 }, (_, i) => ({
							value: String(i),
							label: String(i + 1),
						}))}
						value={String(position)}
						onPick={(value) => setPosition(Number(value))}
					/>
				)}
			</RowList>
			<RowList>
				<SwitchRow
					label={t("now")}
					description={t("immediate")}
					checked={start}
					onChange={setStart}
				/>
				<Shortcut value={shortcut} change={setShortcut} />
			</RowList>
			{error && <ErrorLine text={error} />}
			<RowList>
				<ActionRow
					Icon={CheckIcon}
					label={t(item ? "save" : "add")}
					disabled={
						action.pending || !!problemText || !icon.trim() || !label.trim()
					}
					onChoose={() => void commit(false)}
				/>
				{item && (
					<ActionRow
						danger
						Icon={DeleteIcon}
						label={t("remove")}
						disabled={action.pending || stale}
						onChoose={() => void commit(true)}
					/>
				)}
			</RowList>
		</Stack>
	);
}
