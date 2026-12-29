import { Stack } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	EditIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { FACE_SIZE, type GuestKind, type Through } from "../contract.ts";
import { messages } from "../messages.ts";
import { ConnectionSettings, useThroughs } from "./connection.tsx";
import { Face } from "./face.tsx";
import styles from "./guests.module.css";

const fits = (handle: string) => /^[^\s@]{1,32}$/u.test(handle);
const LABELS = [
	["agents", "mayAgents"],
	["answer", "mayAnswer"],
] as const;

export function MakeGuest({
	onState,
	prefill,
}: MakeProps<{ handle: string; through?: Through }>) {
	const { t } = useMessages(messages);
	const options = useThroughs();
	const [handle, setHandle] = useState(prefill?.handle ?? "");
	const [through, setThrough] = useState<Through>(prefill?.through ?? "events");
	useMakeState(
		onState,
		() =>
			fits(handle)
				? { kind: "ready", input: { handle, through }, name: handle }
				: { kind: "missing", line: t("nameWrong") },
		[handle, through, t],
	);
	return (
		<RowList>
			<InputRow label={t("name")} onChange={setHandle} value={handle} />
			<PickRow
				label={t("through")}
				onPick={setThrough}
				options={options}
				value={through}
			/>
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

export function GuestSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof GuestKind>) {
	const { t } = useMessages(messages);
	const { configure } = held.can;
	const handle = useWatch(configure?.handle);
	const about = useWatch(configure?.about);
	const face = useWatch(configure?.face);
	const may = useWatch(configure?.may);
	const action = useAction(configure);
	const [draft, setDraft] = useState<{ handle?: string; about?: string }>({});
	const picker = useRef<HTMLInputElement>(null);
	if (
		!configure ||
		handle === undefined ||
		about === undefined ||
		face === undefined ||
		!may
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
						<InputRow
							label={t("about")}
							onChange={(value) => setDraft({ ...draft, about: value })}
							value={now.about}
						/>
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
			<RowHeading>{t("may")}</RowHeading>
			<RowList>
				{LABELS.map(([what, label]) => (
					<SwitchRow
						checked={may[what]}
						disabled={readOnly}
						key={what}
						label={t(label)}
						onChange={(on) =>
							void action.run((ctx) =>
								configure.setMay({ ...may, [what]: on }, ctx),
							)
						}
					/>
				))}
			</RowList>
			{readOnly ? null : <ConnectionSettings held={held} />}
		</Stack>
	);
}
