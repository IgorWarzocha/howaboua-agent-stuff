// GitHub Watch settings, make form, PiSettings webhook config, ShareParts, and session pane.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	idOf,
	type Static,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	inEffectOf,
	InputRow,
	type MakeProps,
	PiSettings,
	plugin,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThing,
	useThings,
	useWatch,
	ValueRow,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	ShareParts,
	type SharePartProps,
} from "@earendil-works/pi-roam/v1/web/things";
import {
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import {
	DEFAULT_GH_HOST,
	type GitHubWatchSettingsInput,
	GitHubWatchSettingsKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { WatchPane } from "./pane/watch-pane.tsx";
import styles from "./pane/watch.module.css";
import { githubWatchPlugin, WatchNotice } from "./plugin.ts";
import { WebhookSettingsRow } from "./webhook/webhook-settings.tsx";

export default defineFacet((_host, self) => {
	entryRenderer(self, WatchNotice, function Notice({ entry }) {
		return <span className={styles["notice"]}>{entry.data.summary}</span>;
	});
	self.contribute(SessionParts, [
		sidePart({
			token: plugin("howaboua.github-watch").sidePart<undefined>("pane"),
			title: messages.message("paneTitle"),
			icon: VisibilityIcon,
			component: WatchPane,
		}),
	]);
	self.contribute(PiSettings, [
		{
			slot: "this-pi",
			part: githubWatchPlugin.id("webhook-settings"),
			order: 25,
			component: WebhookSettingsRow,
		},
	]);
	thingPage(self, GitHubWatchSettingsKind, {
		title: messages.message("kindTitle"),
		icon: VisibilityIcon,
		views: [],
		configuration: true,
		make: { component: GitHubWatchMake },
		settings: { component: GitHubWatchSettings },
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: githubWatchPlugin.id("share"),
			order: 25,
			component: GitHubWatchShareNote,
		},
		{
			slot: "invite",
			part: githubWatchPlugin.id("invite"),
			order: 25,
			component: GitHubWatchShareNote,
		},
	]);
	self.contribute(Translations, messages.translations);
});

type MakeValues = {
	readonly enabled: boolean;
	readonly repoFilter: string;
	readonly ghHost: string;
	readonly postToFeed: boolean;
};

const MAKE_DEFAULTS: MakeValues = {
	enabled: true,
	repoFilter: "",
	ghHost: DEFAULT_GH_HOST,
	postToFeed: false,
};

const MAKE_FIELDS = ["enabled", "repoFilter", "ghHost", "postToFeed"] as const;

type Make = MakeProps<Static<typeof GitHubWatchSettingsInput>>;

function GitHubWatchMake({ overrides, ...props }: Make) {
	return overrides === undefined ? (
		<MakeDraft {...props} start={MAKE_DEFAULTS} />
	) : (
		<MakeOverride {...props} thing={overrides} />
	);
}

function MakeOverride({ thing, ...props }: Make & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		GitHubWatchSettingsKind,
		props.workspace,
		thing,
		MAKE_FIELDS,
		(data) => ({
			enabled: data.enabled ?? MAKE_DEFAULTS.enabled,
			repoFilter: data.repoFilter ?? MAKE_DEFAULTS.repoFilter,
			ghHost: data.ghHost ?? MAKE_DEFAULTS.ghHost,
			postToFeed: data.postToFeed ?? MAKE_DEFAULTS.postToFeed,
		}),
		MAKE_DEFAULTS,
	);
	return start === undefined ? null : <MakeDraft {...props} start={start} />;
}

function MakeDraft({
	blocked,
	onState,
	prefill,
	start,
}: Make & { readonly start: MakeValues }) {
	const { t } = useMessages(messages);
	const [enabled, setEnabled] = useState(prefill?.enabled ?? start.enabled);
	const [postToFeed, setPostToFeed] = useState(
		prefill?.postToFeed ?? start.postToFeed,
	);
	const [repoFilter, setRepoFilter] = useState(
		prefill?.repoFilter ?? start.repoFilter,
	);
	const [ghHost, setGhHost] = useState(prefill?.ghHost ?? start.ghHost);

	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				enabled,
				repoFilter: repoFilter.trim(),
				ghHost: ghHost.trim() || DEFAULT_GH_HOST,
				postToFeed,
			},
		}),
		[enabled, repoFilter, ghHost, postToFeed],
	);

	return (
		<RowList>
			<CheckRow
				checked={enabled}
				description={t("enabledLine")}
				disabled={blocked}
				label={t("enabled")}
				onChange={setEnabled}
			/>
			<CheckRow
				checked={postToFeed}
				description={t("postToFeedLine")}
				disabled={blocked}
				label={t("postToFeed")}
				onChange={setPostToFeed}
			/>
			<InputRow
				label={t("repoFilter")}
				onChange={(value) => {
					if (!blocked) setRepoFilter(value);
				}}
				placeholder="owner/repo, org/other"
				value={repoFilter}
			/>
			<InputRow
				label={t("ghHost")}
				onChange={(value) => {
					if (!blocked) setGhHost(value);
				}}
				placeholder={DEFAULT_GH_HOST}
				value={ghHost}
			/>
		</RowList>
	);
}

const SHARE_FIELDS = ["postToFeed"] as const;

function GitHubWatchShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: GitHubWatchSettingsKind });
	const row =
		listed.kind !== "ready"
			? undefined
			: thing !== undefined
				? listed.rows.find((item) => item.thing === thing)
				: inEffectOf(listed.rows, GitHubWatchSettingsKind.name);
	const hold = useThing(
		GitHubWatchSettingsKind,
		workspace,
		row ? idOf(GitHubWatchSettingsKind, row) : undefined,
		SHARE_FIELDS,
	);
	if (hold.kind !== "ready" || !row || hold.held.data.postToFeed !== true) {
		return null;
	}
	return <RowNote>{t("sharePostToFeed")}</RowNote>;
}

function useDraft(saved: string) {
	const [draft, setDraft] = useState({ saved, value: saved });
	if (draft.saved !== saved) setDraft({ saved, value: saved });
	return [draft.value, (value: string) => setDraft({ saved, value })] as const;
}

function GitHubWatchSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof GitHubWatchSettingsKind>) {
	const { t } = useMessages(messages);
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const enabled = useWatch(readable?.enabled);
	const webhook = useWatch(readable?.webhookConfigured);
	const repoFilter = useWatch(readable?.repoFilter);
	const ghHost = useWatch(readable?.ghHost);
	const postToFeed = useWatch(readable?.postToFeed);
	const action = useAction(held);

	const [filterDraft, setFilterDraft] = useDraft(repoFilter ?? "");
	const [hostDraft, setHostDraft] = useDraft(ghHost ?? DEFAULT_GH_HOST);
	if (enabled === undefined) return null;
	const save = () => {
		if (!configure) return;
		void action.run((ctx) =>
			configure.setConfig(
				{
					repoFilter: filterDraft.trim(),
					ghHost: hostDraft.trim() || DEFAULT_GH_HOST,
				},
				ctx,
			),
		);
	};

	const dirty =
		filterDraft !== (repoFilter ?? "") ||
		hostDraft !== (ghHost ?? DEFAULT_GH_HOST);
	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					label={t("enabled")}
					{...(configure && {
						onChange: (next) =>
							void action.run((ctx) =>
								configure.setEnabled({ enabled: next }, ctx),
							),
					})}
				/>
				<SwitchRow
					checked={postToFeed ?? false}
					description={t("postToFeedLine")}
					label={t("postToFeed")}
					{...(configure && {
						onChange: (next) =>
							void action.run((ctx) =>
								configure.setConfig({ postToFeed: next }, ctx),
							),
					})}
				/>
				{configure ? (
					<>
						<InputRow
							label={t("repoFilter")}
							onChange={setFilterDraft}
							onSubmit={save}
							placeholder="owner/repo, org/other"
							value={filterDraft}
						/>
						<InputRow
							label={t("ghHost")}
							onChange={setHostDraft}
							onSubmit={save}
							placeholder={DEFAULT_GH_HOST}
							value={hostDraft}
						/>
					</>
				) : (
					<>
						<ValueRow label={t("repoFilter")} value={repoFilter || "—"} />
						<ValueRow label={t("ghHost")} value={ghHost ?? DEFAULT_GH_HOST} />
					</>
				)}
				{ghHost === DEFAULT_GH_HOST && webhook !== undefined && (
					<ValueRow
						label={t("webhook")}
						value={t(webhook ? "configured" : "off")}
					/>
				)}
			</RowList>
			{configure && dirty ? (
				<Button density="compact" disabled={action.pending} onClick={save}>
					{t("save")}
				</Button>
			) : null}
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
