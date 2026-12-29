import { Drawer, Modal } from "@earendil-works/elanor-react";
import {
	type KindName,
	Pi,
	PI_WORKSPACE,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CloseIcon,
	ErrorLine,
	SearchIcon,
	useAction,
	useKindIcon,
	useLinks,
	useMessages,
	useNames,
	useNarrowViewport,
	useRolePlaces,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Actor } from "../contract.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed, type WorkOnTarget } from "./context.tsx";
import { webMessages } from "./messages.ts";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./composer.module.css";

const MAKES_SESSION = { makes: SessionWorkspace } as const;

type PlaceOption = {
	readonly workspace: WorkspaceId;
	readonly kind: KindName;
	readonly name: string;
	readonly hint: string;
	readonly search: string;
	readonly isPostProject: boolean;
};

type PickItem =
	| { readonly kind: "bot"; readonly actor: Actor; readonly session: SessionId }
	| { readonly kind: "project"; readonly place: PlaceOption };

function WorkOnPicker({
	target,
	onClose,
}: {
	readonly target: WorkOnTarget;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld, directory } = useFeed();
	const roamLinks = useLinks();
	const names = useNames();
	const iconOf = useKindIcon();
	const placesHold = useRolePlaces(PI_WORKSPACE, MAKES_SESSION);
	const action = useAction(apiHeld);

	const [query, setQuery] = useState("");
	const [note, setNote] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);

	const { reload } = directory;
	useEffect(() => {
		reload();
		requestAnimationFrame(() => searchRef.current?.focus());
	}, [reload, target.postId]);

	const needle = query.trim().toLowerCase();

	const bots = useMemo(() => {
		const list = directory.actors.filter(
			(actor): actor is Actor & { readonly session: SessionId } =>
				actor.kind === "bot" && Boolean(actor.session),
		);
		if (!needle) return list;
		return list.filter(
			(actor) =>
				actor.name.toLowerCase().includes(needle) ||
				actor.handle.toLowerCase().includes(needle) ||
				actor.about.toLowerCase().includes(needle),
		);
	}, [directory.actors, needle]);

	const noProjectLabel = t("noProject");
	const projects = useMemo((): PlaceOption[] => {
		if (placesHold.kind !== "ready") return [];
		const rows: PlaceOption[] = placesHold.rows.map((row) => {
			const isPi = row.kind === Pi.name;
			const rawName = names.place(row.kind, row.name);
			const path = row.path
				.slice(1, -1)
				.map((step) => step.name)
				.join(" › ");
			const name = isPi ? noProjectLabel : rawName;
			const hint = isPi ? rawName : path;
			return {
				workspace: row.workspace,
				kind: row.kind,
				name,
				hint,
				search: `${name} ${hint}`.toLowerCase(),
				isPostProject: target.workspace === row.workspace,
			};
		});
		const filtered = needle
			? rows.filter((row) => row.search.includes(needle))
			: rows;
		return filtered.sort((a, b) => {
			if (a.isPostProject !== b.isPostProject) return a.isPostProject ? -1 : 1;
			const aPi = a.kind === Pi.name ? 1 : 0;
			const bPi = b.kind === Pi.name ? 1 : 0;
			if (aPi !== bPi) return aPi - bPi;
			return a.name.localeCompare(b.name);
		});
	}, [names, needle, noProjectLabel, placesHold, target.workspace]);

	const pick = async (item: PickItem) => {
		const prompt = note.trim();
		const res = await action.run((ctx) =>
			api.startSession(
				{
					postId: target.postId,
					...(item.kind === "bot"
						? { targetSession: item.session }
						: { workspace: item.place.workspace }),
					...(prompt ? { prompt } : {}),
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			onClose();
			roamLinks.open({
				kind: "workspace",
				workspace: res.value.session as unknown as WorkspaceId,
			});
		}
	};

	const firstPick: PickItem | undefined = bots[0]
		? { kind: "bot", actor: bots[0], session: bots[0].session }
		: projects[0]
			? { kind: "project", place: projects[0] }
			: undefined;

	return (
		<div className={styles["workOnBody"]}>
			<div className={styles["workOnSearchWrap"]}>
				<SearchIcon />
				<input
					aria-label={t("search")}
					className={styles["workOnSearchInput"]}
					onChange={(event) => setQuery(event.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && firstPick && !action.pending) {
							event.preventDefault();
							void pick(firstPick);
						}
					}}
					placeholder={t("search")}
					ref={searchRef}
					type="search"
					value={query}
				/>
			</div>

			<input
				aria-label={t("workOnNote")}
				className={styles["workOnNoteInput"]}
				onChange={(event) => setNote(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && firstPick && !action.pending) {
						event.preventDefault();
						void pick(firstPick);
					}
				}}
				placeholder={t("workOnNote")}
				type="text"
				value={note}
			/>

			{action.error ? <ErrorLine text={action.error} /> : null}

			<div className={styles["workOnList"]}>
				{bots.length > 0 ? (
					<section className={styles["workOnGroup"]}>
						<h3 className={styles["workOnGroupTitle"]}>{t("bots")}</h3>
						{bots.map((actor) => (
							<button
								className={styles["workOnRow"]}
								disabled={action.pending}
								key={actor.id}
								onClick={() =>
									void pick({
										kind: "bot",
										actor,
										session: actor.session,
									})
								}
								type="button"
							>
								<ActorAvatar actor={actor} showBusy size={32} />
								<span className={styles["workOnRowBody"]}>
									<span className={styles["workOnRowTitle"]}>{actor.name}</span>
									<span className={styles["workOnRowMeta"]}>
										@{actor.handle}
										{actor.about ? ` · ${actor.about}` : ""}
									</span>
								</span>
							</button>
						))}
					</section>
				) : null}

				{projects.length > 0 ? (
					<section className={styles["workOnGroup"]}>
						<h3 className={styles["workOnGroupTitle"]}>{t("projects")}</h3>
						{projects.map((place) => {
							const Icon = iconOf(place.kind);
							return (
								<button
									className={styles["workOnRow"]}
									disabled={action.pending}
									key={place.workspace}
									onClick={() => void pick({ kind: "project", place })}
									type="button"
								>
									<span className={styles["workOnProjectIcon"]}>
										<Icon />
									</span>
									<span className={styles["workOnRowBody"]}>
										<span className={styles["workOnRowTitle"]}>
											{place.name}
										</span>
										{place.hint ? (
											<span className={styles["workOnRowMeta"]}>
												{place.hint}
											</span>
										) : null}
									</span>
								</button>
							);
						})}
					</section>
				) : null}

				{bots.length === 0 &&
				projects.length === 0 &&
				placesHold.kind !== "loading" ? (
					<div className={styles["workOnEmpty"]}>{t("noResults")}</div>
				) : null}
			</div>
		</div>
	);
}

export function WorkOnSheet({
	target,
	onClose,
}: {
	readonly target: WorkOnTarget | null;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(webMessages);
	const narrow = useNarrowViewport();
	const open = target !== null;

	const body = target ? (
		<WorkOnPicker onClose={onClose} target={target} />
	) : null;

	if (narrow) {
		return (
			<Drawer.Root
				onOpenChange={(next) => {
					if (!next) onClose();
				}}
				open={open}
			>
				<Drawer.Portal>
					<Drawer.Backdrop />
					<Drawer.Viewport>
						<Drawer.Popup className={styles["sheetPopup"]}>
							<div className={styles["sheetHeader"]}>
								<Drawer.Title>{t("workOnThis")}</Drawer.Title>
								<TipIconButton label={t("close")} onClick={onClose}>
									<CloseIcon />
								</TipIconButton>
							</div>
							{body}
						</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		);
	}

	return (
		<Modal.Root
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			open={open}
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles["workOnPopup"]}>
						<div className={styles["sheetHeader"]}>
							<Modal.Title>{t("workOnThis")}</Modal.Title>
							<TipIconButton label={t("close")} onClick={onClose}>
								<CloseIcon />
							</TipIconButton>
						</div>
						<Modal.Body>{body}</Modal.Body>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
