import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { Watching } from "../contract.ts";

/** A page left open while its person went for lunch isn't being looked at. */
const AWAY_MS = 10 * 60_000;
const SIGNS = ["pointermove", "pointerdown", "keydown", "wheel"] as const;

function useLooking() {
	const [looking, setLooking] = useState(
		() => document.visibilityState === "visible",
	);
	const last = useRef(0);
	useEffect(() => {
		last.current = Date.now();
		const check = () =>
			setLooking(
				document.visibilityState === "visible" &&
					Date.now() - last.current < AWAY_MS,
			);
		const active = () => {
			last.current = Date.now();
			check();
		};
		for (const sign of SIGNS)
			window.addEventListener(sign, active, { passive: true });
		document.addEventListener("visibilitychange", active);
		const timer = setInterval(check, 60_000);
		return () => {
			for (const sign of SIGNS) window.removeEventListener(sign, active);
			document.removeEventListener("visibilitychange", active);
			clearInterval(timer);
		};
	}, []);
	return looking;
}

/** Holding `Watching` is what tells the server that somebody looks at this chat. */
export function WatchedChat({ session }: { session: SessionId }) {
	useHeld(Watching, useLooking() ? { session } : undefined, []);
	return null;
}
