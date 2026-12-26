// Bots in the sidebar of Roam's coding app: a section of their own, their faces beside their names and their place on top.
import { SideNavigation } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	useHeld,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type RailModel,
	type RailRow,
	RailRowView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useId, useMemo } from "react";
import { type FacedBot, Taggable } from "../contract.ts";
import { messages } from "../messages.ts";
import { placeOf } from "../place.ts";
import styles from "./bots.module.css";

const NOBODY: readonly FacedBot[] = [];
function useBots() {
	const hold = useHeld(Taggable, {}, ["bots"]);
	return hold.kind === "ready" ? hold.held.data.bots : NOBODY;
}

/** Every bot the person may write to, wherever it lives. */
export function BotsSection({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const label = useId();
	const bots = useBots();
	if (!bots.length) return null;
	return (
		<SideNavigation.Root aria-labelledby={label}>
			<SideNavigation.Group aria-labelledby={label}>
				<SideNavigation.GroupLabel className={styles["railLabel"]} id={label}>
					{t("bots")}
				</SideNavigation.GroupLabel>
				<SideNavigation.List>
					{bots.map(({ session }) => (
						<BotRow key={session} model={model} session={session} />
					))}
				</SideNavigation.List>
			</SideNavigation.Group>
		</SideNavigation.Root>
	);
}

/** Roam's own row, so it has the same menu, time and status as the chat further down. */
function BotRow({ session, model }: { session: SessionId; model: RailModel }) {
	const workspace = placeOf(session);
	const hold = useWorkspace(workspace, ["info", "activity"]);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const info = data?.info.present ? data.info : undefined;
	const activity = data?.activity;
	const row = useMemo(
		(): RailRow | undefined =>
			info &&
			activity && {
				kind: "workspace",
				workspace,
				workspaceKind: SessionWorkspace.name,
				name: info.name,
				path: info.parent ? [info.parent, workspace] : [workspace],
				presence: { kind: "present", ...activity, marks: {} },
				access: undefined,
			},
		[info, activity, workspace],
	);
	return row ? (
		<SideNavigation.Item>
			<RailRowView model={model} row={row} />
		</SideNavigation.Item>
	) : null;
}

const PICTURE = /^data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+$/;
const faceRule = ({ session, face }: FacedBot) =>
	PICTURE.test(face)
		? `[data-coding-row="${CSS.escape(session)}"] [data-coding-row-name]::before {
	content: "";
	display: inline-block;
	block-size: var(--semantic-dimension-size-icon);
	inline-size: var(--semantic-dimension-size-icon);
	margin-inline-end: 0.4em;
	border-radius: 50%;
	background: url("${face}") center / cover;
	vertical-align: middle;
}`
		: "";

/** Roam sorts a project's chats by their last activity. Its bots stay above them, for the keyboard too. */
const topRule = ({ session }: FacedBot) => {
	const item = `[data-coding-item="${CSS.escape(session)}"]`;
	return `${item} { order: -1; }
:has(> ${item}) { reading-flow: flex-visual; }`;
};

/**
 * A workaround: Roam lets no plugin draw on a chat's row or sort them, so this styles its rows from outside. Should Roam
 * rename them, the pictures and the bots' place at the top are gone and nothing else. Its page refuses `<style>`, a constructed sheet is fine.
 * See docs/roam-issues/chat-row-picture.md.
 */
export function BotRowStyles() {
	const bots = useBots();
	const rules = useMemo(
		() => bots.flatMap((bot) => [topRule(bot), faceRule(bot)]).join("\n"),
		[bots],
	);
	useEffect(() => {
		if (!rules) return;
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(rules);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
				(other) => other !== sheet,
			);
		};
	}, [rules]);
	return null;
}
