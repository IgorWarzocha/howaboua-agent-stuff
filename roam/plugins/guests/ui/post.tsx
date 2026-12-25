import {
	MarkdownBlock,
	MarkdownRoot,
	useMarkdownBlocks,
} from "@earendil-works/elanor-markdown/react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { Taggable } from "../contract.ts";
import { Face } from "./face.tsx";
import styles from "./guests.module.css";

/** What a guest said in a chat. Its name is already above it. */
export function Post({ guest, text }: { guest: ThingId; text: string }) {
	const { settled, open } = useMarkdownBlocks(text);
	const hold = useHeld(Taggable, {}, ["guests"]);
	const face =
		hold.kind === "ready"
			? hold.held.data.guests.find((item) => item.guest === guest)?.face
			: undefined;
	return (
		<div className={styles["post"]}>
			{face ? <Face face={face} large /> : null}
			<div>
				<MarkdownRoot>
					{[...settled, ...open].map((block) => (
						<MarkdownBlock block={block} key={block.start} />
					))}
				</MarkdownRoot>
			</div>
		</div>
	);
}
