import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useDrag } from "./shared/roam-floating/drag.ts";
import styles from "./poll.module.css";

// Follow the chat until moved. Re-clamp on folding, rotation and phone keyboard changes.
export function FloatingPoll({
	root,
	header,
	children,
}: {
	root: Element;
	header: ReactNode;
	children?: ReactNode;
}) {
	const ref = useRef<HTMLElement>(null);
	const { dragged, handlers } = useDrag();
	const [box, setBox] = useState({
		left: 0,
		top: 0,
		width: 0,
		height: 0,
		right: 0,
		start: 0,
		w: 0,
		h: 0,
	});
	useLayoutEffect(() => {
		const panel = ref.current!;
		const viewport = window.visualViewport;
		const measure = () => {
			const chat = root.getBoundingClientRect();
			setBox({
				left: viewport?.offsetLeft ?? 0,
				top: viewport?.offsetTop ?? 0,
				width: viewport?.width ?? window.innerWidth,
				height: viewport?.height ?? window.innerHeight,
				right: chat.width ? chat.right : 0,
				start: chat.top,
				w: panel.offsetWidth,
				h: panel.offsetHeight,
			});
		};
		const observer = new ResizeObserver(measure);
		observer.observe(root);
		observer.observe(panel);
		measure();
		viewport?.addEventListener("resize", measure);
		viewport?.addEventListener("scroll", measure);
		return () => {
			observer.disconnect();
			viewport?.removeEventListener("resize", measure);
			viewport?.removeEventListener("scroll", measure);
		};
	}, [root]);
	const { left, top, width, height, right, start, w, h } = box;
	return (
		<aside
			ref={ref}
			className={styles["floating"]}
			data-floating-poll=""
			data-folded={!children}
			style={{
				visibility: right ? "visible" : "hidden",
				left: Math.max(
					left + 8,
					Math.min(dragged?.x ?? right - w - 12, left + width - w - 8),
				),
				top: Math.max(
					top + 8,
					Math.min(dragged?.y ?? start + 12, top + height - h - 8),
				),
				maxWidth: Math.max(0, width - 16),
				maxHeight: Math.max(0, height - 16),
			}}
			{...handlers}
			onPointerDown={(event) => {
				if (event.target instanceof Element && event.target.closest("header"))
					handlers.onPointerDown(event);
			}}
		>
			<header>
				<span aria-hidden="true" className={styles["grip"]} />
				{header}
			</header>
			{children && <div className={styles["content"]}>{children}</div>}
		</aside>
	);
}
