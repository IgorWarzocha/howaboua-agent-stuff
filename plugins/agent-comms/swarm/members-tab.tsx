import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { Timestamp } from "../board/board-feed.tsx";
import { messages } from "../messages.ts";
import { CrewDot } from "./crew-dot.tsx";
import type { CrewMember } from "./crew.ts";
import css from "./swarm.module.css";

/** Every agent, what it does right now and what it said last. Pressing one opens its conversation. */
export function MembersTab({ crew }: { readonly crew: readonly CrewMember[] }) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	return (
		<div className={css["scroll"]} data-swarm-members="">
			{crew.map((member) => (
				<button
					className={css["member"]}
					data-state={member.state}
					disabled={!open}
					key={member.conversation}
					onClick={() => open?.(member.conversation)}
					title={t("openConversation")}
					type="button"
				>
					<span className={css["memberLine"]}>
						<CrewDot state={member.state} />
						<strong>{member.name}</strong>
						<span className={css["doing"]}>
							<Doing run={member.run} />
						</span>
						{member.lastPost ? (
							<Timestamp at={member.lastPost.createdAt} />
						) : null}
					</span>
					{member.lastPost ? (
						<span className={css["said"]}>{member.lastPost.text}</span>
					) : null}
				</button>
			))}
		</div>
	);
}

function Doing({ run }: { readonly run: CrewMember["run"] }) {
	const { t } = useMessages(messages);
	if (run?.kind === "failed") return run.detail ?? run.reason;
	if (run?.kind !== "busy") return null;
	switch (run.work?.step.kind) {
		case "tools":
			return [
				...new Set(run.work.step.names.map((name) => name.split("__").at(-1))),
			].join(", ");
		case "compacting":
			return t("compacting");
		case "thinking":
			return t("thinking");
		default:
			return null;
	}
}
