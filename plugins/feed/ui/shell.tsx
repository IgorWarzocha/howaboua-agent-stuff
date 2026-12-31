import { ImageViewer, Tooltip } from "@earendil-works/elanor-react";
import {
	type AppProps,
	ErrorLine,
	NotAvailable,
	Settings,
	type ThingViewProps,
	useHeld,
	useMessages,
	useSheet,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState, useLayoutEffect, useRef, useCallback } from "react";
import { FeedApi, type FeedKind } from "../contract.ts";
import { BookmarksView } from "./bookmarks-view.tsx";
import { ComposeSheet } from "./compose-sheet.tsx";
import {
	type ComposeMode,
	FeedProvider,
	NO_READ,
	type WorkOnTarget,
} from "./context.tsx";
import { ExploreView } from "./explore-view.tsx";
import { HomeView } from "./home-view.tsx";
import { webMessages } from "./messages.ts";
import { DesktopNav, PhoneBottomBar } from "./nav.tsx";
import { NotificationsView } from "./notifications-view.tsx";
import { ProfileView } from "./profile-view.tsx";
import { RightRail } from "./right-rail.tsx";
import type { FeedRoute } from "./route.ts";
import { ThreadView } from "./thread-view.tsx";
import { WorkOnSheet } from "./work-on-sheet.tsx";
import styles from "./feed.module.css";

function FeedRouteContent({
	route,
	go,
}: {
	readonly route: FeedRoute;
	readonly go: (route: FeedRoute) => void;
}) {
	switch (route.kind) {
		case "home":
			return <HomeView />;
		case "tag":
			return (
				<HomeView
					onClearTag={() => go({ kind: "home" })}
					tagFilter={route.tag}
				/>
			);
		case "notifications":
			return <NotificationsView />;
		case "explore":
			return <ExploreView />;
		case "bookmarks":
			return <BookmarksView />;
		case "post":
			return <ThreadView key={route.postId} postId={route.postId} />;
		case "profile":
			return <ProfileView key={route.actorId} actorId={route.actorId} />;
		case "settings":
			return null;
	}
}

function FeedImageViewer({
	viewer,
}: {
	readonly viewer: ReturnType<typeof ImageViewer.createHandle>;
}) {
	const { t } = useMessages(webMessages);
	const sheet = useSheet();
	return (
		<ImageViewer.Root
			handle={viewer}
			open={sheet.isOpen("photo")}
			onOpenChange={(open) => (open ? sheet.open("photo") : sheet.close())}
		>
			<ImageViewer.Popup
				label={(index, count) => `${index + 1} / ${count}`}
				zoom={{}}
			>
				<ImageViewer.Close
					className={styles["viewerAction"]}
					aria-label={t("close")}
				/>
				<ImageViewer.Previous aria-label={t("back")} />
				<ImageViewer.Next aria-label={t("showMore")} />
				<ImageViewer.Picture />
				<ImageViewer.Count />
				<ImageViewer.Zoom />
				<ImageViewer.Actions>
					<ImageViewer.Download className={styles["viewerAction"]} />
				</ImageViewer.Actions>
			</ImageViewer.Popup>
		</ImageViewer.Root>
	);
}

function useTimelineScroll(route: FeedRoute, ready: boolean) {
	const shell = useRef<HTMLDivElement>(null);
	const positions = useRef(new Map<string, number>());
	const destination = JSON.stringify(route);
	useLayoutEffect(() => {
		const pane = shell.current;
		if (!pane || !ready) return;
		const key = window.navigation.currentEntry?.key ?? destination;
		// Forward history can disappear on a new navigation.
		const live = new Set(window.navigation.entries().map((entry) => entry.key));
		for (const saved of positions.current.keys())
			if (!live.has(saved)) positions.current.delete(saved);
		const target = positions.current.get(key) ?? 0;
		const content = pane.querySelector("main");
		const restore = () => {
			pane.scrollTop = target;
			if (pane.scrollTop >= target - 1) observer.disconnect();
		};
		const observer = new ResizeObserver(restore);
		if (content) observer.observe(content);
		restore();
		const remember = () => {
			positions.current.set(key, pane.scrollTop);
		};
		// Stop chasing the old offset once the reader takes over during loading.
		const stop = () => observer.disconnect();
		pane.addEventListener("touchstart", stop);
		pane.addEventListener("wheel", stop);
		pane.addEventListener("scroll", remember);
		return () => {
			observer.disconnect();
			pane.removeEventListener("touchstart", stop);
			pane.removeEventListener("wheel", stop);
			pane.removeEventListener("scroll", remember);
		};
	}, [destination, ready]);
	return shell;
}

function FeedExperience({
	route,
	embedded = false,
}: {
	readonly route: ViewRoute<FeedRoute>;
	readonly embedded?: boolean;
}) {
	const hold = useHeld(FeedApi, {}, NO_READ);
	const [composeMode, setComposeMode] = useState<ComposeMode | null>(null);
	const [workOnTarget, setWorkOnTarget] = useState<WorkOnTarget | null>(null);
	const { open, close, isOpen } = useSheet();
	const openCompose = useCallback(
		(mode: ComposeMode) => {
			setComposeMode(mode);
			open("compose", { ended: () => setComposeMode(null) });
		},
		[open],
	);
	const shell = useTimelineScroll(route.value, hold.kind === "ready");
	const viewer = useMemo(() => ImageViewer.createHandle(), []);

	switch (hold.kind) {
		case "loading":
			return null;
		case "unavailable":
			return (
				<div className={styles["fullState"]}>
					{hold.why ? <ErrorLine text={hold.why} /> : <NotAvailable />}
				</div>
			);
		case "failed":
			return (
				<div className={styles["fullState"]}>
					<ErrorLine text={hold.error} />
				</div>
			);
		case "ready":
			return (
				<Tooltip.Provider delay={300}>
					<FeedProvider
						apiHeld={hold.held}
						embedded={embedded}
						go={route.go}
						openCompose={openCompose}
						openWorkOn={setWorkOnTarget}
						replace={route.replace}
						route={route.value}
						viewer={viewer}
					>
						{embedded ? (
							<div className={styles["hostedShell"]}>
								<div className={styles["hostedGrid"]}>
									<main className={styles["centerCol"]}>
										<FeedRouteContent go={route.go} route={route.value} />
									</main>
									<RightRail />
								</div>
							</div>
						) : (
							<div ref={shell} className={styles["shell"]}>
								<DesktopNav />
								<main className={styles["centerCol"]}>
									<FeedRouteContent go={route.go} route={route.value} />
								</main>
								<RightRail />
								<PhoneBottomBar />
							</div>
						)}
						<ComposeSheet
							mode={isOpen("compose") ? composeMode : null}
							onClose={close}
						/>
						<WorkOnSheet
							onClose={() => setWorkOnTarget(null)}
							target={workOnTarget}
						/>
						<FeedImageViewer viewer={viewer} />
					</FeedProvider>
				</Tooltip.Provider>
			);
	}
}

export function CodingHostedFeedView({
	route,
}: ThingViewProps<typeof FeedKind, readonly [], FeedRoute>) {
	return <FeedExperience embedded route={route} />;
}

export function FeedAppView({ focus, route }: AppProps<FeedRoute>) {
	if (
		route.value.kind === "settings" &&
		focus &&
		(focus.kind === "workspace" || focus.kind === "thing")
	) {
		return <Settings target={focus} />;
	}
	return <FeedExperience route={route} />;
}
