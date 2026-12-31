import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { DirectMessageNews } from "../contract.ts";
import { messages } from "../messages.ts";
import { placeOf } from "../place.ts";
import styles from "./bots.module.css";
import { Notice } from "./notice.tsx";

/** A direct message from another bot, rendered cleanly in the recipient's home chat. */
export function DirectMessageNotice({ news }: { news: DirectMessageNews }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const target = { kind: "workspace", workspace: placeOf(news.from) } as const;
	return (
		<Notice line={t("directMessageFrom", news.fromName)}>
			<div className={styles["news"]}>
				<p>{news.text}</p>
				<a
					href={links.href(target)}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey) return;
						event.preventDefault();
						links.open(target);
					}}
				>
					{t("openBot", news.fromName)}
				</a>
			</div>
		</Notice>
	);
}
