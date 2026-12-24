import { Stack } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { type BotKind, FACE_SIZE, PAGES } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { Face } from "./face.tsx";
import { MaySettings } from "./may.tsx";
import { RestSettings } from "./rest.tsx";
import { RulesSettings } from "./rules.tsx";

const fits = (handle: string) => /^[^\s@]{0,32}$/u.test(handle);

export function MakeBot({ onState, prefill }: MakeProps<{ handle: string }>) {
	const { t } = useMessages(messages);
	const [handle, setHandle] = useState(prefill?.handle ?? "");
	useMakeState(
		onState,
		() =>
			fits(handle)
				? {
						kind: "ready",
						input: { handle },
						...(handle ? { name: handle } : {}),
					}
				: { kind: "missing", line: t("nameWrong") },
		[handle, t],
	);
	return (
		<RowList>
			<InputRow label={t("name")} onChange={setHandle} value={handle} />
			<RowNote>{t("makeNote")}</RowNote>
		</RowList>
	);
}

/** Small enough to travel with every list the bot is in. */
async function shrink(file: File) {
	const image = await createImageBitmap(file);
	const side = Math.min(image.width, image.height);
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = FACE_SIZE;
	canvas
		.getContext("2d")
		?.drawImage(
			image,
			(image.width - side) / 2,
			(image.height - side) / 2,
			side,
			side,
			0,
			0,
			FACE_SIZE,
			FACE_SIZE,
		);
	return canvas.toDataURL("image/webp", 0.85);
}

export function BotSettings({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof BotKind>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { configure } = held.can;
	const handle = useWatch(configure?.handle);
	const about = useWatch(configure?.about);
	const face = useWatch(configure?.face);
	const pages = useWatch(configure?.pages);
	const rest = useWatch(configure?.rest);
	const rules = useWatch(configure?.rules);
	const may = useWatch(configure?.may);
	const action = useAction(configure);
	const [draft, setDraft] = useState<{ handle?: string; about?: string }>({});
	const picker = useRef<HTMLInputElement>(null);
	if (
		!configure ||
		handle === undefined ||
		about === undefined ||
		face === undefined ||
		!rest ||
		rules === undefined ||
		!may ||
		!pages
	)
		return null;
	const now = { handle, about, ...draft };
	const changed = now.handle !== handle || now.about !== about;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowList>
				{readOnly ? (
					<>
						<ValueRow label={t("name")} value={handle} />
						<ValueRow label={t("about")} value={about} />
					</>
				) : (
					<>
						<InputRow
							label={t("name")}
							onChange={(value) => setDraft({ ...draft, handle: value })}
							value={now.handle}
						/>
						<RowNote>{t("nameNote")}</RowNote>
						<InputRow
							label={t("about")}
							onChange={(value) => setDraft({ ...draft, about: value })}
							value={now.about}
						/>
						<RowNote>{t("aboutNote")}</RowNote>
						<ActionRow
							Icon={() => (face ? <Face face={face} /> : <EditIcon />)}
							label={t(face ? "pictureChange" : "pictureAdd")}
							onChoose={() => picker.current?.click()}
						/>
						<input
							accept="image/*"
							className={styles["hidden"]}
							onChange={({ currentTarget }) => {
								const file = currentTarget.files?.[0];
								currentTarget.value = "";
								if (file)
									void action.run(async (ctx) =>
										configure.introduce({ face: await shrink(file) }, ctx),
									);
							}}
							ref={picker}
							type="file"
						/>
						{changed ? (
							<ActionRow
								disabled={
									!fits(now.handle) || now.about.length > 80 || action.pending
								}
								Icon={CheckIcon}
								label={t("save")}
								onChoose={() =>
									void action.run(async (ctx) => {
										await configure.introduce(now, ctx);
										setDraft({});
									})
								}
							/>
						) : null}
					</>
				)}
			</RowList>
			{action.error ? <ErrorLine text={action.error} /> : null}
			<RulesSettings
				busy={action.pending}
				rules={rules}
				save={
					readOnly
						? undefined
						: (next) =>
								void action.run(async (ctx) =>
									configure.setRules({ rules: next }, ctx),
								)
				}
			/>
			<MaySettings
				may={may}
				save={
					readOnly
						? undefined
						: (next) =>
								void action.run(async (ctx) => configure.setMay(next, ctx))
				}
			/>
			<RowHeading>{t("pages")}</RowHeading>
			<RowList>
				{PAGES.filter((page) => pages[page]).map((page) => (
					<ActionRow
						Icon={DescriptionIcon}
						href={links.href({ kind: "thing", workspace, thing: pages[page] })}
						key={page}
						label={t(page)}
					/>
				))}
				<RowNote>{t("pagesNote")}</RowNote>
			</RowList>
			<RestSettings
				busy={action.pending}
				rest={rest}
				save={
					readOnly
						? undefined
						: (next) =>
								void action.run(async (ctx) => configure.setRest(next, ctx))
				}
			/>
		</Stack>
	);
}
