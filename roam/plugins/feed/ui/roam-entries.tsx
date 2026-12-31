import { ImageViewer, Tooltip } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	ForumIcon,
	homePath,
	inEffectOf,
	InputRow,
	navigate,
	NotAvailable,
	RowHeading,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useLinks,
	useMe,
	useMessages,
	useThings,
	useWatch,
	ValueRow,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import type {
	HomeTileProps,
	PixelGlyph,
} from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect, useMemo, useState } from "react";
import {
	FEED_SWITCHES,
	FeedApi,
	FeedKind,
	type FeedSwitch,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { FeedApp } from "../plugin.ts";
import { ComposeSheet } from "./compose-sheet.tsx";
import {
	type ComposeMode,
	FeedProvider,
	NO_READ,
	useFeedUnread,
	type WorkOnTarget,
} from "./context.tsx";
import { HomeView } from "./home-view.tsx";
import { webMessages } from "./messages.ts";
import { feedRoute, type FeedRoute } from "./route.ts";
import { WorkOnSheet } from "./work-on-sheet.tsx";
import styles from "./feed.module.css";

const FEED_GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 1, "blue"],
		[0, 2, "blue"],
		[0, 3, "blue"],
		[1, 0, "blue"],
		[1, 2, "coral"],
		[1, 4, "blue"],
		[2, 0, "blue"],
		[2, 4, "blue"],
		[3, 1, "blue"],
		[3, 2, "blue"],
		[3, 3, "blue"],
		[4, 1, "blue"],
	],
};

export function FeedHomeTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("title");
	useLayoutEffect(() => {
		onTile({ title, glyph: FEED_GLYPH, path: homePath([], FeedApp) });
	}, [onTile, title]);
	return null;
}

export function FeedRailButton({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const unread = useFeedUnread(person);
	const links = useLinks();
	const listed = useThings(root, { kind: FeedKind });
	const row =
		listed.kind === "ready"
			? inEffectOf(listed.rows, FeedKind.name)
			: undefined;

	const href = row
		? links.href({
				kind: "thing",
				workspace: row.from ?? root,
				thing: row.thing,
			})
		: homePath([], FeedApp);

	return (
		<a
			aria-label={unread > 0 ? `${t("title")} (${unread})` : t("title")}
			className={styles["railFeedBtn"]}
			href={href}
			title={t("title")}
		>
			<span className={styles["railFeedIconWrap"]}>
				<ForumIcon />
				{unread > 0 ? <span className={styles["railUnreadDot"]} /> : null}
			</span>
			<span className={styles["railFeedLabel"]}>{t("title")}</span>
		</a>
	);
}

export function ProjectFeedView({
	workspace,
}: WorkspaceViewProps<readonly []>) {
	const hold = useHeld(FeedApi, {}, NO_READ);
	const [composeMode, setComposeMode] = useState<ComposeMode | null>(null);
	const [workOnTarget, setWorkOnTarget] = useState<WorkOnTarget | null>(null);
	const [tagFilter, setTagFilter] = useState<string | undefined>();
	const viewer = useMemo(() => ImageViewer.createHandle(), []);

	const route: FeedRoute = tagFilter
		? { kind: "tag", tag: tagFilter }
		: { kind: "home" };

	const go = (next: FeedRoute) => {
		if (next.kind === "tag") {
			setTagFilter(next.tag);
		} else if (next.kind === "home") {
			setTagFilter(undefined);
		} else {
			navigate(homePath(feedRoute.format(next), FeedApp));
		}
	};

	switch (hold.kind) {
		case "loading":
			return null;
		case "unavailable":
			return (
				<div className={styles["fullState"]}>
					{hold.why ? <ErrorLine text={hold.why} /> : <NotAvailable />}
				</div>
			);
		case "failed":
			return (
				<div className={styles["fullState"]}>
					<ErrorLine text={hold.error} />
				</div>
			);
		case "ready":
			return (
				<Tooltip.Provider delay={300}>
					<FeedProvider
						apiHeld={hold.held}
						go={go}
						openCompose={setComposeMode}
						openWorkOn={setWorkOnTarget}
						replace={go}
						route={route}
						scopedWorkspace={workspace}
						viewer={viewer}
					>
						<div className={styles["workspaceFeed"]}>
							<HomeView
								onClearTag={() => setTagFilter(undefined)}
								{...(tagFilter ? { tagFilter } : {})}
								workspaceFilter={workspace}
							/>
						</div>
						<ComposeSheet
							mode={composeMode}
							onClose={() => setComposeMode(null)}
						/>
						<WorkOnSheet
							onClose={() => setWorkOnTarget(null)}
							target={workOnTarget}
						/>
						<ImageViewer.Root handle={viewer}>
							<ImageViewer.Popup zoom={{}}>
								<ImageViewer.Close />
								<ImageViewer.Previous />
								<ImageViewer.Next />
								<ImageViewer.Picture />
								<ImageViewer.Count />
							</ImageViewer.Popup>
						</ImageViewer.Root>
					</FeedProvider>
				</Tooltip.Provider>
			);
	}
}

const SWITCH_LABELS: Record<
	FeedSwitch,
	"toolRead" | "toolPost" | "toolReply" | "toolReact" | "toolFollow"
> = {
	read: "toolRead",
	post: "toolPost",
	reply: "toolReply",
	react: "toolReact",
	follow: "toolFollow",
};

export function FeedSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof FeedKind>) {
	const { t } = useMessages(webMessages);
	const { configure, read } = held.can;
	const source = configure ?? read;
	const disabled = useWatch(source?.disabled);
	const maxBotChainDepth = useWatch(source?.maxBotChainDepth);
	const botCooldownSeconds = useWatch(source?.botCooldownSeconds);
	const pauseBotAuto = useWatch(source?.pauseBotAuto);
	const action = useAction(configure);

	const [depthDraft, setDepthDraft] = useState<string | null>(null);
	const [cooldownDraft, setCooldownDraft] = useState<string | null>(null);

	if (
		!source ||
		disabled === undefined ||
		maxBotChainDepth === undefined ||
		botCooldownSeconds === undefined ||
		pauseBotAuto === undefined
	) {
		return null;
	}

	const canEdit = Boolean(configure && !readOnly);

	const saveGuardrails = (patch: {
		maxBotChainDepth?: number;
		botCooldownSeconds?: number;
		pauseBotAuto?: boolean;
	}) => {
		if (!configure || readOnly) return;
		const next = {
			maxBotChainDepth: patch.maxBotChainDepth ?? maxBotChainDepth,
			botCooldownSeconds: patch.botCooldownSeconds ?? botCooldownSeconds,
			pauseBotAuto: patch.pauseBotAuto ?? pauseBotAuto,
		};
		void action.run((ctx) => configure.setGuardrails(next, ctx));
	};

	const shownDepth = depthDraft ?? String(maxBotChainDepth);
	const shownCooldown = cooldownDraft ?? String(botCooldownSeconds);
	const parsedDepth = Number.parseInt(shownDepth.trim(), 10);
	const parsedCooldown = Number.parseInt(shownCooldown.trim(), 10);
	const depthValid =
		shownDepth.trim() !== "" &&
		Number.isFinite(parsedDepth) &&
		parsedDepth >= 0 &&
		parsedDepth <= 50;
	const cooldownValid =
		shownCooldown.trim() !== "" &&
		Number.isFinite(parsedCooldown) &&
		parsedCooldown >= 0 &&
		parsedCooldown <= 3600;
	const guardrailsDirty =
		(depthDraft !== null && depthDraft !== String(maxBotChainDepth)) ||
		(cooldownDraft !== null && cooldownDraft !== String(botCooldownSeconds));

	const commitGuardrails = () => {
		if (!configure || readOnly || !depthValid || !cooldownValid) return;
		const next = {
			maxBotChainDepth: parsedDepth,
			botCooldownSeconds: parsedCooldown,
			pauseBotAuto,
		};
		setDepthDraft(null);
		setCooldownDraft(null);
		void action.run((ctx) => configure.setGuardrails(next, ctx));
	};

	return (
		<div>
			<RowHeading>{t("toolSwitches")}</RowHeading>
			<RowList>
				{FEED_SWITCHES.map((tool) => {
					const isOn = !disabled.includes(tool);
					return (
						<SwitchRow
							checked={isOn}
							disabled={!canEdit}
							key={tool}
							label={t(SWITCH_LABELS[tool])}
							onChange={(on) => {
								if (!configure || readOnly) return;
								void action.run((ctx) =>
									configure.switchTool({ tool, on }, ctx),
								);
							}}
						/>
					);
				})}
			</RowList>

			<RowHeading>{t("guardrails")}</RowHeading>
			<RowList>
				{canEdit ? (
					<>
						<InputRow
							label={t("maxBotChainDepth")}
							onChange={(val) => setDepthDraft(val)}
							onSubmit={commitGuardrails}
							value={shownDepth}
						/>
						<InputRow
							label={t("botCooldownSeconds")}
							onChange={(val) => setCooldownDraft(val)}
							onSubmit={commitGuardrails}
							value={shownCooldown}
						/>
						{guardrailsDirty ? (
							<ActionRow
								disabled={!depthValid || !cooldownValid || action.pending}
								Icon={CheckIcon}
								label={t("save")}
								onChoose={commitGuardrails}
							/>
						) : null}
					</>
				) : (
					<>
						<ValueRow
							label={t("maxBotChainDepth")}
							value={String(maxBotChainDepth)}
						/>
						<ValueRow
							label={t("botCooldownSeconds")}
							value={String(botCooldownSeconds)}
						/>
					</>
				)}
				<SwitchRow
					checked={pauseBotAuto}
					disabled={!canEdit}
					label={t("pauseBotAuto")}
					onChange={(on) => saveGuardrails({ pauseBotAuto: on })}
				/>
			</RowList>

			{action.error ? <ErrorLine text={action.error} /> : null}
		</div>
	);
}
