// An animated bot stands beside the message box of its own chat, where there is room for it.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { JobsPage, Taggable } from "../contract.ts";
import { isPet, lookingAt, type Mood } from "../pet.ts";
import { placeOf } from "../place.ts";
import styles from "./bots.module.css";
import { Pet } from "./face.tsx";
import { usePetSheet } from "./pet-sheet.ts";

/** The pet and some air around it. */
const ROOM_PX = 130;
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

function useRoom(marker: { readonly current: HTMLElement | null }) {
	const [room, setRoom] = useState(false);
	useEffect(() => {
		const box = marker.current?.offsetParent;
		const pane = marker.current?.closest("[data-pane-body]") ?? document.body;
		if (!box) return;
		const measure = () =>
			setRoom(
				box.getBoundingClientRect().left - pane.getBoundingClientRect().left >=
					ROOM_PX,
			);
		const observer = new ResizeObserver(measure);
		observer.observe(pane);
		observer.observe(box);
		return () => observer.disconnect();
	}, [marker]);
	return room;
}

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
	const room = useRoom(marker);
	const [mood, ended] = useMood(session);
	const around = useLooksAround(face);
	const look = useLook(marker, room && around && mood === "idle");
	return (
		<span className={styles["companion"]} ref={marker}>
			{room ? (
				<Pet
					at={look}
					className={styles["companionPet"]}
					mood={mood}
					onEnd={ended}
					face={face}
				/>
			) : null}
		</span>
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
