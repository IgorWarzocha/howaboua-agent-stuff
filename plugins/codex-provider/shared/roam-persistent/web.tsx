import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	contribute,
	type defineFacet,
	type plugin as definePlugin,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	useAction,
	useHeld,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	entryRenderer,
	type SessionPartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import type { PersistentContract } from "./contract.ts";
import styles from "./persistent.module.css";

type Facet = Parameters<Parameters<typeof defineFacet>[0]>;
type Plugin = ReturnType<typeof definePlugin>;

export function persistentControl(
	...[host, self, plugin, { Mode, Reminder, id }]: [
		...Facet,
		Plugin,
		PersistentContract,
	]
) {
	const messages = plugin.messages(
		{
			en: {
				persistent: "Persistent",
				on: "Persistent on",
				off: "Persistent off",
				until: (deadline: string) => "Persistent until " + deadline,
				busy: "Wait for the turn to finish before changing Persistent.",
				failed: "Couldn't change Persistent. Try again when the agent is idle.",
			},
		},
		"persistent",
	);

	function PersistentToggle({ session, conversation }: SessionPartProps) {
		const { t } = useMessages(messages);
		const hold = useHeld(Mode, { session, conversation }, ["status"]);
		const held = hold.kind === "ready" ? hold.held : undefined;
		const status = held?.data.status;
		const send = held?.can.send;
		const action = useAction(send);
		// The workers agree on the owner per session. Only its main conversation
		// reports on or off, even when both plugins are installed.
		const offered = status === "on" || status === "off";
		const workspace = useWorkspace(offered ? session : undefined, ["activity"]);
		if (!offered) return null;
		const on = status === "on";
		const busy =
			workspace.kind === "ready" &&
			workspace.held.data.activity.summary?.["run"] === "busy";
		function toggle() {
			if (!send || busy || action.pending) return;
			void action.run(async (ctx) => {
				if (!(await send.select({ enabled: !on }, ctx)))
					throw new Error(t("failed"));
			});
		}
		return (
			<>
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<IconButton
								aria-label={t("persistent")}
								aria-pressed={on}
								aria-busy={action.pending}
								className={styles["toggle"]}
								disabled={!send || busy || action.pending}
								focusableWhenDisabled
								hierarchy="tertiary"
								semantic={on ? "information" : "neutral"}
								onClick={toggle}
							/>
						}
					>
						<svg
							aria-hidden="true"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth={on ? 2.8 : 2}
						>
							<path d="M2 12a4.5 4.5 0 0 1 4.5-4.5c4 0 7 9 11 9a4.5 4.5 0 0 0 0-9c-4 0-7 9-11 9A4.5 4.5 0 0 1 2 12Z" />
						</svg>
					</Tooltip.Trigger>
					<Tooltip.Portal>
						<Tooltip.Positioner side="top">
							<Tooltip.Popup>{busy ? t("busy") : t(status)}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
				{action.error && (
					<div className={styles["failure"]}>
						<ErrorLine text={action.error} />
					</div>
				)}
			</>
		);
	}

	entryRenderer(self, Reminder, function PersistentNotice({ committed }) {
		const { t } = useMessages(messages);
		const content = committed?.model?.[0]?.content;
		if (typeof content !== "string") return null;
		const body = content
			.replace(/<persistent_mode>|\n?<\/persistent_mode>/g, "")
			.trim()
			.replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z/g, "$1 $2 UTC");
		const deadline = /^Persistent working deadline: ([^\n.]+)/m.exec(body)?.[1];
		const summary = body.startsWith("Persistent mode is off.")
			? t("off")
			: body.startsWith("Persistent mode is on.")
				? t("on")
				: deadline
					? t("until", deadline)
					: undefined;
		// The agent also gets the time with each request. That is not news.
		if (!summary) return null;
		return (
			<details className={styles["notice"]}>
				<summary>{summary}</summary>
				<div>{body}</div>
			</details>
		);
	});
	contribute(host, id + "-composer", (part) => {
		part.contribute(Translations, messages.translations);
		composerPart(part, {
			slot: "footer",
			part: id,
			component: ({ where }) =>
				where.session && where.conversation ? (
					<PersistentToggle
						session={where.session}
						conversation={where.conversation}
					/>
				) : null,
		});
	});
}
