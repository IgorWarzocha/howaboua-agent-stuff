import {
	BoltIcon,
	GroupIcon,
	SmartToyIcon,
	useRegistry,
	useComponent,
} from "@earendil-works/pi-roam/v1/web";
import { createElement, type ReactNode } from "react";
import type { Actor } from "../contract.ts";
import { FeedActorFace } from "../registries.ts";
import { PersonPicture } from "../shared/roam-person-picture/picture.ts";
import { initialsOf } from "./format.ts";
import styles from "./feed.module.css";

function fallbackGlyph(kind: Actor["kind"], name: string): ReactNode {
	switch (kind) {
		case "bot":
			return <SmartToyIcon />;
		case "guest":
			return <GroupIcon />;
		case "routine":
			return <BoltIcon />;
		default:
			return <span>{initialsOf(name)}</span>;
	}
}

export function ActorAvatar({
	actor,
	size = 40,
	showBusy = false,
}: {
	readonly actor: Pick<
		Actor,
		"id" | "kind" | "name" | "face" | "busy" | "person"
	>;
	readonly size?: number;
	readonly showBusy?: boolean;
}) {
	const providers = useRegistry(FeedActorFace);
	const Picture = useComponent(PersonPicture);
	const external =
		(actor.kind === "bot" || actor.kind === "guest") &&
		providers &&
		providers.length > 0
			? providers.find((p) => p.kind === actor.kind)
			: undefined;

	const rendered = external?.render({
		actorId: actor.id,
		face: actor.face,
		name: actor.name,
		size,
		...(actor.busy !== undefined ? { busy: actor.busy } : {}),
	}) as ReactNode;

	const isImageUrl =
		!rendered &&
		actor.face.length > 0 &&
		(actor.face.startsWith("data:image/") ||
			actor.face.startsWith("https://") ||
			actor.face.startsWith("http://"));

	const fallback =
		rendered ??
		(isImageUrl ? (
			<img alt="" className={styles["avatarImg"]} src={actor.face} />
		) : (
			fallbackGlyph(actor.kind, actor.name)
		));
	return (
		<span
			className={styles["avatar"]}
			data-kind={actor.kind}
			style={{
				width: size,
				height: size,
				fontSize: Math.max(11, Math.round(size * 0.36)),
			}}
		>
			{actor.kind === "person" && actor.person && Picture
				? createElement(Picture, { person: actor.person, fallback })
				: fallback}
			{showBusy && actor.busy ? (
				<span aria-hidden className={styles["avatarBusyDot"]} />
			) : null}
		</span>
	);
}
