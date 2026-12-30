// A skill's instructions, rendered.
import {
	MarkdownBlock,
	MarkdownRoot,
	useMarkdownBlocks,
} from "@earendil-works/elanor-markdown/react";
import { Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import styles from "./skills.module.css";

export function SkillMarkdown({ markdown }: { markdown: string }) {
	const { t } = useMessages(messages);
	const { settled, open } = useMarkdownBlocks(markdown);
	if (!markdown.trim())
		return <Text className={styles["muted"]}>{t("noInstructions")}</Text>;
	return (
		<MarkdownRoot>
			{[...settled, ...open].map((block) => (
				<MarkdownBlock block={block} key={block.start} />
			))}
		</MarkdownRoot>
	);
}
