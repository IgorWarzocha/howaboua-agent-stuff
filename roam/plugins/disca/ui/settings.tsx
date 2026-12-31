import { Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useRegistry,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { AgentSettings, DiscaKind, DiscordSettings } from "../contract.ts";
import { DISCORD_STATUS_TYPES } from "../discord/presence.ts";
import { settingsMessages } from "../messages.ts";
import { hasPages } from "../pages.ts";
import {
	ResidentProfile,
	type BotProfileData,
} from "../shared/roam-resident/profile.ts";
import { ContextSettings } from "./context-settings.tsx";
import { LiveStatus } from "./live-status.tsx";
import { HardRulesSection, PagesSection } from "./pages-settings.tsx";
import { ProjectProfiles } from "./profile-link.tsx";
import { Rooms } from "./rooms.tsx";
import { useSurroundings } from "./surroundings.ts";

const lines = (text: string) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
type Numbers =
	| "wakeMin"
	| "wakeMax"
	| "maxQueue"
	| "maxFileMb"
	| "maxTotalMb"
	| "retentionDays"
	| "bridgePort";
type Lists =
	| "allowedChannelIds"
	| "excludedChannelIds"
	| "allowedUserIds"
	| "aliases";

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<details>
			<summary
				style={{ cursor: "pointer", paddingBlock: "0.5rem", fontWeight: 600 }}
			>
				{title}
			</summary>
			<Stack align="stretch" gap="medium">
				{children}
			</Stack>
		</details>
	);
}

export function DiscaSettings(props: ThingSettingsProps<typeof DiscaKind>) {
	return <SettingsForm key={props.thing} {...props} />;
}

function SettingsForm({
	held,
	readOnly,
	workspace,
}: ThingSettingsProps<typeof DiscaKind>) {
	const { t } = useMessages(settingsMessages);
	const Profile = useRegistry(ResidentProfile)?.Profile;
	const { read, configure } = held.can;
	const stored = useWatch(read?.settings);
	const saved = useWatch(read?.saved);
	const home = useWatch(read?.home);
	const hardRules = useWatch(read?.hardRules);
	const pages = useWatch(read?.pages);
	const action = useAction(configure);
	const [draft, setDraft] = useState<AgentSettings>();
	const [hardRulesDraft, setHardRulesDraft] = useState<string>();
	// Typed text is kept apart until it is saved, so half a number or an empty line survives typing.
	const [text, setText] = useState<Record<string, string>>({});
	const [secrets, setSecrets] = useState({ bot: "", bridge: "" });
	const [path, setPath] = useState("");
	const [imported, setImported] = useState<number>();
	const [bad, setBad] = useState(false);
	const [bots, setBots] = useState(0);
	const [setup, setSetup] = useState(false);
	const { seen } = useSurroundings(
		configure,
		(home || setup) &&
			saved?.bot &&
			(draft ?? stored)?.discord.connection === "own"
			? String(bots)
			: undefined,
	);
	if (
		!stored ||
		!saved ||
		home === undefined ||
		hardRules === undefined ||
		!pages
	)
		return null;
	if (!home && !setup)
		return (
			<Stack align="stretch" gap="medium">
				<ProjectProfiles workspace={workspace} />
				<RowList>
					<ValueRow label={t("newBot")} onChoose={() => setSetup(true)} />
				</RowList>
			</Stack>
		);
	const locked = readOnly || !configure;
	const now = draft ?? stored;
	const { discord } = now;
	const pagesActive = hasPages(pages);
	const set = (change: Partial<AgentSettings>) =>
		setDraft({ ...now, ...change });
	const setDiscord = (change: Partial<DiscordSettings>) =>
		set({ discord: { ...discord, ...change } });
	const typed = (key: string, value: string) => {
		setText({ ...text, [key]: value });
		setDraft(now);
		setBad(false);
	};

	const field = (
		label: string,
		value: string,
		onChange: (value: string) => void,
		placeholder?: string,
	) =>
		locked ? (
			<ValueRow key={label} label={label} value={value} />
		) : (
			<InputRow
				key={label}
				label={label}
				value={value}
				onChange={onChange}
				{...(placeholder ? { placeholder } : {})}
			/>
		);
	const number = (key: Numbers, label: string) =>
		field(label, text[key] ?? String(discord[key]), (value) =>
			typed(key, value),
		);
	const list = (key: Lists | "files", label: string, note?: string) => (
		<Stack align="stretch" gap="xxSmall" key={key}>
			<RowHeading>{label}</RowHeading>
			<TextArea
				aria-label={label}
				readOnly={locked}
				rows={3}
				onChange={(event) => typed(key, event.currentTarget.value)}
				value={
					text[key] ?? (key === "files" ? now.files : discord[key]).join("\n")
				}
			/>
			{note ? <RowNote>{note}</RowNote> : null}
		</Stack>
	);
	const secret = (name: "bot" | "bridge", label: string) =>
		locked ? (
			<ValueRow
				label={label}
				value={saved[name] ? t("tokenSaved") : t("tokenMissing")}
			/>
		) : (
			<InputRow
				label={label}
				secret
				value={secrets[name]}
				placeholder={saved[name] ? t("tokenNew") : t("tokenMissing")}
				onChange={(value) => {
					setSecrets({ ...secrets, [name]: value });
					setDraft(now);
				}}
			/>
		);

	const save = () =>
		void action.run(async (ctx) => {
			if (!configure) return;
			const next: AgentSettings = { ...now, discord: { ...discord } };
			for (const [key, value] of Object.entries(text)) {
				if (key === "files") next.files = lines(value);
				else if (
					[
						"allowedChannelIds",
						"excludedChannelIds",
						"allowedUserIds",
						"aliases",
					].includes(key)
				)
					next.discord[key as Lists] = lines(value);
				else {
					if (!/^\d+$/u.test(value.trim())) return setBad(true);
					next.discord[key as Numbers] = Number(value);
				}
			}
			if (hardRulesDraft !== undefined)
				await configure.setHardRules({ rules: hardRulesDraft }, ctx);
			if (draft) {
				for (const name of ["bot", "bridge"] as const)
					if (secrets[name].trim())
						await configure.setSecret({ name, value: secrets[name] }, ctx);
				await configure.save({ settings: next }, ctx);
			}
			setDraft(undefined);
			setHardRulesDraft(undefined);
			setText({});
			if (secrets.bot.trim()) setBots((last) => last + 1);
			setSecrets({ bot: "", bridge: "" });
		});

	const pageSettings = (bot?: BotProfileData) => (
		<PagesSection
			bot={bot}
			pages={pages}
			workspace={workspace}
			home={home}
			name={now.name}
			locked={locked}
			configure={configure}
		/>
	);
	const shared = discord.connection === "gateway";
	const sharedConnection = (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{t(shared ? "gatewayHeading" : "bridgeHeading")}</RowHeading>
			<RowList>
				{number("bridgePort", t("bridgePort"))}
				{field(t("bridgeChannel"), discord.bridgeChannelId, (bridgeChannelId) =>
					setDiscord({ bridgeChannelId: bridgeChannelId.trim() }),
				)}
				{secret("bridge", t("bridgeSecret"))}
				{shared
					? field(
							t("bridgeLabel"),
							discord.bridgeLabel,
							(bridgeLabel) => setDiscord({ bridgeLabel }),
							"Sam's " + now.name,
						)
					: null}
				{field(
					t(shared ? "sharedBot" : "externalBot"),
					discord.externalAgentBotId,
					(externalAgentBotId) =>
						setDiscord({ externalAgentBotId: externalAgentBotId.trim() }),
				)}
			</RowList>
			<RowNote>{t(shared ? "gatewayNote" : "bridgeNote")}</RowNote>
		</Stack>
	);

	return (
		<Stack align="stretch" gap="medium" aria-busy={action.pending}>
			{home ? (
				<LiveStatus
					name={stored.name}
					readOnly={readOnly}
					session={home}
					enabled={stored.discord.enabled}
				/>
			) : (
				<>
					<RowHeading>{t("newBot")}</RowHeading>
					<RowNote>{t("noHome")}</RowNote>
				</>
			)}

			<Section title={t("peopleHeading")}>
				<Stack align="stretch" gap="xxSmall">
					<RowList>
						<PickRow
							label={t("policy")}
							presentation="dropdown"
							value={discord.channelPolicy}
							options={[
								{ value: "mentions" as const, label: t("policyMentions") },
								{ value: "channels" as const, label: t("policyChannels") },
								{ value: "all" as const, label: t("policyAll") },
							]}
							{...(!locked && {
								onPick: (channelPolicy: DiscordSettings["channelPolicy"]) =>
									setDiscord({ channelPolicy }),
							})}
						/>
						{number("wakeMin", t("wakeMin"))}
						{number("wakeMax", t("wakeMax"))}
					</RowList>
					<RowNote>{t("wakeNote")}</RowNote>
				</Stack>
				{shared ? null : seen?.servers.length ? (
					<Rooms
						servers={seen.servers}
						chosen={discord}
						everywhere={
							!discord.allowedChannelIds.length &&
							discord.channelPolicy !== "channels"
						}
						named={discord.channelPolicy === "channels"}
						needsOne
						onChange={locked ? undefined : (choice) => setDiscord(choice)}
					/>
				) : (
					<>
						{list(
							"allowedChannelIds",
							t("allowedChannels"),
							t("allowedChannelsNote"),
						)}
						{list("excludedChannelIds", t("excludedChannels"))}
					</>
				)}
				{list(
					"allowedUserIds",
					t("allowedUsers"),
					t(shared ? "gatewayUsersNote" : "allowedUsersNote"),
				)}
				{list("aliases", t("aliases"))}
				{pagesActive ? null : (
					<Stack align="stretch" gap="xxSmall">
						<RowList>
							{field(
								t("wakeWordsFile"),
								discord.wakeWordsFile,
								(wakeWordsFile) => setDiscord({ wakeWordsFile }),
							)}
						</RowList>
						<RowNote>{t("wakeWordsNote")}</RowNote>
					</Stack>
				)}
			</Section>
			<Section title={t("routine")}>
				<Stack align="stretch" gap="xxSmall">
					<RowList>
						{field(t("name"), now.name, (name) => set({ name }))}
						{field(
							t("timeZone"),
							now.timeZone,
							(timeZone) => set({ timeZone }),
							"Europe/London",
						)}
						<SwitchRow
							label={t("naps")}
							description={t("napsNote")}
							disabled={locked}
							checked={now.naps}
							onChange={(naps) => set({ naps })}
						/>
						{now.naps ? (
							<>
								<SwitchRow
									label={t("dreams")}
									description={t("dreamsNote")}
									disabled={locked}
									checked={now.dreams}
									onChange={(dreams) => set({ dreams })}
								/>
								{field(t("afterNap"), now.afterNap, (afterNap) =>
									set({ afterNap }),
								)}
							</>
						) : null}
					</RowList>
					{now.naps ? <RowNote>{t("afterNapNote")}</RowNote> : null}
				</Stack>
			</Section>
			<Section title={t("profilePages")}>
				<HardRulesSection
					rules={hardRulesDraft ?? hardRules}
					locked={locked}
					onChange={setHardRulesDraft}
				/>
				{Profile && home ? (
					<Profile session={home} readOnly={readOnly} naps={stored.naps}>
						{pageSettings}
					</Profile>
				) : (
					pageSettings()
				)}
				{pagesActive ? null : list("files", t("files"), t("filesNote"))}
			</Section>
			<Section title={t("advanced")}>
				<ContextSettings
					settings={now}
					set={locked ? undefined : set}
					threads={discord.connection === "own"}
					workspace={workspace}
				/>

				<Stack align="stretch" gap="xxSmall">
					<RowHeading>{t("limitsHeading")}</RowHeading>
					<RowList>
						{number("maxQueue", t("maxQueue"))}
						{shared ? null : number("maxFileMb", t("maxFileMb"))}
						{shared ? null : number("maxTotalMb", t("maxTotalMb"))}
						{shared ? null : number("retentionDays", t("retentionDays"))}
					</RowList>
				</Stack>
			</Section>
			<Section title={t("account")}>
				<Stack align="stretch" gap="xxSmall">
					<RowHeading>{t("discordHeading")}</RowHeading>
					<RowList>
						<SwitchRow
							label={t("enabled")}
							disabled={locked || !home}
							checked={discord.enabled}
							onChange={(enabled) => setDiscord({ enabled })}
						/>
						<PickRow
							label={t("connection")}
							presentation="dropdown"
							value={discord.connection}
							options={[
								{ value: "own" as const, label: t("connectionOwn") },
								{ value: "gateway" as const, label: t("connectionGateway") },
							]}
							{...(!locked && {
								onPick: (connection: DiscordSettings["connection"]) =>
									setDiscord({ connection }),
							})}
						/>
						{discord.connection === "own" ? secret("bot", t("token")) : null}
						{field(t("ownerId"), discord.ownerId, (ownerId) =>
							setDiscord({ ownerId: ownerId.trim() }),
						)}
					</RowList>
					<RowNote>{t("ownerNote")}</RowNote>
				</Stack>
				{shared ? (
					sharedConnection
				) : (
					<RowList>
						{field(
							t("dmUserId"),
							discord.dmUserId,
							(dmUserId) => setDiscord({ dmUserId: dmUserId.trim() }),
							discord.ownerId,
						)}
						{field(t("statusText"), discord.statusText, (statusText) =>
							setDiscord({ statusText }),
						)}
						<PickRow
							label={t("statusType")}
							presentation="dropdown"
							value={discord.statusType}
							options={DISCORD_STATUS_TYPES.map((value) => ({
								value,
								label: value,
							}))}
							{...(!locked && {
								onPick: (statusType: DiscordSettings["statusType"]) =>
									setDiscord({ statusType }),
							})}
						/>
					</RowList>
				)}

				{shared ? null : sharedConnection}

				{locked ? null : (
					<Stack align="stretch" gap="xxSmall">
						<RowHeading>{t("importHeading")}</RowHeading>
						<RowList>
							<InputRow
								label={t("importPath")}
								placeholder="/home/me/bot/.env"
								value={path}
								onChange={(value) => {
									setPath(value);
									setImported(undefined);
								}}
							/>
							<ActionRow
								disabled={
									action.pending ||
									!!draft ||
									hardRulesDraft !== undefined ||
									!path.trim()
								}
								label={t("import")}
								onChoose={() =>
									void action.run(async (ctx) => {
										setImported(
											(await configure.importEnv({ path: path.trim() }, ctx))
												.length,
										);
										setDraft(undefined);
										setText({});
									})
								}
							/>
							{imported === undefined ? null : (
								<ValueRow label={t("imported", imported)} value="" />
							)}
						</RowList>
						<RowNote>{t("importNote")}</RowNote>
					</Stack>
				)}
			</Section>
			{bad ? <ErrorLine text={t("number")} /> : null}
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			{(draft || hardRulesDraft !== undefined) && !locked ? (
				<RowList>
					<ActionRow
						Icon={CheckIcon}
						disabled={action.pending}
						label={t("save")}
						onChoose={save}
					/>
				</RowList>
			) : null}
		</Stack>
	);
}
