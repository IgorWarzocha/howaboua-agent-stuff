import { Button, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	type RequestFormProps,
	RowHeading,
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
import { starterHardRules } from "../pages.ts";
import { OwnBotForm } from "./own-bot-form.tsx";
import type { Configure } from "./surroundings.ts";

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
		["saved", "hardRules"],
	);
	const configure = hold.kind === "ready" ? hold.held.can.configure : undefined;
	if (!(canAnswer || refreshing) || hold.kind === "loading") return null;
	if (hold.kind !== "ready" || !configure)
		return <Text>{t("requestDenied")}</Text>;
	return (
		<ConnectBody
			input={input}
			refreshing={refreshing}
			pending={pending}
			answer={answer}
			decline={decline}
			configure={configure}
			saved={hold.held.data.saved}
			existingHardRules={hold.held.data.hardRules}
		/>
	);
}

function ConnectBody({
	input,
	refreshing,
	pending,
	answer,
	decline,
	configure,
	saved,
	existingHardRules,
}: Pick<Props, "input" | "refreshing" | "pending" | "answer" | "decline"> & {
	readonly configure: Configure;
	readonly saved: { readonly bot: boolean; readonly bridge: boolean };
	readonly existingHardRules: string;
}) {
	const { t } = useMessages(messages);
	const [secret, setSecret] = useState("");
	// When migrating via envFile, leave Hard Rules empty so disk import can read DISCA-RULES.md.
	const [hardRules, setHardRules] = useState(
		() =>
			existingHardRules ||
			(input.envFile ? "" : starterHardRules(input.settings.name)),
	);
	const action = useAction(configure);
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
			if (hardRules.trim() && !configure.hardRules.value.trim())
				await configure.setHardRules({ rules: hardRules }, ctx);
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
				{!existingHardRules.trim() && !envFile ? (
					<Stack align="stretch" gap="xxSmall">
						<RowHeading>{t("hardRules")}</RowHeading>
						<TextArea
							aria-label={t("hardRules")}
							rows={6}
							onChange={(event) => setHardRules(event.currentTarget.value)}
							value={hardRules}
						/>
						<RowNote>{t("hardRulesNote")}</RowNote>
					</Stack>
				) : null}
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
