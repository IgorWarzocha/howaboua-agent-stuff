import { SmartToyIcon } from "@earendil-works/pi-roam/v1/web";
import type { CSSProperties } from "react";
import { isPet, type Mood } from "../pet.ts";
import styles from "./bots.module.css";
import { usePetSheet } from "./pet-sheet.ts";

/** One drawing of an animated bot, or a whole mood. */
export const Pet = ({
	face,
	mood,
	at,
	className,
	style: extraStyle,
	onEnd,
}: {
	face: string;
	mood?: Mood | undefined;
	/** A drawing to stand still at. */
	at?: string | undefined;
	className: string | undefined;
	style?: CSSProperties | undefined;
	onEnd?: () => void;
}) => {
	const sheet = usePetSheet(face);
	const style: CSSProperties = {
		...extraStyle,
		...(sheet ? { backgroundImage: `url("${sheet}")` } : {}),
		...(at ? { backgroundPosition: at } : {}),
	};
	return (
		<span
			aria-hidden
			className={`${styles["pet"]} ${className}`}
			data-pet-mood={at ? undefined : mood}
			onAnimationEnd={onEnd}
			style={style}
		/>
	);
};

export function Face({
	face,
	large,
	mood,
	size,
}: {
	face: string;
	large?: boolean;
	mood?: Mood | undefined;
	size?: number | undefined;
}) {
	if (!face)
		return size ? (
			<SmartToyIcon style={{ fontSize: size }} />
		) : (
			<SmartToyIcon />
		);
	const preset = large ? "large" : "face";
	if (isPet(face)) {
		return (
			<Pet
				className={size ? undefined : styles[`${preset}Pet`]}
				face={face}
				mood={mood}
				style={size ? ({ "--pet": `${size}px` } as CSSProperties) : undefined}
			/>
		);
	}
	return (
		<img
			alt=""
			className={styles[preset]}
			src={face}
			style={size ? { inlineSize: size, blockSize: size } : undefined}
		/>
	);
}
