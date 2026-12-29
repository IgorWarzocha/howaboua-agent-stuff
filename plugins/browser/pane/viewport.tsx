import { BACKGROUND_CONTEXT, type WithTicks } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type {
	AgentPresence,
	BrowserSession,
	BrowserFrame,
} from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./browser.module.css";

export function Viewport({
	agents,
	control,
	frame,
	currentUrl,
	run,
}: {
	agents: readonly AgentPresence[];
	control:
		| Pick<
				WithTicks<typeof BrowserSession, ["control"]>,
				"click" | "scroll" | "type" | "pressKey" | "resize"
		  >
		| undefined;
	frame: BrowserFrame | null;
	currentUrl: string;
	run: (fn: () => Promise<unknown>) => void;
}) {
	const { t } = useMessages(messages);
	const viewport = useRef<HTMLButtonElement>(null);
	const [size, setSize] = useState<{
		width: number;
		height: number;
		deviceScaleFactor: number;
	}>();
	const [touch, setTouch] = useState<number>();
	useEffect(() => {
		const element = viewport.current;
		if (!element) return;
		const measure = () => {
			const width = element.clientWidth;
			const height = element.clientHeight;
			const deviceScaleFactor = window.devicePixelRatio;
			if (width && height)
				setSize((prev) =>
					prev?.width === width &&
					prev.height === height &&
					prev.deviceScaleFactor === deviceScaleFactor
						? prev
						: { width, height, deviceScaleFactor },
				);
		};
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		window.addEventListener("resize", measure);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
		};
	}, []);
	const tabId = frame?.tabId;
	const permitted = !!control;
	const resize = useEffectEvent(() => {
		if (control && size && tabId)
			run(() => control.resize({ tabId, ...size }, BACKGROUND_CONTEXT));
	});
	useEffect(() => {
		if (!size || !tabId || !permitted) return;
		const timer = window.setTimeout(resize, 80);
		return () => window.clearTimeout(timer);
	}, [size, tabId, permitted]);

	const point = ({
		clientX,
		clientY,
	}: {
		clientX: number;
		clientY: number;
	}) => {
		const rect = viewport.current
			?.querySelector("img")
			?.getBoundingClientRect();
		if (
			!frame ||
			!rect ||
			!rect.width ||
			!rect.height ||
			clientX < rect.left ||
			clientX > rect.right ||
			clientY < rect.top ||
			clientY > rect.bottom
		)
			return;
		const { tabId, width, height } = frame;
		return {
			tabId,
			width,
			height,
			x: Math.min(
				width - 1,
				Math.round(((clientX - rect.left) * width) / rect.width),
			),
			y: Math.min(
				height - 1,
				Math.round(((clientY - rect.top) * height) / rect.height),
			),
		};
	};
	const handleImageClick = (e: React.MouseEvent<HTMLButtonElement>) => {
		const target = point(e);
		if (!control || !target || !e.detail) return;
		const button =
			e.button === 1 ? "middle" : e.button === 2 ? "right" : "left";
		run(() => control.click({ ...target, button }, BACKGROUND_CONTEXT));
	};
	const scroll = (
		at: { clientX: number; clientY: number },
		deltaX: number,
		deltaY: number,
	) => {
		const target = point(at);
		if (!control || !target) return;
		run(() =>
			control.scroll({ ...target, deltaX, deltaY }, BACKGROUND_CONTEXT),
		);
	};

	const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
		if (!control || !frame) return;
		if (["Control", "Alt", "Meta", "Shift", "Tab"].includes(e.key)) return;
		e.preventDefault();
		if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
			run(() =>
				control.type({ tabId: frame.tabId, text: e.key }, BACKGROUND_CONTEXT),
			);
		} else {
			run(() =>
				control.pressKey(
					{
						tabId: frame.tabId,
						key: [
							e.ctrlKey ? "Control" : "",
							e.metaKey ? "Meta" : "",
							e.altKey ? "Alt" : "",
							e.shiftKey ? "Shift" : "",
							e.key,
						]
							.filter(Boolean)
							.join("+"),
					},
					BACKGROUND_CONTEXT,
				),
			);
		}
	};
	return (
		<button
			ref={viewport}
			type="button"
			aria-label={t("paneTitle")}
			className={styles["viewport"]}
			disabled={!control || !frame}
			onClick={handleImageClick}
			onAuxClick={handleImageClick}
			onContextMenu={(e) => {
				if (control) e.preventDefault();
			}}
			onKeyDown={handleKeyDown}
			onWheel={(e) => scroll(e, e.deltaX, e.deltaY)}
			onTouchStart={(e) => setTouch(e.touches[0]?.clientY)}
			onTouchMove={(e) => {
				const finger = e.touches[0];
				if (
					finger &&
					touch !== undefined &&
					Math.abs(finger.clientY - touch) > 10
				) {
					setTouch(finger.clientY);
					scroll(finger, 0, (touch - finger.clientY) * 2);
				}
			}}
		>
			{frame ? (
				<span
					className={styles["screen"]}
					data-agent={
						agents.length ? (agents.some(isActing) ? "acting" : "here") : "away"
					}
					style={{
						aspectRatio: frame.width / frame.height,
						width: size
							? Math.min(size.width, (size.height * frame.width) / frame.height)
							: undefined,
					}}
				>
					<img
						alt={currentUrl || t("paneTitle")}
						className={styles["frame"]}
						src={frame.dataUrl}
					/>
					{agents.map((agent, at) => (
						<Cursor key={agent.id} agent={agent} frame={frame} tone={at % 3} />
					))}
				</span>
			) : (
				<span className={styles["placeholder"]}>{t("noFrame")}</span>
			)}
		</button>
	);
}

const isActing = ({ action }: AgentPresence) => action !== "thinking";

// One element for as long as the agent is here, so every move is a glide.
function Cursor({
	agent: { name, action, pointer, clicks },
	frame,
	tone,
}: {
	agent: AgentPresence;
	frame: BrowserFrame;
	tone: number;
}) {
	const { t } = useMessages(messages);
	const x = pointer ? pointer.x / frame.width : 0.5;
	const y = pointer ? pointer.y / frame.height : 0.45;
	return (
		<span
			className={styles["cursor"]}
			aria-hidden="true"
			data-resting={!pointer}
			data-tone={tone}
			// Keep the label on the page near its right and bottom edges.
			data-flip={x > 0.7}
			data-above={y > 0.85}
			style={{
				left: Math.min(100, Math.max(0, 100 * x)) + "%",
				top: Math.min(100, Math.max(0, 100 * y)) + "%",
			}}
		>
			{clicks > 0 && <i key={clicks} />}
			<svg viewBox="0 0 24 24" strokeLinejoin="round">
				<path d="M2 2 21 12 13 14 9 22Z" strokeWidth="1.6" />
			</svg>
			<b>
				{name || t("agent")}
				<em>{t(action)}</em>
			</b>
		</span>
	);
}
