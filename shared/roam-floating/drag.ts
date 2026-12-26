// Something that floats over Roam's page and stays where a person puts it.
import {
	type PointerEvent as ReactPointerEvent,
	useRef,
	useState,
} from "react";

export type Point = { x: number; y: number };
const EDGE = 8;

function recall(key: string): Point | undefined {
	try {
		const { x, y } = JSON.parse(localStorage.getItem(key) ?? "{}");
		return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
	} catch {
		return;
	}
}
function remember(key: string, at: Point) {
	try {
		localStorage.setItem(key, JSON.stringify(at));
	} catch {
		// The browser refuses to keep anything. It is where it is until the page closes.
	}
}

/** Dragged anywhere but its buttons, never off the page. `key`: this device remembers where. */
export function useDrag(key?: string) {
	const [dragged, setDragged] = useState<Point | undefined>(() =>
		key ? recall(key) : undefined,
	);
	/** Which way it goes, while somebody drags it. */
	const [heading, setHeading] = useState<"left" | "right">();
	const grip = useRef<Point>(undefined);
	const last = useRef<Point>(undefined);
	function down(event: ReactPointerEvent<HTMLElement>) {
		if (!(event.target instanceof Element) || event.target.closest("button"))
			return;
		const rect = event.currentTarget.getBoundingClientRect();
		grip.current = { x: event.clientX - rect.x, y: event.clientY - rect.y };
		event.currentTarget.setPointerCapture(event.pointerId);
	}
	function move(event: ReactPointerEvent<HTMLElement>) {
		if (!grip.current) return;
		const { offsetWidth, offsetHeight } = event.currentTarget;
		const inside = (value: number, room: number) =>
			Math.max(EDGE, Math.min(value, room - EDGE));
		const at = {
			x: inside(
				event.clientX - grip.current.x,
				window.innerWidth - offsetWidth,
			),
			y: inside(
				event.clientY - grip.current.y,
				window.innerHeight - offsetHeight,
			),
		};
		const way = event.movementX;
		if (way) setHeading(way < 0 ? "left" : "right");
		last.current = at;
		setDragged(at);
	}
	function release() {
		if (key && last.current) remember(key, last.current);
		grip.current = undefined;
		last.current = undefined;
		setHeading(undefined);
	}
	return {
		dragged,
		heading,
		handlers: {
			onPointerDown: down,
			onPointerMove: move,
			onPointerUp: release,
			onPointerCancel: release,
		},
	};
}
