import {
	Button,
	ButtonLink,
	Notice,
	Stack,
	Text,
} from "@earendil-works/elanor-react";
import {
	ActionRow,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { AgentSettings } from "../contract.ts";
import { messages } from "../messages.ts";
import { Rooms } from "./rooms.tsx";
import { type Configure, useSurroundings } from "./surroundings.ts";

const PORTAL = "https://discord.com/developers/applications";
const ID = /^[1-9]\d{0,19}$/u;

function ToDiscord({
	href,
	quiet,
	children,
}: {
	readonly href: string;
	readonly quiet?: boolean;
	readonly children: ReactNode;
}) {
	return (
		<ButtonLink
			hierarchy={quiet ? "tertiary" : "secondary"}
			href={href}
			rel="noopener noreferrer"
			target="_blank"
		>
			{children}
		</ButtonLink>
	);
}

/** From no bot to one that is in the room, a step at a time. The token goes to the vault as soon as Discord knows it. */
export function OwnBotForm({
	settings,
	configure,
	saved,
	busy,
	onConnect,
	decline,
}: {
	readonly settings: AgentSettings;
	readonly configure: Configure;
	readonly saved: boolean;
	readonly busy: boolean;
	readonly onConnect: (settings: AgentSettings) => void;
	readonly decline: ReactNode;
}) {
	const { t } = useMessages(messages);
	const { discord, name } = settings;
	const action = useAction(configure);
	const [token, setToken] = useState("");
	const [bot, setBot] = useState(saved ? "saved" : undefined);
	const [chosen, setChosen] = useState({
		allowedChannelIds: discord.allowedChannelIds,
		excludedChannelIds: discord.excludedChannelIds,
	});
	const [everywhere, setEverywhere] = useState(false);
	const [owner, setOwner] = useState<string>();
	const { seen, error, look } = useSurroundings(configure, bot, true);

	if (bot === undefined) {
		const next = () =>
			void action
				.run((ctx) => configure.setSecret({ name: "bot", value: token }, ctx))
				.then((result) => {
					if (result.kind !== "done") return;
					setToken("");
					setBot("new " + Date.now());
				});
		return (
			<Stack align="stretch" gap="medium">
				<Stack align="start" gap="xSmall">
					<Text>{t("botStepMake", name)}</Text>
					<ToDiscord href={PORTAL}>{t("botPortal")}</ToDiscord>
				</Stack>
				<Text>{t("botStepToken")}</Text>
				<Stack align="stretch" gap="xxSmall">
					<RowList>
						<InputRow
							label={t("requestToken")}
							onChange={setToken}
							onSubmit={next}
							secret
							value={token}
						/>
					</RowList>
					<RowNote>{t("requestTokenNote")}</RowNote>
				</Stack>
				{action.error === undefined ? null : <ErrorLine text={action.error} />}
				<Stack align="center" direction="row" gap="small" wrap="wrap">
					{decline}
					<Button
						disabled={!token.trim()}
						onClick={next}
						pending={action.pending}
					>
						{t("botNext")}
					</Button>
				</Stack>
			</Stack>
		);
	}

	const another = (
		<ActionRow label={t("botAnother")} onChoose={() => setBot(undefined)} />
	);
	if (!seen)
		return (
			<Stack align="stretch" gap="small">
				{error === undefined ? (
					<Text>{t("botLooking")}</Text>
				) : (
					<>
						<ErrorLine text={error} />
						<RowList>
							<ActionRow label={t("botLookAgain")} onChoose={look} />
							{another}
						</RowList>
					</>
				)}
				<Stack align="center" direction="row" gap="small">
					{decline}
				</Stack>
			</Stack>
		);

	const ownerId = owner ?? (discord.ownerId || seen.owner?.id) ?? "";
	const typing = owner !== undefined || !ownerId;
	const ready =
		seen.reads &&
		seen.servers.length > 0 &&
		(everywhere || chosen.allowedChannelIds.length > 0) &&
		ID.test(ownerId.trim());
	return (
		<Stack align="stretch" gap="medium">
			<RowList>
				<ValueRow label={t("botIs")} value={seen.bot} />
				{another}
			</RowList>
			{seen.reads ? null : (
				<Notice.Root live={false} semantic="information">
					<Notice.Icon />
					<Notice.Title>{t("botDeaf")}</Notice.Title>
					<Stack align="start" gap="xSmall">
						<Text>{t("botDeafNote")}</Text>
						<Button
							hierarchy="secondary"
							pending={action.pending}
							onClick={() =>
								void action
									.run((ctx) => configure.allowReading({}, ctx))
									.then(look)
							}
						>
							{t("botHear")}
						</Button>
					</Stack>
				</Notice.Root>
			)}
			{seen.servers.length ? (
				<Stack align="stretch" gap="xSmall">
					<RowHeading>{t("roomsHeading")}</RowHeading>
					<Rooms
						servers={seen.servers}
						chosen={chosen}
						everywhere={everywhere}
						named={discord.channelPolicy === "channels"}
						onChange={(choice, all) => {
							setChosen(choice);
							setEverywhere(all);
						}}
					/>
					<Stack align="start">
						<ToDiscord href={seen.invite} quiet>
							{t("botInviteMore")}
						</ToDiscord>
					</Stack>
				</Stack>
			) : (
				<Stack align="start" gap="xSmall">
					<Text>{t("botInvite", seen.bot)}</Text>
					<ToDiscord href={seen.invite}>{t("botInviteButton")}</ToDiscord>
					<RowNote>{t("botInviteWait")}</RowNote>
				</Stack>
			)}
			{seen.servers.length ? (
				<Stack align="stretch" gap="xxSmall">
					<RowList>
						{typing ? (
							<InputRow
								label={t("ownerIdLabel")}
								onChange={setOwner}
								value={ownerId}
							/>
						) : (
							<>
								<ValueRow
									label={t("ownerIs")}
									value={ownerId === seen.owner?.id ? seen.owner.name : ownerId}
								/>
								<ActionRow
									label={t("ownerOther")}
									onChoose={() => setOwner("")}
								/>
							</>
						)}
					</RowList>
					<RowNote>{t(typing ? "ownerIdNote" : "ownerNote")}</RowNote>
				</Stack>
			) : null}
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			<Stack align="center" direction="row" gap="small" wrap="wrap">
				{decline}
				<Button
					disabled={!ready}
					onClick={() =>
						onConnect({
							...settings,
							discord: { ...discord, ...chosen, ownerId: ownerId.trim() },
						})
					}
					pending={busy}
				>
					{t("requestConnect")}
				</Button>
			</Stack>
		</Stack>
	);
}
