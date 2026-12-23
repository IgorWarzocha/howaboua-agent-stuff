import { Stack } from "@earendil-works/elanor-react";
import {
	RowHeading,
	RowList,
	SwitchRow,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { DiscordSettings, Surroundings } from "../contract.ts";
import { messages } from "../messages.ts";

type Choice = Pick<DiscordSettings, "allowedChannelIds" | "excludedChannelIds">;

/** The channels the agent hangs out in, by name. */
export function Rooms({
	servers,
	chosen,
	everywhere,
	needsOne,
	named,
	onChange,
}: {
	readonly servers: Surroundings["servers"];
	readonly chosen: Choice;
	readonly everywhere: boolean;
	/** An empty list would mean every channel, so the last one stays on. */
	readonly needsOne?: boolean;
	/** The agent answers everything in the channels it’s given, so they’re named one by one. */
	readonly named?: boolean;
	readonly onChange?:
		| ((choice: Choice, everywhere: boolean) => void)
		| undefined;
}) {
	const { t } = useMessages(messages);
	const { allowedChannelIds: allowed, excludedChannelIds: ignored } = chosen;
	const known = servers.flatMap(({ channels }) => channels);
	const isOn = (id: string) =>
		everywhere ? !ignored.includes(id) : allowed.includes(id);
	const turn = (id: string, on: boolean) =>
		onChange?.(
			everywhere
				? {
						allowedChannelIds: [],
						excludedChannelIds: on
							? ignored.filter((item) => item !== id)
							: [...ignored, id],
					}
				: {
						allowedChannelIds: on
							? [...allowed, id]
							: allowed.filter((item) => item !== id),
						excludedChannelIds: ignored.filter((item) => item !== id),
					},
			everywhere,
		);
	const row = (id: string, label: string, description: string) => (
		<SwitchRow
			key={id}
			label={label}
			{...(description ? { description } : {})}
			checked={isOn(id)}
			disabled={
				!onChange ||
				(needsOne === true && !everywhere && allowed.length === 1 && isOn(id))
			}
			onChange={(on) => turn(id, on)}
		/>
	);
	const unseen = [...allowed, ...ignored].filter(
		(id) => !known.some((channel) => channel.id === id),
	);
	return (
		<Stack align="stretch" gap="small">
			{named ? null : (
				<RowList>
					<SwitchRow
						label={t("roomsAll")}
						description={t("roomsAllNote")}
						checked={everywhere}
						disabled={!onChange}
						onChange={(on) =>
							onChange?.(
								{
									allowedChannelIds: on
										? []
										: known
												.map(({ id }) => id)
												.filter((id) => needsOne && !ignored.includes(id)),
									excludedChannelIds: [],
								},
								on,
							)
						}
					/>
				</RowList>
			)}
			{servers.map(({ id, name, channels }) => (
				<Stack align="stretch" gap="xxSmall" key={id}>
					<RowHeading>{name}</RowHeading>
					<RowList>
						{channels.map((channel) =>
							row(channel.id, "#" + channel.name, channel.category),
						)}
					</RowList>
				</Stack>
			))}
			{unseen.length ? (
				<RowList>{unseen.map((id) => row(id, id, t("roomsUnseen")))}</RowList>
			) : null}
		</Stack>
	);
}
