import { IconButton } from "@earendil-works/elanor-react";
import {
	DeleteIcon,
	EditIcon,
	ErrorLine,
	type Held,
	ImageIcon,
	useAction,
	useHeld,
	useMe,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useRef } from "react";
import { messages } from "./messages.ts";
import { Picture } from "./picture.ts";
import type { PictureProps } from "./shared/roam-person-picture/picture.ts";
import s from "./picture.module.css";

async function thumbnail(file: File) {
	const image = await createImageBitmap(file);
	try {
		const side = Math.min(image.width, image.height);
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 192;
		const paint = canvas.getContext("2d");
		if (!paint) throw new Error();
		paint.fillStyle = "#fff";
		paint.fillRect(0, 0, 192, 192);
		paint.imageSmoothingQuality = "high";
		paint.drawImage(
			image,
			(image.width - side) / 2,
			(image.height - side) / 2,
			side,
			side,
			0,
			0,
			192,
			192,
		);
		return canvas.toDataURL("image/jpeg", 0.9);
	} finally {
		image.close();
	}
}

function Photo({ url }: { url: string }) {
	return <img data-person-picture="" className={s["photo"]} src={url} alt="" />;
}

export function PersonPhoto({ person, fallback }: PictureProps) {
	const hold = useHeld(Picture, { person }, ["url"]);
	const url = hold.kind === "ready" ? hold.held.data.url : "";
	return url ? <Photo url={url} /> : fallback;
}

export function PictureRow() {
	const me = useMe();
	const hold = useHeld(
		Picture,
		me?.kind === "person" ? { person: me.person } : undefined,
		["url"],
	);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return hold.kind === "ready" ? <Editor held={hold.held} /> : null;
}

function Editor({ held }: { held: Held<typeof Picture, readonly ["url"]> }) {
	const { t } = useMessages(messages);
	const { url } = held.data;
	const picker = useRef<HTMLInputElement>(null);
	const action = useAction(held);
	const label = t(url ? "pictureChange" : "pictureAdd");
	function save(file: File | null) {
		void action.run(async (ctx) => {
			let value = "";
			if (file) {
				try {
					value = await thumbnail(file);
				} catch {
					throw new Error(t("pictureInvalid"));
				}
			}
			await held.plain.set({ url: value }, ctx);
		});
	}
	return (
		<>
			<ValueRow
				label={t("picture")}
				description={t("pictureAudience")}
				control={
					<div className={s["controls"]}>
						{url && (
							<div className={s["preview"]}>
								<Photo url={url} />
							</div>
						)}
						<input
							hidden
							type="file"
							accept="image/jpeg,image/png,image/webp,image/avif"
							data-picture-picker=""
							ref={picker}
							onChange={(e) => {
								const file = e.currentTarget.files?.[0];
								e.currentTarget.value = "";
								if (file) save(file);
							}}
						/>
						<IconButton
							aria-label={label}
							title={label}
							disabled={action.pending}
							onClick={() => picker.current?.click()}
						>
							{url ? <EditIcon /> : <ImageIcon />}
						</IconButton>
						{url && (
							<IconButton
								aria-label={t("pictureRemove")}
								title={t("pictureRemove")}
								disabled={action.pending}
								onClick={() => save(null)}
							>
								<DeleteIcon />
							</IconButton>
						)}
					</div>
				}
			/>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}
