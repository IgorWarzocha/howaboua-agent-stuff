import { IconButton, Stack } from "@earendil-works/elanor-react";
import { type Context } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	CheckIcon,
	CloseIcon,
	ConfirmSheet,
	DeleteIcon,
	ErrorLine,
	InputRow,
	RestartAltIcon,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { Fragment, useState } from "react";
import { readReactions, type ReactionsSettingsKind } from "./contract.ts";
import { EmojiSearch, expandShortcode } from "./emoji-search.tsx";
import { settingsMessages } from "./messages.ts";
import styles from "./reactions.module.css";
import { Shortcut, shortcutLabel } from "./shortcut.tsx";
import { defaultReactions, type Reaction } from "./shared/settings.ts";

type Settings = ThingSettingsProps<typeof ReactionsSettingsKind>;
type Edit = { base: string; id: string | undefined };
export function ReactionSettings({ held, readOnly }: Settings) {
	const configure = held.can.configure;
	const saved = useWatch(configure?.reactions);
	if (!configure || saved === undefined) return null;
	const list = readReactions(saved);
	const write = (items: readonly Reaction[], ctx: Context) =>
		configure.setReactions({ reactions: JSON.stringify(items) }, ctx);
	return (
		<ReactionList
			list={list}
			readOnly={readOnly}
			write={write}
			reset={(ctx) => write(defaultReactions, ctx)}
		/>
	);
}

export function ReactionList({
	list,
	readOnly,
	write,
	reset,
	personal = false,
}: {
	list: Reaction[];
	readOnly: boolean;
	write: (items: Reaction[], ctx: Context) => Promise<unknown>;
	reset: (ctx: Context) => Promise<unknown>;
	personal?: boolean;
}) {
	const { t } = useMessages(settingsMessages);
	const [edit, setEdit] = useState<Edit>();
	const [confirm, setConfirm] = useState(false);
	const saved = JSON.stringify(list);
	const editor = (current: Edit, item: Reaction | undefined) => (
		<div className={styles["editor"]}>
			<Editor
				key={current.id}
				personal={personal}
				item={item}
				list={list}
				stale={saved !== current.base}
				save={write}
				close={() => setEdit(undefined)}
			/>
		</div>
	);
	return (
		<Stack gap="xxSmall">
			{!personal && <RowNote>{t(list.length ? "intro" : "empty")}</RowNote>}
			<RowList>
				{list.map((item) => (
					<Fragment key={item.id}>
						<ValueRow
							label={item.icon + "  " + item.label}
							description={
								item.shortcut ? shortcutLabel(item.shortcut) : undefined
							}
							value={t(item.startTurn ? "now" : "later")}
							{...(!readOnly && {
								onChoose: () =>
									setEdit(
										edit?.id === item.id
											? undefined
											: { base: saved, id: item.id },
									),
							})}
						/>
						{!readOnly && edit?.id === item.id && editor(edit, item)}
					</Fragment>
				))}
				{!readOnly &&
					(edit && edit.id === undefined ? (
						editor(edit, undefined)
					) : (
						<ActionRow
							label={t("add")}
							Icon={AddIcon}
							onChoose={() => setEdit({ base: saved, id: undefined })}
						/>
					))}
			</RowList>
			{!readOnly &&
				(personal || saved !== JSON.stringify(defaultReactions)) && (
					<RowList>
						<ActionRow
							label={t(personal ? "follow" : "restore")}
							Icon={RestartAltIcon}
							onChoose={() => setConfirm(true)}
						/>
					</RowList>
				)}
			{!readOnly && confirm && (
				<ConfirmSheet
					title={t(personal ? "forgetTitle" : "resetTitle")}
					text={t(personal ? "forgetNote" : "resetNote")}
					act={t(personal ? "follow" : "restore")}
					onClose={() => setConfirm(false)}
					onConfirm={reset}
				/>
			)}
		</Stack>
	);
}

function Editor({
	personal,
	item,
	list,
	stale,
	save,
	close,
}: {
	personal: boolean;
	item: Reaction | undefined;
	list: Reaction[];
	stale: boolean;
	save: (items: Reaction[], ctx: Context) => Promise<unknown>;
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
	function changeIcon(value: string) {
		setIcon(expandShortcode(value));
		setProblem(undefined);
	}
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
					onChange={changeIcon}
					end={<EmojiSearch choose={changeIcon} />}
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
					<ValueRow
						label={t("position")}
						control={
							<span className={styles["move"]}>
								{t("place", position + 1, others.length + 1)}
								<IconButton
									aria-label={t("earlier")}
									title={t("earlier")}
									hierarchy="tertiary"
									disabled={position === 0}
									onClick={() => setPosition(position - 1)}
								>
									<ArrowUpwardIcon />
								</IconButton>
								<IconButton
									aria-label={t("laterPlace")}
									title={t("laterPlace")}
									hierarchy="tertiary"
									disabled={position === others.length}
									onClick={() => setPosition(position + 1)}
								>
									<ArrowDownwardIcon />
								</IconButton>
							</span>
						}
					/>
				)}
			</RowList>
			<RowList>
				<SwitchRow
					label={t("startTurn")}
					description={t(personal ? "personalImmediate" : "immediate")}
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
				<ActionRow Icon={CloseIcon} label={t("cancel")} onChoose={close} />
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
