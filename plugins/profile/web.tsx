import { ButtonLink } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	appView,
	ErrorLine,
	type Held,
	homePath,
	NotAvailable,
	PersonIcon,
	PiSettings,
	useAction,
	useHeld,
	useMe,
	useMessages,
	thingPage,
	workspaceView,
} from "@earendil-works/pi-roam/v1/web";
import {
	CodingRailActions,
	CodingRailSections,
} from "@earendil-works/pi-roam/v1/web/coding";
import {
	homePart,
	type HomeTileProps,
	type PixelGlyph,
} from "@earendil-works/pi-roam/v1/web/home";
import { useEffect, useLayoutEffect, useState } from "react";
import { Profile, type Snapshot } from "./profile.ts";
import { profilePlugin } from "./plugin.ts";
import { ShareButton, SharedScreen } from "./sharing-web.tsx";
import { SharedProfileKind, sharingMessages as messages } from "./sharing.ts";
import { Dashboard } from "./presentation.tsx";
import { ScheduleSetting } from "./schedule-setting.tsx";
import styles from "./profile.module.css";

const app = profilePlugin.app("app");
const projectView = profilePlugin.view("project");
const glyph: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 4, "cyan"],
		[0, 3, "cyan"],
		[2, 4, "blue"],
		[2, 3, "blue"],
		[2, 2, "blue"],
		[4, 4, "coral"],
		[4, 3, "coral"],
		[4, 2, "coral"],
		[4, 1, "coral"],
		[4, 0, "coral"],
	],
};

function Tile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("appTitle");
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useLayoutEffect(() => {
		onTile(owner ? { title, glyph, path: homePath([], app) } : null);
	}, [onTile, title, owner]);
	return null;
}

function ProfileRailButton() {
	const me = useMe();
	const { t } = useMessages(messages);
	if (me?.kind !== "person" || !me.owner) return null;
	const title = t("appTitle");
	return (
		<ButtonLink
			hierarchy="tertiary"
			iconStart={<PersonIcon />}
			href={homePath([], app)}
			aria-label={title}
			title={title}
		>
			{title}
		</ButtonLink>
	);
}

type Connection = Held<typeof Profile, readonly []>;

function Report({
	held,
	project,
	onPick,
}: {
	held: Connection;
	project: string;
	onPick: (id: string) => void;
}) {
	const { overlap, error, pending } = useAction(held);
	const [snapshot, setSnapshot] = useState<Snapshot>();
	const read = held.plain.read;
	useEffect(() => {
		let active = true;
		async function load() {
			for (const refresh of [false, true]) {
				const result = await overlap((ctx) => read({ project, refresh }, ctx));
				if (!active || result.kind !== "done") return;
				setSnapshot(result.value);
				if (!result.value.schedule.enabled) return;
			}
		}
		void load();
		return () => {
			active = false;
		};
	}, [read, project, overlap]);
	return (
		<>
			{error && <ErrorLine text={error} />}
			{snapshot && (
				<Dashboard
					share={!project && <ShareButton />}
					data={snapshot}
					updating={pending}
					project={project}
					onPick={onPick}
				/>
			)}
		</>
	);
}

function Screen({ initial = "" }: { initial?: string }) {
	const [project, setProject] = useState(initial);
	const me = useMe();
	const hold = useHeld(
		Profile,
		me?.kind === "person" && me.owner ? {} : undefined,
		[],
	);
	if (!me) return null;
	if (me.kind !== "person" || !me.owner) return <NotAvailable />;
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return <NotAvailable />;
	return (
		<div className={styles["screen"]}>
			<div className={styles["content"]}>
				<Report
					key={project}
					held={hold.held}
					project={project}
					onPick={setProject}
				/>
			</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	const title = messages.message("appTitle");
	thingPage(self, SharedProfileKind, {
		title: messages.message("title"),
		icon: PersonIcon,
		views: [
			{
				id: profilePlugin.view("shared"),
				title,
				area: "main",
				read: [] as const,
				component: SharedScreen,
			},
		],
	});
	appView(self, {
		id: app,
		title,
		icon: PersonIcon,
		component: () => <Screen />,
	});
	homePart(self, {
		slot: "tile",
		part: profilePlugin.id("tile"),
		component: Tile,
	});
	workspaceView(self, {
		id: projectView,
		title,
		kinds: [Project],
		component: ({ workspace }) => (
			<Screen key={workspace} initial={workspace} />
		),
	});
	self.contribute(CodingRailSections, [
		{
			slot: "header",
			part: profilePlugin.id("rail-button"),
			order: 6,
			component: ProfileRailButton,
		},
	]);
	self.contribute(CodingRailActions, [
		{
			id: profilePlugin.id("open"),
			title,
			order: 72,
			appliesTo: (row) =>
				row.kind === "workspace" && row.workspaceKind === Project.name,
			run: async (row, _ctx, links) =>
				links.open(
					{ kind: "workspace", workspace: row.workspace },
					{ kind: "view", view: projectView },
				),
		},
	]);
	self.contribute(PiSettings, [
		{
			slot: "this-pi",
			part: profilePlugin.id("schedule"),
			order: 45,
			component: ScheduleSetting,
		},
	]);
});
