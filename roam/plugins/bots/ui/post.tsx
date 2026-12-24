import {
	MarkdownBlock,
	MarkdownRoot,
	useMarkdownBlocks,
} from "@earendil-works/elanor-markdown/react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { Taggable } from "../contract.ts";
import styles from "./bots.module.css";
import { Face } from "./face.tsx";

/** What a bot said in a chat. Its name is already above it. */
export function Post({ bot, text }: { bot: SessionId; text: string }) {
	const { settled, open } = useMarkdownBlocks(text);
	const hold = useHeld(Taggable, {}, ["bots"]);
	const face =
		hold.kind === "ready"
			? hold.held.data.bots.find(({ session }) => session === bot)?.face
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
