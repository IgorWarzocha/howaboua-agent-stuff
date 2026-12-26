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
	onEnd,
}: {
	face: string;
	mood?: Mood | undefined;
	/** A drawing to stand still at. */
	at?: string | undefined;
	className: string | undefined;
	onEnd?: () => void;
}) => {
	const sheet = usePetSheet(face);
	const style: CSSProperties = {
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
}: {
	face: string;
	large?: boolean;
	mood?: Mood | undefined;
}) {
	if (!face) return <SmartToyIcon />;
	const size = large ? "large" : "face";
	return isPet(face) ? (
		<Pet className={styles[`${size}Pet`]} face={face} mood={mood} />
	) : (
		<img alt="" className={styles[size]} src={face} />
	);
}
