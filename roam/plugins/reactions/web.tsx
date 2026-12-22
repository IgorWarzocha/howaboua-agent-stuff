import {
	Button,
	IconButton,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import {
	contribute,
	defineFacet,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	Components,
	componentOf,
	ErrorLine,
	HowToVoteIcon,
	Menu,
	plugin,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useCommandTakes,
	useHeld,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import {
	AnswerFoot,
	type AnswerFootProps,
	composerPart,
	ComposerParts,
	entryRenderer,
	type SessionPartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
	ImmediateReaction,
	normalizeShortcut,
	ReactionDelivery,
	ReactionSession,
	ReactionsSettingsKind,
	type ReactionView,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { reactionsPlugin } from "./plugin.ts";
import styles from "./reactions.module.css";

const webMessages = reactionsPlugin.messages(
	{
		en: {
			picker: "React to this reply",
			change: (label: string) => "Change reaction: " + label,
			remove: (label: string) => "Remove " + label,
			start: (label: string) => label + " (start a turn)",
			failed:
				"Could not change the reaction. Wait for Pi to finish and try again.",
			noReply: "No finished reply to react to.",
			config: "Reactions (JSON)",
			help: "Each reaction needs a unique id, a single icon and a label. Use [] to disable reactions.",
			options:
				'By default, reactions go with your next message. Set "startTurn": true to send one immediately when idle. Add a shortcut such as "alt+shift+v" for the latest reply while typing.',
			save: "Save reactions",
		},
	},
	"web",
);

const ReactionAction =
	plugin("howaboua.reactions").component<Pick<AnswerFootProps, "time">>(
		"answer-action",
	);

export default defineFacet((host, self) => {
	self.contribute(Translations, [
		...messages.translations,
		...webMessages.translations,
	]);
	thingPage(self, ReactionsSettingsKind, {
		title: messages.message("kindTitle"),
		icon: HowToVoteIcon,
		views: [],
		configuration: true,
		settings: { component: ReactionSettings },
	});
	entryRenderer(self, ImmediateReaction, ({ entry }) => entry.data.content);
	entryRenderer(self, ReactionDelivery, () => null);
	composerPart(self, {
		slot: "below",
		part: reactionsPlugin.id("replies"),
		component: function Source({ where }) {
			return where.session && where.conversation ? (
				<Replies session={where.session} conversation={where.conversation} />
			) : null;
		},
	});
	// Roam resolves one replacement per token. Comms owns AnswerFoot while
	// present and places ReactionAction in it. Otherwise we own the built-in row.
	self.contribute(Components, [componentOf(ReactionAction, ReplyAction)]);
	contribute(host, reactionsPlugin.id("foot-owner"), (owner) => {
		const standalone = [
			componentOf(AnswerFoot, WithReactions, { replaces: true }),
		];
		const components = owner.writable<typeof standalone>([]);
		owner.contribute(Components, components);
		owner.on(owner.registry(ComposerParts), ({ value }) => {
			components.set(
				value.has("howaboua.comms.note-save-marker") ? [] : standalone,
			);
		});
	});
});

// AnswerFoot gives a timestamp, but no conversation. Index the visible composers
// by area and never guess between two replies with the same timestamp.
type Reply = ReactionView["replies"][number];
type Source = {
	area: string | undefined;
	replies: Map<number, Reply | null>;
	reactions: ReactionView["reactions"];
	toggle: (replyId: string, reaction: string) => void;
	pending: boolean;
};
const sources = new Set<Source>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
function sourceFor(area: string | undefined, time: number) {
	let found: Source | undefined;
	for (const source of sources) {
		if (source.area !== area || !source.replies.has(time)) continue;
		if (found || !source.replies.get(time)) return undefined;
		found = source;
	}
	return found;
}

function shortcutOf(event: KeyboardEvent, anchor: HTMLElement | null) {
	if (
		event.defaultPrevented ||
		event.isComposing ||
		event.getModifierState("AltGraph")
	)
		return;
	// Roam places the below slot directly after its composer panel. Fail closed
	// if that relationship is absent: a shortcut must never target another pane.
	if (
		!(event.target instanceof HTMLElement) ||
		!event.target.isContentEditable ||
		!event.target
			.closest("[data-composer]")
			?.nextElementSibling?.contains(anchor)
	)
		return;
	// Option on macOS can turn the letter into a symbol or a dead key.
	let key = event.key === " " ? "space" : event.key;
	if (event.altKey && /^Key[A-Z]$/u.test(event.code) && !/^[a-z]$/iu.test(key))
		key = event.code.slice(3);
	return normalizeShortcut(
		[
			event.ctrlKey && "ctrl",
			event.shiftKey && "shift",
			event.altKey && "alt",
			event.metaKey && "super",
			key,
		]
			.filter(Boolean)
			.join("+"),
	);
}

function Replies({ session, conversation }: SessionPartProps) {
	const area = useSessionSide()?.area;
	const { t } = useMessages(webMessages);
	const hold = useHeld(ReactionSession, { session, conversation }, ["view"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const send = held?.can.send;
	const view = held?.data.view;
	const { pending, run, error } = useAction(held);
	const takes = useCommandTakes();
	const anchor = useRef<HTMLSpanElement>(null);
	const shortcuts = view?.reactions.some((item) => item.shortcut);
	useEffect(() => {
		if (!send || !view?.reactions.length) return;
		const replies = new Map<number, Reply | null>();
		for (const reply of view.replies)
			replies.set(reply.timestamp, replies.has(reply.timestamp) ? null : reply);
		function toggle(replyId: string | undefined, reaction: string) {
			if (!send || pending) return;
			void run(async (ctx) => {
				if (replyId === undefined) throw new Error(t("noReply"));
				if (!(await send.toggle({ replyId, reaction }, ctx)))
					throw new Error(t("failed"));
			});
		}
		const source = {
			area,
			replies,
			reactions: view.reactions,
			toggle,
			pending,
		};
		sources.add(source);
		for (const listener of listeners) listener();
		const latest = view.replies.at(-1);
		function onKey(event: KeyboardEvent) {
			const shortcut = shortcutOf(event, anchor.current);
			const item =
				shortcut && source.reactions.find((item) => item.shortcut === shortcut);
			if (!item || takes(event)) return;
			event.preventDefault();
			if (!event.repeat) toggle(latest?.replyId, item.id);
		}
		if (shortcuts) window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			sources.delete(source);
			for (const listener of listeners) listener();
		};
	}, [area, send, view, pending, run, shortcuts, takes, t]);
	return (
		<>
			{shortcuts && <span hidden ref={anchor} />}
			{error && <ErrorLine text={error} />}
		</>
	);
}

function WithReactions(props: AnswerFootProps) {
	return (
		<props.BuiltIn
			{...props}
			quoteButton={
				<>
					{props.quoteButton}
					<ReactionAction time={props.time} />
				</>
			}
		/>
	);
}

function ReplyAction(props: Pick<AnswerFootProps, "time">) {
	const area = useSessionSide()?.area;
	const time = props.time ? Date.parse(props.time.dateTime) : NaN;
	const source = useSyncExternalStore(subscribe, () => sourceFor(area, time));
	const reply = source?.replies.get(time);
	return source && reply ? <Picker source={source} reply={reply} /> : null;
}

function Picker({ source, reply }: { source: Source; reply: Reply }) {
	const { t } = useMessages(webMessages);
	const selected = source.reactions.find((item) => item.id === reply.reaction);
	const label = selected ? t("change", selected.label) : t("picker");
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						aria-label={label}
						title={label}
						hierarchy="tertiary"
						disabled={source.pending}
					/>
				}
			>
				{selected?.icon ?? "🫥"}
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup aria-label={label}>
						{source.reactions.map((item) => (
							<Menu.Item
								key={item.id}
								icon={<span aria-hidden>{item.icon}</span>}
								endAdornment={item === selected ? <CheckIcon /> : undefined}
								onClick={() => source.toggle(reply.replyId, item.id)}
							>
								<span className={styles["label"]}>
									{item === selected
										? t("remove", item.label)
										: item.startTurn
											? t("start", item.label)
											: item.label}
								</span>
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function ReactionSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ReactionsSettingsKind>) {
	const { t } = useMessages(webMessages);
	const configure = held.can.configure;
	const saved = useWatch(configure?.reactions);
	const action = useAction(held);
	const [draft, setDraft] = useState<string>();
	if (!configure || saved === undefined) return null;
	async function save() {
		if (readOnly || !configure || draft === undefined) return;
		const result = await action.run((ctx) =>
			configure.setReactions({ reactions: draft }, ctx),
		);
		if (result.kind === "done") setDraft(undefined);
	}
	return (
		<Stack gap="small">
			<Text>{t("help")}</Text>
			<Text>{t("options")}</Text>
			<TextArea
				aria-label={t("config")}
				monospace
				rows={14}
				readOnly={readOnly || action.pending}
				value={readOnly ? saved : (draft ?? saved)}
				onValueChange={setDraft}
			/>
			{action.error && <ErrorLine text={action.error} />}
			{!readOnly && (
				<Button
					hierarchy="primary"
					disabled={action.pending || draft === undefined || draft === saved}
					onClick={() => void save()}
				>
					{t("save")}
				</Button>
			)}
		</Stack>
	);
}
