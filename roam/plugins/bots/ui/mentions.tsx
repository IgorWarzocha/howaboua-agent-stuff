import { Mention } from "@earendil-works/elanor-react";
import {
	collect,
	type FacetSelf,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SmartToyIcon, useHeld } from "@earendil-works/pi-roam/v1/web";
import {
	type ChipProps,
	type MentionTypeEntry,
	type MentionTypePage,
	MentionTypes,
	type SourceProps,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect } from "react";
import { BotMention, Taggable } from "../contract.ts";
import { messages } from "../messages.ts";
import { Face } from "./face.tsx";
import { placeOf } from "../place.ts";

type Subject = { session: SessionId };

/** Right after the chat's own agent, before the people. */
const RANK = 1.25;

function Bots({ query, where, base, report }: SourceProps<Subject>) {
	const hold = useHeld(Taggable, {}, ["bots"]);
	const bots = hold.kind === "ready" ? hold.held.data.bots : undefined;
	const loading = hold.kind === "loading";
	useEffect(() => {
		const typed = query.toLowerCase();
		const found = base
			? (bots ?? []).filter(
					({ name, session }) =>
						session !== where.session && name.toLowerCase().startsWith(typed),
				)
			: [];
		report({
			query,
			done: !base || !loading,
			items: found.map(({ name, session, about, face }) => ({
				key: session,
				subject: { session },
				label: name,
				...(about ? { hint: about } : {}),
				icon: () => <Face face={face} />,
				score: RANK,
			})),
		});
	}, [base, bots, loading, query, report, where.session]);
	return null;
}

const Chip = ({ label, WithTooltip }: ChipProps<Subject>) => (
	<WithTooltip
		render={
			<Mention data-chip-kind="mention" data-mention-type={BotMention.name} />
		}
		tooltip={label}
	>
		{`@${label}`}
	</WithTooltip>
);

/** Bots stand among the people. `mentionType` would give them a group of their own, further down. */
export function mentionBots(self: FacetSelf) {
	const page: MentionTypePage<Subject> = {
		title: messages.message("peopleAndAgents"),
		icon: SmartToyIcon,
		source: Bots,
		chip: Chip,
		open: ({ session }) => ({
			kind: "target",
			target: { kind: "workspace", workspace: placeOf(session) },
		}),
		describe: () => messages.message("aBot"),
	};
	collect(self, MentionTypes, [
		{ type: BotMention, page, group: "people" } as unknown as MentionTypeEntry,
	]);
}
