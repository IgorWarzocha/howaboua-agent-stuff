import { type ReactNode, useEffect, useState } from "react";
import { type Point, useDrag } from "../shared/roam-floating/drag.ts";
import styles from "./call-window.module.css";

/** The chat area, beside the sidebar and under its tabs. */
function useChatCorner() {
	const [corner, setCorner] = useState<Point>();
	useEffect(() => {
		let watched: Element | undefined;
		// Leaving the page also reports a size, so a replaced area is found again.
		const observer = new ResizeObserver(() => {
			const chat = [...document.querySelectorAll("main")].at(-1);
			if (chat && chat !== watched) {
				if (watched) observer.unobserve(watched);
				watched = chat;
				observer.observe(chat);
			}
			const { x, y } = (chat ?? document.body).getBoundingClientRect();
			setCorner({ x: x + 8, y: y + 48 });
		});
		observer.observe(document.body);
		return () => observer.disconnect();
	}, []);
	return corner;
}

/** Starts in the chat's top left corner. Dragged anywhere but its buttons. */
export function Floating({ children }: { children: ReactNode }) {
	const corner = useChatCorner();
	const { dragged, handlers } = useDrag();
	const at = dragged ?? corner;
	if (!at) return null;
	return (
		<div
			className={styles["floating"]}
			style={{
				left: `min(${at.x}px, max(8px, 100vw - 20rem - 8px))`,
				top: `min(${at.y}px, 100vh - 6rem)`,
			}}
			{...handlers}
		>
			<span className={styles["grip"]} aria-hidden="true" />
			{children}
		</div>
	);
}
