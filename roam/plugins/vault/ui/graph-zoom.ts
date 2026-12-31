import { type RefObject, useCallback, useEffect, useRef } from "react";

export interface Camera {
	x: number;
	y: number;
	zoom: number;
}

interface Point {
	clientX: number;
	clientY: number;
}

function pinch(points: Map<number, Point>) {
	const [a, b] = points.values();
	if (!a || !b) return;
	return {
		clientX: (a.clientX + b.clientX) / 2,
		clientY: (a.clientY + b.clientY) / 2,
		distance: Math.max(
			1,
			Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
		),
	};
}

export function useGraphZoom(
	canvasRef: RefObject<HTMLCanvasElement | null>,
	cameraRef: RefObject<Camera>,
	autoFitRef: RefObject<boolean>,
	redrawRef: RefObject<boolean>,
) {
	const touches = useRef(new Map<number, Point>());
	// Keep the world point under the cursor or moving midpoint fixed to it.
	const zoom = useCallback(
		(factor: number, from?: Point, to = from) => {
			const canvas = canvasRef.current;
			if (!canvas) return;
			const rect = canvas.getBoundingClientRect();
			const cx = rect.left + rect.width / 2,
				cy = rect.top + rect.height / 2;
			const cam = cameraRef.current;
			const next = Math.max(0.08, Math.min(3.5, cam.zoom * factor));
			cameraRef.current = {
				x:
					cam.x +
					((to?.clientX ?? cx) - cx) / next -
					((from?.clientX ?? cx) - cx) / cam.zoom,
				y:
					cam.y +
					((to?.clientY ?? cy) - cy) / next -
					((from?.clientY ?? cy) - cy) / cam.zoom,
				zoom: next,
			};
			autoFitRef.current = false;
			redrawRef.current = true;
		},
		[canvasRef, cameraRef, autoFitRef, redrawRef],
	);
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			zoom(event.deltaY < 0 ? 1.12 : 0.89, event);
		};
		canvas.addEventListener("wheel", onWheel, { passive: false });
		return () => canvas.removeEventListener("wheel", onWheel);
	}, [canvasRef, zoom]);
	return {
		zoom,
		start(event: PointerEvent) {
			if (event.pointerType === "touch")
				touches.current.set(event.pointerId, event);
			return touches.current.size >= 2;
		},
		move(event: PointerEvent) {
			const active = touches.current;
			if (!active.has(event.pointerId)) return false;
			const before = pinch(active);
			active.set(event.pointerId, event);
			if (!before) return false;
			const after = pinch(active);
			if (after) zoom(after.distance / before.distance, before, after);
			return true;
		},
		end(id: number) {
			touches.current.delete(id);
		},
	};
}
