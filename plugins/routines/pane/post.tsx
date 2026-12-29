import {
	MarkdownBlock,
	MarkdownRoot,
	useMarkdownBlocks,
} from "@earendil-works/elanor-markdown/react";
import styles from "./post.module.css";

/** A routine's own message in the conversation. */
export function Post({ name, text }: { name: string; text: string }) {
	const { settled, open } = useMarkdownBlocks(text);
	return (
		<div className={styles["post"]}>
			<span className={styles["name"]}>{name}</span>
			<MarkdownRoot>
				{[...settled, ...open].map((block) => (
					<MarkdownBlock block={block} key={block.start} />
				))}
			</MarkdownRoot>
		</div>
	);
}
