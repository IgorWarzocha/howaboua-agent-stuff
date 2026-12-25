// A card in its sealed page. Messages are told apart by the window they come from.
import { useEffect, useRef } from "react";
import type { FromFrame, ToFrame } from "../frame-messages.ts";
import { FRAME } from "../frame-routes.ts";
import styles from "./cards.module.css";
import { keepState, keptState } from "./kept-state.ts";
import { cardTheme, onThemeChange } from "./theme.ts";

export type CardHost = {
	readonly say: (text: string) => void;
	readonly failed: (error: string) => void;
};

export function CardFrame({
	card,
	code,
	host,
	id,
	title,
}: {
	readonly card: string;
	readonly code: string;
	readonly host: CardHost;
	readonly id: string;
	readonly title: string;
}) {
	const frame = useRef<HTMLIFrameElement>(null);
	const latest = useRef(host);
	useEffect(() => {
		latest.current = host;
	});
	useEffect(() => {
		const element = frame.current;
		if (!element) return;
		const post = (message: ToFrame) =>
			element.contentWindow?.postMessage(message, "*");
		const receive = ({ data, source }: MessageEvent<FromFrame>) => {
			if (source !== element.contentWindow) return;
			switch (data.kind) {
				case "boot":
					return post({ kind: "code", code });
				case "ready":
					void cardTheme().then((theme) =>
						post({ kind: "show", card, state: keptState(id), theme }),
					);
					return;
				case "size":
					element.style.height = `${data.height}px`;
					return;
				case "state":
					return keepState(id, data.state);
				case "say":
					if (clicked()) latest.current.say(data.text);
					return;
				case "open":
					if (clicked() && /^https?:\/\//i.test(data.url))
						window.open(data.url, "_blank", "noopener,noreferrer");
					return;
				case "failed":
					return latest.current.failed(data.error);
			}
		};
		window.addEventListener("message", receive);
		const stopTheme = onThemeChange(() => {
			void cardTheme().then((theme) => post({ kind: "theme", theme }));
		});
		// Set last: the page's first message must find someone listening.
		element.src = FRAME;
		return () => {
			window.removeEventListener("message", receive);
			stopTheme();
		};
	}, [card, code, id]);
	return (
		<iframe
			className={styles["frame"]}
			ref={frame}
			referrerPolicy="no-referrer"
			sandbox="allow-scripts"
			title={title}
		/>
	);
}

/** A card speaks for the person only right after they clicked in it. */
const clicked = () => navigator.userActivation.isActive;
