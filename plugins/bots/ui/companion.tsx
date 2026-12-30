// An animated bot stands in its own chat: beside the message box until somebody drags it elsewhere.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	createPortal,
	useHeld,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { JobsPage, Taggable } from "../contract.ts";
import { isPet, lookingAt, type Mood } from "../pet.ts";
import { placeOf } from "../place.ts";
import { type Point, useDrag } from "../shared/roam-floating/drag.ts";
import { ThreadBadge } from "./thread-badge.tsx";
import styles from "./bots.module.css";
import { Pet } from "./face.tsx";
import { type Around, holdOn, placeAt, recall, remember } from "./hold-on.ts";
import { usePetSheet } from "./pet-sheet.ts";

/** The figure and some air around it. */
const ROOM_PX = 130;
const TALL_PX = 112;
const WIDE_PX = 560;
/** It looks at a pointer that moves, not at one that lies there. */
const LOOKS_MS = 2_000;
const TOO_CLOSE_PX = 40;
const greeted = new Set<SessionId>();

/** What the chat asks of people: nothing, it is working, it waits for somebody, it failed. */
export function useAttention(session: SessionId) {
	const hold = useWorkspace(placeOf(session), ["activity"]);
	return hold.kind === "ready" ? hold.held.data.activity.attention : "none";
}
export const MOOD_OF = {
	none: undefined,
	working: "running",
	"needs-you": "waiting",
	failed: "failed",
} as const;

function useMood(session: SessionId): [Mood, () => void] {
	const attention = useAttention(session);
	const hold = useHeld(JobsPage, {}, ["jobs"]);
	const done =
		hold.kind === "ready"
			? hold.held.data.jobs.filter(
					({ bot, state }) => bot === session && state === "done",
				).length
			: 0;
	const [once, setOnce] = useState<Mood | undefined>(() =>
		greeted.has(session) ? undefined : "waving",
	);
	const before = useRef({ attention, done });
	useEffect(() => {
		greeted.add(session);
	}, [session]);
	useEffect(() => {
		const was = before.current;
		if (attention === "working") {
			if (was.attention !== "working") before.current = { attention, done };
			return;
		}
		if (was.attention === "working" && attention === "none")
			setOnce(done > was.done ? "jumping" : "review");
		before.current = { attention, done };
	}, [attention, done]);
	return [MOOD_OF[attention] ?? once ?? "idle", () => setOnce(undefined)];
}

/** Where the message box and its chat are. Nothing on a phone or while another tab covers the chat. */
function useAround(marker: { readonly current: HTMLElement | null }) {
	const [around, setAround] = useState<Around>();
	useEffect(() => {
		const box = marker.current?.offsetParent;
		const pane = marker.current?.closest("[data-pane-body]") ?? document.body;
		if (!box) return;
		const measure = () => {
			const chat = pane.getBoundingClientRect();
			setAround(
				chat.width < WIDE_PX
					? undefined
					: { box: box.getBoundingClientRect(), chat },
			);
		};
		const observer = new ResizeObserver(measure);
		observer.observe(document.body);
		// Whatever grows between them moves the box.
		for (
			let part: Element | null = box;
			part && part !== document.body;
			part = part === pane ? null : part.parentElement
		)
			observer.observe(part);
		return () => observer.disconnect();
	}, [marker]);
	return around;
}

/** Beside the message box, else in the chat's top right corner. */
const firstSpot = ({ box, chat }: Around): Point =>
	box.left - chat.left >= ROOM_PX
		? { x: box.left - ROOM_PX, y: box.bottom - TALL_PX }
		: { x: chat.right - ROOM_PX, y: chat.top + 8 };

function useLook(
	marker: { readonly current: HTMLElement | null },
	on: boolean,
) {
	const [look, setLook] = useState<string>();
	useEffect(() => {
		if (!on || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		let rest: ReturnType<typeof setTimeout> | undefined;
		const move = ({ clientX, clientY }: PointerEvent) => {
			const box = marker.current?.getBoundingClientRect();
			if (!box) return;
			const x = clientX - (box.left + box.width / 2);
			const y = clientY - (box.top + box.height / 3);
			clearTimeout(rest);
			setLook(Math.hypot(x, y) < TOO_CLOSE_PX ? undefined : lookingAt(x, y));
			rest = setTimeout(() => setLook(undefined), LOOKS_MS);
		};
		window.addEventListener("pointermove", move, { passive: true });
		return () => {
			clearTimeout(rest);
			window.removeEventListener("pointermove", move);
			setLook(undefined);
		};
	}, [marker, on]);
	return look;
}

/** Older sheets can't look around. */
function useLooksAround(face: string) {
	const sheet = usePetSheet(face);
	const [tall, setTall] = useState(false);
	useEffect(() => {
		if (!sheet) return;
		const image = new Image();
		image.onload = () =>
			setTall(image.naturalHeight > image.naturalWidth * 1.3);
		image.src = sheet;
		return () => {
			image.onload = null;
		};
	}, [sheet]);
	return tall;
}

function Standing({ session, face }: { session: SessionId; face: string }) {
	const marker = useRef<HTMLSpanElement>(null);
	const figure = useRef<HTMLDivElement>(null);
	const around = useAround(marker);
	const [held, setHeld] = useState(() => recall(session));
	const { dragged, heading, handlers } = useDrag(
		(at, { offsetWidth, offsetHeight }) => {
			if (!around) return;
			const now = holdOn(
				at,
				{ width: offsetWidth, height: offsetHeight },
				around,
			);
			setHeld(now);
			remember(session, now);
		},
	);
	const [mood, ended] = useMood(session);
	const looks = useLooksAround(face);
	const at =
		around && (dragged ?? (held ? placeAt(held, around) : firstSpot(around)));
	const look = useLook(figure, !!at && looks && !heading && mood === "idle");
	return (
		<>
			<span className={styles["marker"]} ref={marker} />
			{at
				? createPortal(
						<div
							className={styles["companion"]}
							ref={figure}
							style={{
								left: `clamp(8px, ${at.x}px, 100vw - 7rem)`,
								top: `clamp(8px, ${at.y}px, 100vh - 7.5rem)`,
							}}
							{...handlers}
						>
							<Pet
								at={heading ? undefined : look}
								className={styles["companionPet"]}
								face={face}
								mood={heading ?? mood}
								onEnd={ended}
							/>
							<ThreadBadge bot={session} />
						</div>,
						document.body,
					)
				: null}
		</>
	);
}

export function Companion({ session }: { session: SessionId }) {
	const hold = useHeld(Taggable, {}, ["bots"]);
	const face =
		hold.kind === "ready"
			? hold.held.data.bots.find((bot) => bot.session === session)?.face
			: undefined;
	return face && isPet(face) ? (
		<Standing key={session} face={face} session={session} />
	) : null;
}
