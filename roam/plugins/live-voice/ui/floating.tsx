import {
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import styles from "./call-window.module.css";

type Point = { x: number; y: number };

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
	const [dragged, setDragged] = useState<Point>();
	const grip = useRef<Point>(undefined);
	const at = dragged ?? corner;
	function down(event: ReactPointerEvent<HTMLDivElement>) {
		if (!(event.target instanceof Element) || event.target.closest("button"))
			return;
		const rect = event.currentTarget.getBoundingClientRect();
		grip.current = { x: event.clientX - rect.x, y: event.clientY - rect.y };
		event.currentTarget.setPointerCapture(event.pointerId);
	}
	function move(event: ReactPointerEvent<HTMLDivElement>) {
		if (!grip.current) return;
		const { offsetWidth, offsetHeight } = event.currentTarget;
		const inside = (value: number, room: number) =>
			Math.max(8, Math.min(value, room - 8));
		setDragged({
			x: inside(
				event.clientX - grip.current.x,
				window.innerWidth - offsetWidth,
			),
			y: inside(
				event.clientY - grip.current.y,
				window.innerHeight - offsetHeight,
			),
		});
	}
	const release = () => {
		grip.current = undefined;
	};
	if (!at) return null;
	return (
		<div
			className={styles["floating"]}
			style={{
				left: `min(${at.x}px, max(8px, 100vw - 20rem - 8px))`,
				top: `min(${at.y}px, 100vh - 6rem)`,
			}}
			onPointerDown={down}
			onPointerMove={move}
			onPointerUp={release}
			onPointerCancel={release}
		>
			<span className={styles["grip"]} aria-hidden="true" />
			{children}
		</div>
	);
}
