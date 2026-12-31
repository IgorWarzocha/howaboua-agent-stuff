// A card in its sealed page. Messages are told apart by the window they come from.
import { useEffect, useRef } from "react";
import type { FromFrame, ToFrame } from "../frame-messages.ts";
import { FRAME } from "../frame-routes.ts";
import type { CardImage } from "../plugin.ts";
import styles from "./cards.module.css";
import { keepState, keptState } from "./kept-state.ts";
import { type ImageReader, readImages } from "./read-images.ts";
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
	images,
	read,
	title,
}: {
	readonly card: string;
	readonly code: string;
	readonly host: CardHost;
	/** Unique among all cards of this Roam: what somebody filled in is kept under it. */
	readonly id: string;
	readonly images: readonly CardImage[] | undefined;
	readonly read: ImageReader | undefined;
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
		const controller = new AbortController();
		const { signal } = controller;
		let showing = false;
		let opened = Number.NEGATIVE_INFINITY;
		const post = (message: ToFrame) => {
			if (!signal.aborted) element.contentWindow?.postMessage(message, "*");
		};
		const show = async () => {
			const pictures =
				read && images ? await readImages(read, images, signal) : undefined;
			if (signal.aborted) return;
			const theme = await cardTheme();
			post({
				kind: "show",
				card,
				state: keptState(id),
				theme,
				images: pictures,
			});
		};
		const receive = ({ data, source }: MessageEvent<FromFrame>) => {
			if (source !== element.contentWindow) return;
			switch (data.kind) {
				case "boot":
					showing = false;
					return post({ kind: "code", code });
				case "ready":
					if (showing) return;
					showing = true;
					void show().catch((error: unknown) => {
						if (!signal.aborted) latest.current.failed(String(error));
					});
					return;
				case "size":
					element.style.height = `${data.height}px`;
					return;
				case "state":
					return keepState(id, data.state);
				case "say":
					// Opening a link uses the click up. A message from the same button still counts.
					if (clicked() || performance.now() - opened < SAME_CLICK_MS)
						latest.current.say(data.text);
					opened = Number.NEGATIVE_INFINITY;
					return;
				case "open":
					if (!clicked() || !/^https?:\/\//i.test(data.url)) return;
					window.open(data.url, "_blank", "noopener,noreferrer");
					opened = performance.now();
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
			controller.abort();
			window.removeEventListener("message", receive);
			stopTheme();
		};
	}, [card, code, id, images, read]);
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

const SAME_CLICK_MS = 500;

/** A card speaks for the person only right after they clicked or pressed a key. */
const clicked = () => navigator.userActivation.isActive;
