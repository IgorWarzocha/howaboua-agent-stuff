import { Stack } from "@earendil-works/elanor-react";
import { idOf } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	DescriptionIcon,
	EditIcon,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useThings,
	useRegistry,
	useThing,
	inEffectOf,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { BotKind, FACE_SIZE, PAGES } from "../contract.ts";
import {
	ResidentProfile,
	useResidentPage,
	type ProfileProps,
} from "../shared/roam-resident/profile.ts";
import { placeOf } from "../place.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { DrawPicture } from "./draw.tsx";
import { Face } from "./face.tsx";
import { MaySettings } from "./may.tsx";
import { RestSettings } from "./rest.tsx";
import { ResidentRules } from "./rules.tsx";

const fits = (handle: string) => /^[^\s@]{0,32}$/u.test(handle);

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

type Settings = ThingSettingsProps<typeof BotKind>;
export function BotSettings(props: Settings) {
	const Link = useRegistry(ResidentProfile)?.Link;
	const fields = <BotFields {...props} />;
	return Link && props.held.can.configure ? (
		<Link workspace={props.workspace}>{fields}</Link>
	) : (
		fields
	);
}

export function BotProfile(props: ProfileProps) {
	const workspace = placeOf(props.session);
	const list = useThings(workspace, { kind: BotKind, from: "here" });
	const row =
		list.kind === "ready" ? inEffectOf(list.rows, BotKind.name) : undefined;
	const hold = useThing(
		BotKind,
		workspace,
		row ? idOf(BotKind, row) : undefined,
		[],
	);
	if (!row || hold.kind !== "ready" || !hold.held.can.configure)
		return props.children();
	return (
		<BotFields
			key={row.thing}
			held={hold.held}
			workspace={workspace}
			readOnly={props.readOnly}
			profile={props}
		/>
	);
}

function BotFields({
	held,
	readOnly,
	workspace,
	profile,
}: Pick<Settings, "held" | "readOnly" | "workspace"> & {
	profile?: ProfileProps;
}) {
	const { t } = useMessages(messages);
	const pageLink = useResidentPage(workspace);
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
		return profile?.children() ?? null;
	const now = { handle, about, ...draft };
	const changed = now.handle !== handle || now.about !== about;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowList>
				{readOnly ? (
					<>
						<ValueRow label={t(profile ? "handle" : "name")} value={handle} />
						<ValueRow label={t("about")} value={about} />
					</>
				) : (
					<>
						<InputRow
							label={t(profile ? "handle" : "name")}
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
						<DrawPicture workspace={workspace} />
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
			<ResidentRules
				workspace={workspace}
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
			{profile ? (
				profile.children({
					pages: {
						identity: pages.me,
						members: pages.people,
						decisions: pages.decisions,
						workingRules: pages.workingRules,
						curious: pages.curious,
					},
					adopt: (input, ctx) => configure.adoptPage(input, ctx),
				})
			) : (
				<>
					<RowHeading>{t("pages")}</RowHeading>
					<RowList>
						{PAGES.filter((page) => pages[page]).map((page) => (
							<ValueRow
								Icon={DescriptionIcon}
								{...pageLink(pages[page])}
								description={t(`about_${page}`)}
								key={page}
								label={t(page)}
							/>
						))}
					</RowList>
				</>
			)}
			<RestSettings
				delegated={profile?.naps ?? false}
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
