import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SwarmSnapshot } from "../contract.ts";
import { messages } from "../messages.ts";
import { CrewDot } from "./crew-dot.tsx";
import type { CrewMember } from "./crew.ts";
import { finished, type Part, partsOf } from "./pieces.ts";
import css from "./swarm.module.css";

/** How far the goal is: what the user must settle, then each part with its pieces and who is on them now. */
export function OverviewTab({
	swarm,
	crew,
	openThread,
}: {
	readonly swarm: SwarmSnapshot;
	readonly crew: readonly CrewMember[];
	readonly openThread: (thread: string) => void;
}) {
	const { t } = useMessages(messages);
	const parts = partsOf(swarm);
	const working = crew.filter((member) => member.state === "working");
	const loose = working.filter(
		(member) =>
			!parts.some((part) =>
				part.pieces.some((piece) => piece.id === member.thread),
			),
	);
	return (
		<div className={css["scroll"]} data-swarm-overview="">
			<details className={css["goal"]}>
				<summary>{swarm.swarm.task || swarm.swarm.title}</summary>
			</details>
			{swarm.needs.length > 0 ? (
				<section className={css["needs"]} data-swarm-needs="">
					<h3>{t("needsYou")}</h3>
					{swarm.needs.map((need) => (
						<div key={need.id}>
							<strong>{need.title}</strong>
							{need.why ? <p>{need.why}</p> : null}
						</div>
					))}
				</section>
			) : null}
			{parts.map((part) => (
				<PartRow
					key={part.channel}
					openThread={openThread}
					part={part}
					working={working}
				/>
			))}
			{parts.length === 0 ? (
				<p className={css["empty"]}>{t("noPieces")}</p>
			) : null}
			{loose.length > 0 ? <Workers members={loose} /> : null}
		</div>
	);
}

function PartRow({
	part,
	working,
	openThread,
}: {
	readonly part: Part;
	readonly working: readonly CrewMember[];
	readonly openThread: (thread: string) => void;
}) {
	const { t } = useMessages(messages);
	const done = finished(part);
	const on = (thread: string) =>
		working.filter((member) => member.thread === thread);
	return (
		<details
			className={css["part"]}
			data-swarm-part={part.channel}
			open={!done}
		>
			<summary>
				<span className={css["partName"]}>{part.channel}</span>
				<span aria-hidden="true" className={css["boxes"]}>
					{part.pieces.map((piece, at) => (
						<i data-done={at < part.done ? "" : undefined} key={piece.id} />
					))}
				</span>
				<span className={css["count"]}>
					{t("doneOf", part.done, part.pieces.length)}
				</span>
			</summary>
			<ul>
				{part.pieces.map((piece) => (
					<li key={piece.id}>
						<button
							data-done={piece.status === "completed" ? "" : undefined}
							onClick={() => openThread(piece.id)}
							type="button"
						>
							{piece.title}
						</button>
						{piece.status === "open" ? (
							<Workers members={on(piece.id)} />
						) : null}
					</li>
				))}
			</ul>
		</details>
	);
}

function Workers({ members }: { readonly members: readonly CrewMember[] }) {
	if (members.length === 0) return null;
	return (
		<span className={css["workers"]}>
			{members.map((member) => (
				<span key={member.conversation}>
					<CrewDot state={member.state} />
					{member.name}
				</span>
			))}
		</span>
	);
}
