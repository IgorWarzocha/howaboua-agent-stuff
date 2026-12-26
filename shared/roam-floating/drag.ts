// Something that floats over Roam's page and a person can put elsewhere.
import {
	type PointerEvent as ReactPointerEvent,
	useRef,
	useState,
} from "react";

export type Point = { x: number; y: number };
const EDGE = 8;

/** Dragged anywhere but its buttons, never off the page. `onDrop` takes over where it was let go. */
export function useDrag(onDrop?: (at: Point, figure: HTMLElement) => void) {
	const [dragged, setDragged] = useState<Point>();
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
	function release(event: ReactPointerEvent<HTMLElement>) {
		if (onDrop && last.current) {
			onDrop(last.current, event.currentTarget);
			setDragged(undefined);
		}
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
