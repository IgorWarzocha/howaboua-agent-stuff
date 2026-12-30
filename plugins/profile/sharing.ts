import {
	admin,
	bool,
	nullable,
	method,
	obj,
	Server,
	str,
	ThingId,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { profilePlugin } from "./plugin.ts";
import { Snapshot } from "./profile.ts";

export const sharingMessages = profilePlugin.messages({
	en: {
		create: "Create shared profile",
		visibility:
			"People with access to Pi itself will see your full profile, including costs, projects and recent sessions.",
		appTitle: "Profile",
		share: "Share profile",
		read: "Read profile",
		title: "Shared profile",
	},
});
export const SharedProfileKind = profilePlugin.thing("shared", {
	version: 1,
	placeAtLeast: admin,
	methods: {
		readProfile: method(
			obj({ project: str({ max: 256 }) }),
			obj({ name: str(), data: Snapshot }),
		),
	},
	ticks: {
		read: {
			label: sharingMessages.message("read"),
			for: "people",
			atLeast: viewer,
			gives: ["readProfile"],
		},
	},
});
export const ShareProfile = profilePlugin.remote("share", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		prepare: method(
			obj({ create: bool() }),
			nullable(obj({ thing: ThingId, workspace: WorkspaceId })),
		),
	},
});

export const ProfileLink = profilePlugin.remote("profile-link", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { thing: nullable(ThingId) },
});
