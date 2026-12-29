import type { ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { DiscaKind, Surroundings } from "../contract.ts";

const LOOK_AGAIN_MS = 4_000;
export type Configure = NonNullable<
	ThingSettingsProps<typeof DiscaKind>["held"]["can"]["configure"]
>;

/** What Discord says about the saved bot. */
export function useSurroundings(
	configure: Configure | undefined,
	/** Changes with the bot. Undefined: there is no token yet. */
	bot: string | undefined,
	/** Someone is setting the bot up on Discord’s side meanwhile. */
	follow = false,
) {
	const { overlap, error } = useAction(configure);
	const [found, setFound] = useState<{ bot: string; seen: Surroundings }>();
	const [round, setRound] = useState(0);
	const seen = found && found.bot === bot ? found.seen : undefined;
	const again =
		follow && seen !== undefined && !(seen.servers.length && seen.reads);
	useEffect(() => {
		if (!configure || bot === undefined) return;
		let gone = false;
		void overlap((ctx) => configure.lookAround({}, ctx)).then((result) => {
			if (!gone && result.kind === "done")
				setFound({ bot, seen: result.value });
		});
		return () => {
			gone = true;
		};
	}, [configure, bot, round, overlap]);
	// Back from Discord's own page, where the bot may have joined another server.
	useEffect(() => {
		if (!follow) return;
		const look = () => setRound((last) => last + 1);
		window.addEventListener("focus", look);
		return () => window.removeEventListener("focus", look);
	}, [follow]);
	useEffect(() => {
		if (!again) return;
		const timer = setInterval(() => {
			if (!document.hidden) setRound((last) => last + 1);
		}, LOOK_AGAIN_MS);
		return () => clearInterval(timer);
	}, [again]);
	return { seen, error, look: () => setRound((last) => last + 1) };
}
