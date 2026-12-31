import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	createPortal,
	Menu,
	pageHold,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { Fragment, useEffect, useState } from "react";
import { socialEmoji, SocialTaps } from "./contract.ts";
import { streamingToolkitPlugin } from "./plugin.ts";
import { PollPanel, registerPolls, pollMessages } from "./poll-ui.tsx";
import styles from "./social.module.css";

type Target = { node: Element; entry: string };
type Pane = SessionPartProps & { root: Element; targets: Target[] };
const frame = "[data-coding-session],[data-transcript-session]";
const transcript = "section[data-transcript]";
const message =
	'article:is([data-transcript-user="person"],[data-transcript-user="own"],[data-transcript-answer="final"])';

function targets(root: Element) {
	const found = new Map<string, Target | null>();
	for (const node of root.querySelectorAll(message)) {
		if (node.closest(transcript) !== root) continue;
		const row = node.closest("[data-row-key][data-scroll-anchor]");
		const entry = row
			?.getAttribute("data-scroll-anchor")
			?.match(/^entry:([1-9]\d*)$/u)?.[1];
		if (!entry || !row || !root.contains(row)) continue;
		found.set(entry, found.has(entry) ? null : { node, entry });
	}
	return Array.from(found.values()).filter((t) => t !== null);
}

// Viewers have no composer. Track the mounted rows, not positions in a
// virtual list. The worker independently checks every committed entry.
function address(root: Element) {
	const parent = root.closest(frame);
	const session =
		parent?.getAttribute("data-coding-session") ??
		parent?.getAttribute("data-transcript-session");
	const conversation = root.getAttribute("data-transcript");
	return { session, conversation };
}

function panes() {
	const result: Pane[] = [];
	for (const root of document.querySelectorAll(transcript)) {
		const { session, conversation } = address(root);
		if (
			!session ||
			!/^[a-f0-9-]{36}$/u.test(session) ||
			!conversation ||
			!/^[1-9]\d{0,19}$/u.test(conversation)
		)
			continue;
		result.push({
			root,
			session: session as Pane["session"],
			conversation: conversation as Pane["conversation"],
			targets: targets(root),
		});
	}
	return result;
}

function SocialHold() {
	const [visible, setVisible] = useState<Pane[]>([]);
	useEffect(() => {
		const update = () => setVisible(panes());
		const selector = [
			frame,
			transcript,
			message,
			"[data-transcript-answer-foot]",
			"[data-transcript-actions]",
		].join(",");
		const relevant = (node: Node) =>
			node instanceof Element &&
			(node.matches(selector) || node.querySelector(selector) !== null);
		const changes = new MutationObserver((records) => {
			if (
				records.some(
					(r) =>
						r.type === "attributes" ||
						Array.from(r.addedNodes).some(relevant) ||
						Array.from(r.removedNodes).some(relevant),
				)
			)
				update();
		});
		changes.observe(document.body, {
			subtree: true,
			childList: true,
			attributeFilter: [
				"data-coding-session",
				"data-transcript-session",
				"data-transcript",
				"data-scroll-anchor",
				"data-transcript-user",
				"data-transcript-answer",
			],
		});
		update();
		return () => changes.disconnect();
	}, []);
	return visible.map((pane, index) => (
		<ChatAudience
			key={pane.session + ":" + pane.conversation + ":" + index}
			{...pane}
		/>
	));
}

function ChatAudience(pane: Pane) {
	return (
		<>
			<Taps {...pane} />
			<PollPanel
				root={pane.root}
				session={pane.session}
				conversation={pane.conversation}
			/>
		</>
	);
}

function Taps({ session, conversation, targets: rows, root }: Pane) {
	const { t } = useMessages(messages);
	const hold = useHeld(SocialTaps, { session, conversation }, [
		"canTap",
		"totals",
	]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { run, pending } = useAction(held);
	const read = held?.can.read;
	if (!read || !held) return null;
	const { canTap, totals } = held.data;
	if (!canTap && !totals.length) return null;
	return rows.map(({ node, entry }) => {
		const counts = totals.filter((t) => t.entry === entry);
		if (!canTap && !counts.length) return null;
		function tap(emoji: string) {
			const current = address(root);
			if (
				!read ||
				pending ||
				!node.isConnected ||
				current.session !== session ||
				current.conversation !== conversation ||
				!targets(root).some((t) => t.entry === entry && t.node === node)
			)
				return;
			void run(async (ctx) => {
				await read.tap({ entry, emoji }, ctx);
			});
		}
		const human = node.hasAttribute("data-transcript-user");
		const row = human ? node.parentElement?.closest("[data-row-key]") : null;
		const actions = human
			? (node.querySelector("[data-transcript-actions]") ?? node)
			: node.querySelector("[data-transcript-answer-foot]");
		return (
			<Fragment key={entry}>
				{canTap &&
					actions &&
					createPortal(<TapPicker pending={pending} tap={tap} />, actions)}
				{counts.length > 0 &&
					createPortal(
						<div className={styles["counts"]} data-social-taps="">
							{counts.map(({ emoji, count }) => (
								<span key={emoji} title={t("temporary", emoji)}>
									{emoji} {count}
								</span>
							))}
						</div>,
						row ?? node,
					)}
			</Fragment>
		);
	});
}

function TapPicker({
	pending,
	tap,
}: {
	pending: boolean;
	tap: (emoji: string) => void;
}) {
	const { t } = useMessages(messages);
	const label = t("react");
	return (
		<Menu.Root orientation="horizontal">
			<Menu.Trigger
				render={
					<IconButton
						hierarchy="tertiary"
						className={styles["trigger"]}
						title={label}
						aria-label={label}
						disabled={pending}
					/>
				}
			>
				<svg
					aria-hidden="true"
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.7"
					strokeLinecap="round"
				>
					<path d="M13 6l-1 1C6 0-2 8 4 14l8 7 8-7q2-2 1-4M19 2v6m-3-3h6" />
				</svg>
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup aria-label={label} className={styles["picker"]}>
						{socialEmoji.map((emoji) => (
							<Menu.Item
								key={emoji}
								className={styles["emoji"]}
								aria-label={t("temporary", emoji)}
								title={t("temporary", emoji)}
								onClick={() => tap(emoji)}
							>
								{emoji}
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

const messages = streamingToolkitPlugin.messages({
	en: {
		react: "Add a temporary reaction for everyone in chat",
		temporary: (emoji: string) => emoji + " · Chat only",
	},
});
export default defineFacet((_host, self) => {
	self.contribute(Translations, [
		...messages.translations,
		...pollMessages.translations,
	]);
	pageHold(self, SocialHold);
	registerPolls(self);
});
