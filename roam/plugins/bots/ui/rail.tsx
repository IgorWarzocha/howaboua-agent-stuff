// Bots in the sidebar of Roam's coding app: a section of their own and first in their project.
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
import { drawing, isPet, MOTION, playing } from "../pet.ts";
import { placeOf } from "../place.ts";
import styles from "./bots.module.css";
import { MOOD_OF, useAttention } from "./companion.tsx";
import { usePetSheet } from "./pet-sheet.ts";

type Attention = keyof typeof MOOD_OF;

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

/** Roam's own row, with the usual menu, time and status. */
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

/** The status and time share a cell with the menu. Keep the labels and let Roam reveal the menu as usual. */
function projectStatus(status: string) {
	return `${status} {
	display: inline-grid;
	grid-template-columns: var(--semantic-dimension-size-icon);
	place-items: center;
}
${status} + * [data-coding-session-time] {
	position: absolute;
	inline-size: 1px;
	block-size: 1px;
	overflow: hidden;
	clip-path: inset(50%);
}
${status}::before, ${status} [data-session-mark] { grid-area: 1 / 1; }
${status} [data-session-mark] {
	place-self: end;
	inline-size: auto;
	block-size: auto;
	border-radius: 50%;
	background: var(--semantic-color-background-canvas);
}
${status} [data-session-mark="working"] {
	pointer-events: none;
	scale: 0.65;
	transform-origin: bottom center;
	margin-inline-end: -0.4rem;
	margin-block-end: -0.15rem;
}`;
}

function faceRule(
	{ session, face }: FacedBot,
	attention: Attention,
	sheet: string | undefined,
) {
	const petSheet = isPet(face) ? sheet : undefined;
	if (!petSheet && !PICTURE.test(face)) return "";
	const link = `[data-coding-row="${CSS.escape(session)}"]`;
	const name = `${link}:not([data-coding-places] *) [data-coding-row-name]::before`;
	const status = `[data-coding-places] ${link} ~ * [data-coding-status]`;
	const pictures = `${name}, ${status}::before`;
	const image = petSheet
		? `--pet: calc(var(--semantic-dimension-size-icon) * 1.15);
	${drawing(petSheet)}`
		: `block-size: var(--semantic-dimension-size-icon);
	inline-size: var(--semantic-dimension-size-icon);
	border-radius: 50%;
	background: url("${face}") center / cover;`;
	const rules = `${projectStatus(status)}
${name} {
	display: inline-block;
	margin-inline-end: 0.4em;
	vertical-align: middle;
}
${pictures} {
	content: "";
	${image}
}`;
	if (!petSheet) return rules;
	const mood = MOOD_OF[attention];
	return `${rules}
@media not (prefers-reduced-motion: reduce) {
	${status}:has([data-session-mark="unread"])::before { ${playing("review")} }
	${mood ? `${pictures} { ${playing(mood)} }` : ""}
	${mood === "running" ? `${status} [data-session-mark="working"] > * { display: none; }` : ""}
}`;
}

/** Roam sorts a project's chats by their last activity. Its bots stay above them, for the keyboard too. */
const topRule = ({ session }: FacedBot) => {
	const item = `[data-coding-item="${CSS.escape(session)}"]`;
	return `${item} { order: -1; }
:has(> ${item}) { reading-flow: flex-visual; }`;
};

function useSheet(rules: string) {
	useEffect(() => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(rules);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
				(other) => other !== sheet,
			);
		};
	}, [rules]);
}

function BotRowStyle({ bot }: { bot: FacedBot }) {
	const attention = useAttention(bot.session);
	const sheet = usePetSheet(bot.face);
	useSheet([topRule(bot), faceRule(bot, attention, sheet)].join("\n"));
	return null;
}

/**
 * A workaround: Roam lets no plugin draw on a chat's row or sort them, so this styles its rows from outside. Should Roam
 * rename them, the pictures and the bots' place at the top are gone and nothing else. Its page refuses `<style>`, a
 * constructed sheet is fine. See docs/roam-issues/chat-row-picture.md.
 */
export function BotRowStyles() {
	useSheet(MOTION);
	return useBots().map((bot) => <BotRowStyle bot={bot} key={bot.session} />);
}
