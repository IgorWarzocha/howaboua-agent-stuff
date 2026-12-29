import { Button } from "@earendil-works/elanor-react";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type CSSProperties,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import type { SwarmSnapshot } from "../contract.ts";
import { messages } from "../messages.ts";
import { CrewDot } from "./crew-dot.tsx";
import type { CrewMember } from "./crew.ts";
import { linkPath, linksOf, placeNodes } from "./graph-layout.ts";
import css from "./swarm.module.css";

/** Lines the newest posts drew stay lit. */
const FRESH_POSTS = 3;
const REPLAY_MS = 350;

/** Who talks to whom: a line per direction, thicker the more they said, lit while it is news. */
export function GraphTab({
	swarm,
	crew,
}: {
	readonly swarm: SwarmSnapshot;
	readonly crew: readonly CrewMember[];
}) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	const arrow = useId();
	const stage = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const [focus, setFocus] = useState<ConversationKey>();
	/** How many posts of the replay are out, undefined while live. */
	const [replayed, setReplayed] = useState<number>();
	const [playing, setPlaying] = useState(false);
	const total = swarm.posts.length;

	useEffect(() => {
		const node = stage.current;
		if (!node) return;
		const observer = new ResizeObserver(() =>
			setSize({ width: node.clientWidth, height: node.clientHeight }),
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		if (!playing || replayed === undefined) return;
		const timer = setTimeout(() => {
			const next = replayed + 1;
			setReplayed(next < total ? next : undefined);
			if (next >= total) setPlaying(false);
		}, REPLAY_MS);
		return () => clearTimeout(timer);
	}, [playing, replayed, total]);

	const posts = useMemo(
		() =>
			replayed === undefined ? swarm.posts : swarm.posts.slice(0, replayed),
		[swarm.posts, replayed],
	);
	const links = useMemo(() => linksOf(posts), [posts]);
	const most = Math.max(1, ...links.map((link) => link.count));
	const fresh = posts.at(-FRESH_POSTS)?.seq ?? 0;
	// By name, so nobody moves when somebody starts or stops working.
	const others = crew
		.filter((member) => !member.lead)
		.map((member) => member.conversation)
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
	const places = placeNodes(swarm.lead, others, size.width, size.height);
	const speaker = replayed === undefined ? undefined : posts.at(-1)?.by;

	return (
		<div className={css["graph"]}>
			<div className={css["stage"]} data-swarm-graph="" ref={stage}>
				<svg aria-hidden="true">
					<defs>
						<marker
							id={arrow}
							markerHeight="7"
							markerUnits="userSpaceOnUse"
							markerWidth="7"
							orient="auto"
							refX="6"
							refY="3.5"
						>
							<path d="M0 0L7 3.5L0 7z" fill="context-stroke" />
						</marker>
					</defs>
					{links.map((link) => {
						const from = places.get(link.from);
						const to = places.get(link.to);
						if (!from || !to) return null;
						return (
							<path
								className={css["link"]}
								d={linkPath(from, to)}
								data-fresh={link.seq >= fresh ? "" : undefined}
								data-muted={
									focus && link.from !== focus && link.to !== focus
										? ""
										: undefined
								}
								key={link.from + " " + link.to}
								markerEnd={`url(#${arrow})`}
								style={
									{
										"--weight": 0.1 + 0.5 * (link.count / most),
									} as CSSProperties
								}
								strokeWidth={1 + 2 * (link.count / most)}
							/>
						);
					})}
				</svg>
				{crew.map((member) => {
					const place = places.get(member.conversation);
					if (!place) return null;
					return (
						<button
							className={css["node"]}
							data-lead={member.lead ? "" : undefined}
							data-speaking={speaker === member.conversation ? "" : undefined}
							key={member.conversation}
							onBlur={() => setFocus(undefined)}
							onClick={() => open?.(member.conversation)}
							onFocus={() => setFocus(member.conversation)}
							onPointerEnter={() => setFocus(member.conversation)}
							onPointerLeave={() => setFocus(undefined)}
							style={{ left: place.x, top: place.y }}
							title={member.name}
							type="button"
						>
							<CrewDot state={member.state} />
							<span>{member.name}</span>
						</button>
					);
				})}
			</div>
			<div className={css["replay"]}>
				<Button
					density="compact"
					disabled={total === 0}
					hierarchy="secondary"
					onClick={() => {
						if (replayed === undefined) setReplayed(0);
						setPlaying(!playing);
					}}
				>
					{playing ? t("replayPause") : t("replayPlay")}
				</Button>
				<input
					aria-label={t("replayPosition")}
					max={total}
					min={0}
					onChange={(event) => {
						const at = Number(event.target.value);
						setPlaying(false);
						setReplayed(at < total ? at : undefined);
					}}
					type="range"
					value={replayed ?? total}
				/>
			</div>
		</div>
	);
}
