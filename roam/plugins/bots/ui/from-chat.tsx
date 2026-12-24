import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ChatNews, Line } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { placeOf } from "../place.ts";

const Lines = ({ lines }: { lines: readonly Line[] }) =>
	lines.map(({ entry, who, text }) => (
		<p key={entry}>
			<strong>{who}</strong> {text}
		</p>
	));

/** What a bot was told, in its own chat. */
export function FromChatNews({ news }: { news: ChatNews }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const target = { kind: "workspace", workspace: placeOf(news.chat) } as const;
	return (
		<div className={styles["news"]}>
			{news.by ? (
				<a
					href={links.href(target)}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey) return;
						event.preventDefault();
						links.open(target);
					}}
				>
					{t("tagged", news.by)}
				</a>
			) : null}
			{news.before?.length ? (
				<div className={styles["before"]}>
					<Lines lines={news.before} />
				</div>
			) : null}
			<Lines lines={news.lines} />
		</div>
	);
}
