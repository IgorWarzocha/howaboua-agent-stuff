import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ChatNews, Line } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { Notice } from "./notice.tsx";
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
		<Notice line={news.by ? t("tagged", news.by, news.name) : news.name}>
			<div className={styles["news"]}>
				<Lines lines={[...(news.before ?? []), ...news.lines]} />
				<a
					href={links.href(target)}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey) return;
						event.preventDefault();
						links.open(target);
					}}
				>
					{t("openChat")}
				</a>
			</div>
		</Notice>
	);
}
