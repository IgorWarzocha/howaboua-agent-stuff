import { Popover } from "@earendil-works/elanor-react";
import {
	type SessionId,
	type WorkspaceId,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import {
	useHeld,
	useHeldEach,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import { placeOf } from "../place.ts";
import { ThreadsPage } from "../threads.ts";
import styles from "./bots.module.css";

export function ThreadBadge({ bot }: { bot: SessionId }) {
	const page = useHeld(ThreadsPage, { bot }, ["sessions"]);
	const sessions = page.kind === "ready" ? page.held.data.sessions : [];
	const holds = useHeldEach(
		Workspace,
		sessions.map((session) => ({ workspace: placeOf(session) })),
		["info", "activity"],
	);
	const active = holds.flatMap((hold) => {
		if (hold.kind !== "ready") return [];
		const { info, activity } = hold.held.data;
		return info.present && activity.attention === "working" ? [info] : [];
	});
	return active.length ? <ThreadList threads={active} /> : null;
}

function ThreadList({
	threads,
}: {
	threads: readonly { workspace: WorkspaceId; name: string }[];
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [open, setOpen] = useState(false);
	const label = t("activeThreads", threads.length);
	return (
		<Popover.Root open={open} onOpenChange={setOpen}>
			<Popover.Trigger
				className={styles["threadCount"]}
				aria-label={label}
				title={label}
			>
				{threads.length}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side="top" align="end" sideOffset={6}>
					<Popover.Popup
						aria-label={label}
						className={styles["threads"]}
						onPointerDown={(event) => event.stopPropagation()}
					>
						{threads.map(({ workspace, name }) => {
							const target = { kind: "workspace", workspace } as const;
							return (
								<a
									key={workspace}
									href={links.href(target)}
									onClick={(event) => {
										if (
											event.metaKey ||
											event.ctrlKey ||
											event.shiftKey ||
											event.altKey
										)
											return;
										event.preventDefault();
										setOpen(false);
										links.open(target);
									}}
								>
									<span>{name || t("unnamedThread")}</span>
									<small>{t("threadWorking")}</small>
								</a>
							);
						})}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
