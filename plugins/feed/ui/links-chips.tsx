import {
	ChatBubbleIcon,
	DescriptionIcon,
	FolderIcon,
	LinkIcon,
	OpenInNewIcon,
	useLinks,
} from "@earendil-works/pi-roam/v1/web";
import type { LinkAttachment } from "../contract.ts";
import { safeExternalUrl } from "./format.ts";
import styles from "./post.module.css";

export function LinksChips({
	links,
}: {
	readonly links: readonly LinkAttachment[];
}) {
	const roamLinks = useLinks();
	const chipLinks = links.filter((link) => !link.preview);
	if (chipLinks.length === 0) return null;

	return (
		<div className={styles["linksRow"]}>
			{chipLinks.map((link, index) => {
				const key = `${link.kind}-${index}-${link.label}`;
				if (link.kind === "url") {
					const safe = safeExternalUrl(link.url);
					if (!safe) return null;
					return (
						<a
							className={styles["linkChip"]}
							href={safe}
							key={key}
							rel="noreferrer"
							target="_blank"
						>
							<LinkIcon />
							<span>{link.label}</span>
							<OpenInNewIcon />
						</a>
					);
				}
				if (link.kind === "session" && link.session) {
					const target = {
						kind: "workspace" as const,
						workspace: link.session as unknown as NonNullable<
							typeof link.workspace
						>,
					};
					return (
						<a
							className={styles["linkChip"]}
							href={roamLinks.href(target)}
							key={key}
							onClick={(event) => {
								event.preventDefault();
								roamLinks.open(target);
							}}
						>
							<ChatBubbleIcon />
							<span>{link.label}</span>
						</a>
					);
				}
				if (link.kind === "workspace" && link.workspace) {
					const target = {
						kind: "workspace" as const,
						workspace: link.workspace,
					};
					return (
						<a
							className={styles["linkChip"]}
							href={roamLinks.href(target)}
							key={key}
							onClick={(event) => {
								event.preventDefault();
								roamLinks.open(target);
							}}
						>
							<FolderIcon />
							<span>{link.label}</span>
						</a>
					);
				}
				if (link.kind === "document" && link.workspace && link.thing) {
					const target = {
						kind: "thing" as const,
						workspace: link.workspace,
						thing: link.thing,
					};
					return (
						<a
							className={styles["linkChip"]}
							href={roamLinks.href(target)}
							key={key}
							onClick={(event) => {
								event.preventDefault();
								roamLinks.open(target);
							}}
						>
							<DescriptionIcon />
							<span>{link.label}</span>
						</a>
					);
				}
				return null;
			})}
		</div>
	);
}
