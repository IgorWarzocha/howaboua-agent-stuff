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
import {
	type AgentSettings,
	type ConnectRequest,
	DiscaKind,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { OwnBotForm } from "./own-bot-form.tsx";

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
	const [secret, setSecret] = useState("");
	const configure = hold.kind === "ready" ? hold.held.can.configure : undefined;
	const action = useAction(configure);
	if (!(canAnswer || refreshing) || hold.kind === "loading") return null;
	if (hold.kind !== "ready" || !configure)
		return <Text>{t("requestDenied")}</Text>;
	const { saved } = hold.held.data;
	const busy = pending || action.pending;
	const connect = (settings: AgentSettings) =>
		void action.run(async (ctx) => {
			await configure.save(
				{
					settings: {
						...settings,
						discord: { ...settings.discord, enabled: false },
					},
				},
				ctx,
			);
			// What the old bot's file says wins over what the agent guessed.
			if (input.envFile)
				await configure.importEnv({ path: input.envFile }, ctx);
			if (secret.trim())
				await configure.setSecret({ name: "bridge", value: secret }, ctx);
			await configure.moveIn({ session: input.session }, ctx);
			const now = configure.settings.value;
			if (now)
				await configure.save(
					{ settings: { ...now, discord: { ...now.discord, enabled: true } } },
					ctx,
				);
			await answer({});
		});
	const notNow = (
		<Button disabled={busy} hierarchy="tertiary" onClick={() => void decline()}>
			{t("requestDecline")}
		</Button>
	);
	const { settings, envFile } = input;
	const { discord } = settings;
	return (
		<div hidden={refreshing} inert={refreshing || busy}>
			<Stack align="stretch" gap="medium">
				{!envFile && discord.connection === "own" ? (
					<OwnBotForm
						settings={settings}
						configure={configure}
						saved={saved.bot}
						busy={busy}
						onConnect={connect}
						decline={notNow}
					/>
				) : (
					<>
						<Text>
							{envFile ? t("requestEnv", envFile) : t("requestReviewShared")}
						</Text>
						{envFile ? null : (
							<Stack align="stretch" gap="xxSmall">
								<RowNote>
									{[
										settings.name,
										"# " + discord.bridgeChannelId,
										"@ " + discord.ownerId,
									].join(" · ")}
								</RowNote>
								<RowList>
									<InputRow
										label={t("requestShared")}
										onChange={setSecret}
										secret
										value={secret}
									/>
								</RowList>
								<RowNote>{t("requestSharedNote")}</RowNote>
							</Stack>
						)}
						<Stack align="center" direction="row" gap="small" wrap="wrap">
							{notNow}
							<Button
								disabled={!(secret.trim() || saved.bridge || envFile)}
								onClick={() => connect(settings)}
								pending={busy}
							>
								{t("requestConnect")}
							</Button>
						</Stack>
					</>
				)}
				{action.error === undefined ? null : <ErrorLine text={action.error} />}
			</Stack>
		</div>
	);
}
