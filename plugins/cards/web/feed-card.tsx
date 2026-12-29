// A card inside a feed post. It loads the sandboxed renderer lazily once visible.
import { ErrorLine, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { CardRendererProps } from "../shared/roam-cards/cards.ts";
import { messages } from "../messages.ts";
import { CardFrame } from "./card-frame.tsx";
import styles from "./cards.module.css";
import { rendererCode } from "./renderer-code.ts";

export function FeedCard({
	id,
	code,
	title,
	onSay,
	onFailed,
}: CardRendererProps) {
	const { t } = useMessages(messages);
	const place = useRef<HTMLDivElement>(null);
	const [seen, setSeen] = useState(false);
	const [renderer, setRenderer] = useState<string>();
	const [error, setError] = useState<string>();
	const latestOnFailed = useRef(onFailed);
	useEffect(() => {
		latestOnFailed.current = onFailed;
	});
	const me = useMe();
	const viewer = me?.kind === "person" ? me.person : me?.session;
	const frameId = JSON.stringify([me?.kind, viewer, "feed", id]);

	useEffect(() => {
		const element = place.current;
		if (!element || seen) return;
		const observer = new IntersectionObserver(
			([now]) => {
				if (now?.isIntersecting) setSeen(true);
			},
			{ rootMargin: "50%" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [seen]);

	useEffect(() => {
		if (!seen) return;
		let gone = false;
		rendererCode().then(
			(loaded) => {
				if (!gone) setRenderer(loaded);
			},
			(failure: unknown) => {
				if (gone) return;
				const reason = errorText(failure);
				setError(reason);
				latestOnFailed.current?.(reason);
			},
		);
		return () => {
			gone = true;
		};
	}, [seen]);

	const handleFailed = (reason: string) => {
		setError(`${t("failed")} ${reason}`);
		latestOnFailed.current?.(reason);
	};

	return (
		<div className={styles["place"]} ref={place}>
			{renderer && me ? (
				<CardFrame
					key={frameId}
					card={code}
					code={renderer}
					host={{ say: onSay, failed: handleFailed }}
					id={frameId}
					images={undefined}
					read={undefined}
					title={title ?? t("card")}
				/>
			) : error === undefined ? (
				<div className={styles["skeleton"]} aria-hidden="true" />
			) : null}
			{error !== undefined && <ErrorLine text={error} />}
		</div>
	);
}

const errorText = (failure: unknown) =>
	failure instanceof Error ? failure.message : String(failure);
