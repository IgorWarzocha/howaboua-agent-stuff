import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	type RequestFormProps,
	RowList,
	RowNote,
	useAction,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type ConnectRequest, DiscaKind } from "../contract.ts";
import { messages } from "../messages.ts";

type Props = RequestFormProps<
	Static<typeof ConnectRequest.input>,
	Static<typeof ConnectRequest.answer>
>;

export function ConnectDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	return t("requestLine", input.settings.name);
}

/** What the agent proposes, and the one thing it never sees: the token. */
export function ConnectForm({
	input,
	canAnswer,
	refreshing,
	pending,
	answer,
	decline,
}: Props) {
	const { t } = useMessages(messages);
	const hold = useThing(
		DiscaKind,
		input.workspace,
		canAnswer || refreshing ? input.thing : undefined,
		["saved"],
	);
	const [token, setToken] = useState("");
	const configure = hold.kind === "ready" ? hold.held.can.configure : undefined;
	const action = useAction(configure);
	if (!(canAnswer || refreshing) || hold.kind === "loading") return null;
	if (hold.kind !== "ready" || !configure)
		return <Text>{t("requestDenied")}</Text>;
	const { discord, name } = input.settings;
	const shared = discord.connection === "gateway";
	const secret = shared ? "bridge" : "bot";
	const saved = hold.held.data.saved[secret];
	const channels = shared
		? [discord.bridgeChannelId]
		: discord.allowedChannelIds;
	const rows = [
		name,
		channels.length ? "# " + channels.join(", ") : "",
		discord.ownerId ? "@ " + discord.ownerId : "",
	].filter(Boolean);
	const connect = () =>
		void action.run(async (ctx) => {
			await configure.save(
				{
					settings: {
						...input.settings,
						discord: { ...discord, enabled: false },
					},
				},
				ctx,
			);
			// What the old bot's file says wins over what the agent guessed.
			if (input.envFile)
				await configure.importEnv({ path: input.envFile }, ctx);
			if (token.trim())
				await configure.setSecret({ name: secret, value: token }, ctx);
			await configure.moveIn({ session: input.session }, ctx);
			const now = configure.settings.value;
			if (now)
				await configure.save(
					{ settings: { ...now, discord: { ...now.discord, enabled: true } } },
					ctx,
				);
			await answer({});
		});
	return (
		<div hidden={refreshing} inert={refreshing || pending || action.pending}>
			<Stack align="stretch" gap="medium">
				<Text>
					{input.envFile
						? t("requestEnv", input.envFile)
						: t(shared ? "requestReviewShared" : "requestReview")}
				</Text>
				{input.envFile ? null : <RowNote>{rows.join(" · ")}</RowNote>}
				{input.envFile ? null : (
					<Stack align="stretch" gap="xxSmall">
						<RowList>
							<InputRow
								label={t(shared ? "requestShared" : "requestToken")}
								onChange={setToken}
								secret
								value={token}
							/>
						</RowList>
						<RowNote>
							{t(shared ? "requestSharedNote" : "requestTokenNote")}
						</RowNote>
					</Stack>
				)}
				{action.error === undefined ? null : <ErrorLine text={action.error} />}
				<Stack align="center" direction="row" gap="small" wrap="wrap">
					<Button
						disabled={pending || action.pending}
						hierarchy="tertiary"
						onClick={() => void decline()}
					>
						{t("requestDecline")}
					</Button>
					<Button
						disabled={!(token.trim() || saved || input.envFile)}
						onClick={connect}
						pending={pending || action.pending}
					>
						{t("requestConnect")}
					</Button>
				</Stack>
			</Stack>
		</div>
	);
}
