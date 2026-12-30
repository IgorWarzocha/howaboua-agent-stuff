import {
	Pi,
	PI_WORKSPACE,
	type PersonId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ImageViewerHandle } from "@earendil-works/elanor-react";
import {
	type Held,
	useAction,
	useHeld,
	useMe,
	useRolePlaces,
} from "@earendil-works/pi-roam/v1/web";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import {
	type Actor,
	FeedApi,
	FeedInbox,
	type Post,
	type TrendingTag,
} from "../contract.ts";
import type { FeedRoute } from "./route.ts";

export type FeedApiHeld = Held<typeof FeedApi, readonly []>;
type FeedApiMethods = FeedApiHeld["plain"];

export type ComposeMode =
	| { readonly kind: "new"; readonly workspace?: WorkspaceId | null }
	| { readonly kind: "reply"; readonly post: Post }
	| { readonly kind: "quote"; readonly post: Post };

export type WorkOnTarget = {
	readonly postId: string;
	readonly workspace: WorkspaceId | null;
};

export type FeedDirectory = {
	readonly actors: readonly Actor[];
	readonly active: readonly Actor[];
	readonly trending: readonly TrendingTag[];
	readonly reload: () => void;
};

export type FeedContextValue = {
	readonly apiHeld: FeedApiHeld;
	readonly api: FeedApiMethods;
	readonly canParticipate: (workspace: WorkspaceId | null) => boolean;
	readonly person: PersonId | undefined;
	readonly personName: string | undefined;
	readonly meActorId: string | undefined;
	readonly unreadCount: number;
	readonly directory: FeedDirectory;
	readonly viewer: ImageViewerHandle;
	readonly route: FeedRoute;
	readonly go: (route: FeedRoute) => void;
	readonly replace: (route: FeedRoute) => void;
	readonly searchQuery: string;
	readonly setSearchQuery: (query: string) => void;
	readonly openPost: (postId: string) => void;
	readonly openProfile: (actorId: string) => void;
	readonly openTag: (tag: string) => void;
	readonly openCompose: (mode: ComposeMode) => void;
	readonly openWorkOn: (target: WorkOnTarget) => void;
	readonly scopedWorkspace: WorkspaceId | null;
	readonly embedded: boolean;
	readonly feedVersion: number;
	readonly notifyChanged: () => void;
};

const FeedContext = createContext<FeedContextValue | null>(null);

export function useFeed(): FeedContextValue {
	const value = useContext(FeedContext);
	if (!value) throw new Error("FeedContext missing");
	return value;
}

const NO_READ = [] as const;
const REVISION_READ = ["revision"] as const;
const INBOX_READ = ["unreadCount"] as const;

export function useFeedRevision(): number | undefined {
	const hold = useHeld(FeedApi, {}, REVISION_READ);
	return hold.kind === "ready" ? hold.held.data.revision : undefined;
}

export function useFeedUnread(person: PersonId | undefined): number {
	const hold = useHeld(FeedInbox, person ? { person } : undefined, INBOX_READ);
	return hold.kind === "ready" ? hold.held.data.unreadCount : 0;
}

export function FeedProvider({
	apiHeld,
	route,
	go,
	replace,
	viewer,
	openCompose,
	openWorkOn,
	scopedWorkspace = null,
	embedded = false,
	children,
}: {
	readonly apiHeld: FeedApiHeld;
	readonly route: FeedRoute;
	readonly go: (route: FeedRoute) => void;
	readonly replace: (route: FeedRoute) => void;
	readonly viewer: ImageViewerHandle;
	readonly openCompose: (mode: ComposeMode) => void;
	readonly openWorkOn: (target: WorkOnTarget) => void;
	readonly scopedWorkspace?: WorkspaceId | null;
	readonly embedded?: boolean;
	readonly children: ReactNode;
}) {
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const personName = me?.kind === "person" ? me.name : undefined;
	const places = useRolePlaces(PI_WORKSPACE, {});
	const roleRows = places.kind === "ready" ? places.rows : undefined;
	const canParticipate = useMemo(() => {
		const allowed = new Set<WorkspaceId>();
		if (roleRows) {
			for (const { workspace, kind, role } of roleRows) {
				if (role === "viewer") continue;
				allowed.add(workspace);
				if (kind === Pi.name) allowed.add(PI_WORKSPACE);
			}
		}
		return (workspace: WorkspaceId | null) =>
			allowed.has(workspace ?? PI_WORKSPACE);
	}, [roleRows]);
	const unreadCount = useFeedUnread(person);
	const liveRevision = useFeedRevision();

	const api = apiHeld.plain;
	const { overlap } = useAction(apiHeld);
	const [actors, setActors] = useState<readonly Actor[]>([]);
	const [active, setActive] = useState<readonly Actor[]>([]);
	const [trending, setTrending] = useState<readonly TrendingTag[]>([]);
	const [dirTick, setDirTick] = useState(0);
	const [feedVersion, setFeedVersion] = useState(0);
	const [searchQuery, setSearchQuery] = useState("");

	const reloadDirectory = useCallback(() => {
		setDirTick((n) => n + 1);
	}, []);

	const notifyChanged = useCallback(() => {
		setFeedVersion((n) => n + 1);
		setDirTick((n) => n + 1);
	}, []);

	useEffect(() => {
		let cancelled = false;
		void overlap(async (ctx) => {
			const res = await api.actors({}, ctx);
			if (cancelled) return;
			setActors(res.actors);
			setActive(res.active);
			setTrending(res.trending);
		});
		return () => {
			cancelled = true;
		};
	}, [api, overlap, dirTick, liveRevision]);

	const meActorId = useMemo(() => {
		if (!person) return undefined;
		const match = actors.find(
			(actor) => actor.kind === "person" && actor.person === person,
		);
		return match?.id ?? `person:${person}`;
	}, [actors, person]);

	const openPost = useCallback(
		(postId: string) => go({ kind: "post", postId }),
		[go],
	);
	const openProfile = useCallback(
		(actorId: string) => go({ kind: "profile", actorId }),
		[go],
	);
	const openTag = useCallback(
		(tag: string) => go({ kind: "tag", tag: tag.toLowerCase() }),
		[go],
	);

	const directory = useMemo(
		(): FeedDirectory => ({
			actors,
			active,
			trending,
			reload: reloadDirectory,
		}),
		[actors, active, trending, reloadDirectory],
	);

	const value = useMemo(
		(): FeedContextValue => ({
			apiHeld,
			api,
			canParticipate,
			person,
			personName,
			meActorId,
			unreadCount,
			directory,
			viewer,
			route,
			go,
			replace,
			searchQuery,
			setSearchQuery,
			openPost,
			openProfile,
			openTag,
			openCompose,
			openWorkOn,
			scopedWorkspace,
			embedded,
			feedVersion,
			notifyChanged,
		}),
		[
			apiHeld,
			api,
			canParticipate,
			person,
			personName,
			meActorId,
			unreadCount,
			directory,
			viewer,
			route,
			go,
			replace,
			searchQuery,
			setSearchQuery,
			openPost,
			openProfile,
			openTag,
			openCompose,
			openWorkOn,
			scopedWorkspace,
			embedded,
			feedVersion,
			notifyChanged,
		],
	);

	return <FeedContext.Provider value={value}>{children}</FeedContext.Provider>;
}

export { NO_READ };
