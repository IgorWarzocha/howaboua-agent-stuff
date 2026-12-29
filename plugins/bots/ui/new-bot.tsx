import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type MakeProps,
	useAction,
	useLinks,
	useMakeIn,
	useMakeState,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef } from "react";
import { BotKind } from "../contract.ts";
import { messages } from "../messages.ts";

/**
 * Nothing to fill in: picking "Bot" makes one in a chat of its own and opens it. Inside a chat, that chat becomes it.
 * Roam's own Make can't do that, it would put the bot into the project itself.
 */
export function NewBot({
	workspace: place,
	onState,
}: MakeProps<{ handle: string }>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const makeIn = useMakeIn();
	const action = useAction();
	const held = useWorkspace(place, ["info"]);
	const nearest = useNearestDefaults(place);
	const started = useRef(false);
	const here = held.kind === "ready" ? held.held : undefined;
	useEffect(() => {
		if (!here || nearest.kind === "loading" || started.current) return;
		started.current = true;
		void action.run(async (ctx) => {
			let workspace = place;
			if (here.data.info.kind !== SessionWorkspace.name) {
				if (!here.can.make) throw new Error(t("noNewBot"));
				const model =
					nearest.kind === "ready" ? nearest.defaults?.model : undefined;
				({ workspace } = await here.can.make.makeWorkspace(
					{
						kind: SessionWorkspace.name,
						name: t("newBotChat"),
						input: model ? { model } : {},
					},
					ctx,
				));
			}
			await makeIn(
				workspace,
				BotKind,
				{ name: t("kindTitle"), input: { handle: "" } },
				ctx,
			);
			links.open({ kind: "workspace", workspace });
		});
	}, [here, nearest, action, place, makeIn, links, t]);
	const error =
		action.error ??
		(held.kind === "failed"
			? held.error
			: held.kind === "unavailable"
				? t("noNewBot")
				: undefined);
	useMakeState(
		onState,
		() => (error ? { kind: "missing", line: error } : { kind: "waiting" }),
		[error],
	);
	return null;
}
