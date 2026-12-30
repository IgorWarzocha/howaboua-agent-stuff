import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	CodeIcon,
	EditSquareIcon,
	HomeIcon,
	homePath,
	PersonIcon,
	SearchIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { messages } from "../messages.ts";
import { ActorAvatar } from "./avatar.tsx";
import { useFeed } from "./context.tsx";
import { BellIcon, BookmarkIcon } from "./icons.tsx";
import { webMessages } from "./messages.ts";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./feed.module.css";

export function DesktopNav() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const {
		route,
		go,
		unreadCount,
		meActorId,
		personName,
		directory,
		canParticipate,
		openCompose,
	} = useFeed();

	const meActor = useMemo(
		() =>
			directory.actors.find((actor) => actor.id === meActorId) ?? {
				id: meActorId ?? "me",
				kind: "person" as const,
				name: personName ?? "You",
				face: "",
			},
		[directory.actors, meActorId, personName],
	);

	const items = [
		{
			key: "home",
			label: t("home"),
			active: route.kind === "home" || route.kind === "tag",
			icon: <HomeIcon />,
			onClick: () => go({ kind: "home" }),
		},
		{
			key: "explore",
			label: coreT("explore"),
			active: route.kind === "explore",
			icon: <SearchIcon />,
			onClick: () => go({ kind: "explore" }),
		},
		{
			key: "notifications",
			label: coreT("notifications"),
			active: route.kind === "notifications",
			icon: (
				<span className={styles["navIconWrap"]}>
					<BellIcon size={21} />
					{unreadCount > 0 ? (
						<span className={styles["navBadge"]}>
							{unreadCount > 99 ? "99+" : unreadCount}
						</span>
					) : null}
				</span>
			),
			onClick: () => go({ kind: "notifications" }),
		},
		{
			key: "bookmarks",
			label: coreT("bookmarks"),
			active: route.kind === "bookmarks",
			icon: <BookmarkIcon size={21} />,
			onClick: () => go({ kind: "bookmarks" }),
		},
		{
			key: "profile",
			label: coreT("profile"),
			active: route.kind === "profile" && route.actorId === meActorId,
			icon: <PersonIcon />,
			onClick: () => {
				if (meActorId) go({ kind: "profile", actorId: meActorId });
			},
		},
	] as const;

	return (
		<nav aria-label={coreT("title")} className={styles["leftNav"]}>
			<div className={styles["leftNavInner"]}>
				<div className={styles["navList"]}>
					{items.map((item) => (
						<button
							aria-current={item.active ? "page" : undefined}
							aria-label={item.label}
							className={styles["navItem"]}
							data-active={item.active || undefined}
							key={item.key}
							onClick={item.onClick}
							title={item.label}
							type="button"
						>
							{item.icon}
							<span className={styles["navLabel"]}>{item.label}</span>
						</button>
					))}

					<a
						aria-label={t("coding")}
						className={styles["navItem"]}
						href={homePath([], CodingApp)}
						title={t("coding")}
					>
						<CodeIcon />
						<span className={styles["navLabel"]}>{t("coding")}</span>
					</a>
				</div>

				{canParticipate(null) ? (
					<button
						aria-label={t("compose")}
						className={styles["composePillBtn"]}
						onClick={() => openCompose({ kind: "new" })}
						title={t("compose")}
						type="button"
					>
						<EditSquareIcon />
						<span className={styles["composePillLabel"]}>{t("compose")}</span>
					</button>
				) : null}

				{meActorId ? (
					<button
						aria-label={coreT("profile")}
						className={styles["navMeBtn"]}
						onClick={() => go({ kind: "profile", actorId: meActorId })}
						title={meActor.name}
						type="button"
					>
						<ActorAvatar actor={meActor} size={36} />
						<span className={styles["navMeMeta"]}>
							<span className={styles["navMeName"]}>{meActor.name}</span>
							{"handle" in meActor && meActor.handle ? (
								<span className={styles["navMeHandle"]}>@{meActor.handle}</span>
							) : null}
						</span>
					</button>
				) : null}
			</div>
		</nav>
	);
}

export function EmbeddedNavActions() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const {
		embedded,
		route,
		go,
		unreadCount,
		meActorId,
		canParticipate,
		openCompose,
	} = useFeed();

	if (!embedded) return null;

	const isHome = route.kind === "home" || route.kind === "tag";

	return (
		<div className={styles["embeddedActions"]}>
			{isHome ? null : (
				<button
					aria-label={t("home")}
					className={styles["embeddedIconBtn"]}
					onClick={() => go({ kind: "home" })}
					title={t("home")}
					type="button"
				>
					<HomeIcon />
				</button>
			)}
			<button
				aria-current={route.kind === "explore" ? "page" : undefined}
				aria-label={coreT("explore")}
				className={styles["embeddedIconBtn"]}
				data-active={route.kind === "explore" || undefined}
				onClick={() => go({ kind: "explore" })}
				title={coreT("explore")}
				type="button"
			>
				<SearchIcon />
			</button>
			<button
				aria-current={route.kind === "notifications" ? "page" : undefined}
				aria-label={coreT("notifications")}
				className={styles["embeddedIconBtn"]}
				data-active={route.kind === "notifications" || undefined}
				onClick={() => go({ kind: "notifications" })}
				title={coreT("notifications")}
				type="button"
			>
				<span className={styles["navIconWrap"]}>
					<BellIcon size={18} />
					{unreadCount > 0 ? (
						<span className={styles["navBadge"]}>
							{unreadCount > 99 ? "99+" : unreadCount}
						</span>
					) : null}
				</span>
			</button>
			<button
				aria-current={route.kind === "bookmarks" ? "page" : undefined}
				aria-label={coreT("bookmarks")}
				className={styles["embeddedIconBtn"]}
				data-active={route.kind === "bookmarks" || undefined}
				onClick={() => go({ kind: "bookmarks" })}
				title={coreT("bookmarks")}
				type="button"
			>
				<BookmarkIcon size={18} />
			</button>
			{meActorId ? (
				<button
					aria-current={
						route.kind === "profile" && route.actorId === meActorId
							? "page"
							: undefined
					}
					aria-label={coreT("profile")}
					className={styles["embeddedIconBtn"]}
					data-active={
						(route.kind === "profile" && route.actorId === meActorId) ||
						undefined
					}
					onClick={() => go({ kind: "profile", actorId: meActorId })}
					title={coreT("profile")}
					type="button"
				>
					<PersonIcon />
				</button>
			) : null}
			{canParticipate(null) ? (
				<button
					aria-label={t("compose")}
					className={styles["embeddedComposeBtn"]}
					onClick={() => openCompose({ kind: "new" })}
					title={t("compose")}
					type="button"
				>
					<EditSquareIcon />
				</button>
			) : null}
		</div>
	);
}

export function PhoneBottomBar() {
	const { t } = useMessages(webMessages);
	const { t: coreT } = useMessages(messages);
	const { route, go, unreadCount, meActorId, canParticipate, openCompose } =
		useFeed();

	return (
		<nav aria-label={coreT("title")} className={styles["phoneBar"]}>
			<TipIconButton
				aria-current={route.kind === "home" ? "page" : undefined}
				label={t("home")}
				onClick={() => go({ kind: "home" })}
			>
				<HomeIcon />
			</TipIconButton>
			<TipIconButton
				aria-current={route.kind === "explore" ? "page" : undefined}
				label={coreT("explore")}
				onClick={() => go({ kind: "explore" })}
			>
				<SearchIcon />
			</TipIconButton>
			{canParticipate(null) ? (
				<TipIconButton
					hierarchy="primary"
					label={t("compose")}
					onClick={() => openCompose({ kind: "new" })}
				>
					<EditSquareIcon />
				</TipIconButton>
			) : null}
			<span className={styles["navIconWrap"]}>
				<TipIconButton
					aria-current={route.kind === "notifications" ? "page" : undefined}
					label={coreT("notifications")}
					onClick={() => go({ kind: "notifications" })}
				>
					<BellIcon size={20} />
				</TipIconButton>
				{unreadCount > 0 ? (
					<span className={styles["navBadge"]}>
						{unreadCount > 99 ? "99+" : unreadCount}
					</span>
				) : null}
			</span>
			<TipIconButton
				aria-current={
					route.kind === "profile" && route.actorId === meActorId
						? "page"
						: undefined
				}
				label={coreT("profile")}
				onClick={() => {
					if (meActorId) go({ kind: "profile", actorId: meActorId });
				}}
			>
				<PersonIcon />
			</TipIconButton>
		</nav>
	);
}
