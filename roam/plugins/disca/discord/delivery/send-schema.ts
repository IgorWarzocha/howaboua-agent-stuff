import {
	arr,
	bool,
	described,
	int,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";

const file = obj({
	path: described(str(), "Non-hidden workspace file outside private state"),
	description: opt(str()),
	spoiler: opt(bool()),
});

const button = obj({
	label: str(),
	prompt: opt(described(str(), "What you receive on click")),
	style: opt(oneOf("primary", "secondary", "success", "danger")),
	url: opt(str()),
	modal: opt(
		obj({
			title: str(),
			label: str(),
			prompt: opt(
				described(str(), "What you receive before the submitted text"),
			),
			placeholder: opt(str()),
			required: opt(bool()),
		}),
	),
});

export const discordToolSchema = obj({
	channel: opt(
		described(
			str(),
			"current (default), #name, channel ID, dm or dm:<user-id>. Stay in the current channel from a DM",
		),
	),
	replyTo: opt(described(str(), "mN message handle")),
	message: opt(str()),
	title: opt(str()),
	card: opt(described(bool(), "Discord card layout")),
	spec: opt(
		described(
			str(),
			"Standalone json-render chat spec as JSON; Button value or id becomes click prompt",
		),
	),
	files: opt(arr(file, { max: 10 })),
	buttons: opt(arr(button, { max: 5 })),
	select: opt(
		obj({
			placeholder: str(),
			options: arr(
				obj({
					label: str(),
					prompt: opt(described(str(), "What you receive when selected")),
					description: opt(str()),
				}),
				{ min: 1, max: 25 },
			),
			minValues: opt(int({ min: 0, max: 25 })),
			maxValues: opt(int({ min: 1, max: 25 })),
		}),
	),
	poll: opt(
		obj({
			question: str(),
			answers: arr(str(), { min: 2, max: 10 }),
			durationHours: opt(int({ min: 1, max: 24 * 32 })),
			allowMultiselect: opt(bool()),
		}),
	),
	reaction: opt(
		obj({
			to: described(str(), "mN message handle"),
			emoji: described(str(), "The character, or :name: of a server emoji"),
		}),
	),
});

export type DiscordToolInput = Static<typeof discordToolSchema>;

const deliveryResultSchema = obj({
	messageId: opt(str()),
	messageIds: arr(str()),
	sentFiles: num(),
	sentText: bool(),
	reacted: bool(),
});

export type DiscordDeliveryResult = Omit<
	Static<typeof deliveryResultSchema>,
	"messageId"
> & { messageId?: string | undefined };
