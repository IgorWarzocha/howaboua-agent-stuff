import { Mention } from "@earendil-works/elanor-react";
import {
	collect,
	type FacetSelf,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { GroupIcon, useHeld } from "@earendil-works/pi-roam/v1/web";
import {
	type ChipProps,
	type MentionTypeEntry,
	type MentionTypePage,
	MentionTypes,
	type SourceProps,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect } from "react";
import { GuestMention, Taggable } from "../contract.ts";
import { messages } from "../messages.ts";
import { Face } from "./face.tsx";

type Subject = { guest: ThingId };

/** After the chat's own agent, before the people. */
const RANK = 1.2;

function Guests({ query, base, report }: SourceProps<Subject>) {
	const hold = useHeld(Taggable, {}, ["guests"]);
	const guests = hold.kind === "ready" ? hold.held.data.guests : undefined;
	const loading = hold.kind === "loading";
	useEffect(() => {
		const typed = query.toLowerCase();
		const found = base
			? (guests ?? []).filter(({ name }) =>
					name.toLowerCase().startsWith(typed),
				)
			: [];
		report({
			query,
			done: !base || !loading,
			items: found.map(({ name, guest, about, face }) => ({
				key: guest,
				subject: { guest },
				label: name,
				...(about ? { hint: about } : {}),
				icon: () => <Face face={face} />,
				score: RANK,
			})),
		});
	}, [base, guests, loading, query, report]);
	return null;
}

const Chip = ({ label, WithTooltip }: ChipProps<Subject>) => (
	<WithTooltip
		render={
			<Mention data-chip-kind="mention" data-mention-type={GuestMention.name} />
		}
		tooltip={label}
	>
		{`@${label}`}
	</WithTooltip>
);

/** Guests stand among the people. `mentionType` would give them a group of their own, further down. */
export function mentionGuests(self: FacetSelf) {
	const page: MentionTypePage<Subject> = {
		title: messages.message("peopleAndAgents"),
		icon: GroupIcon,
		source: Guests,
		chip: Chip,
		describe: () => messages.message("aGuest"),
	};
	collect(self, MentionTypes, [
		{
			type: GuestMention,
			page,
			group: "people",
		} as unknown as MentionTypeEntry,
	]);
}
