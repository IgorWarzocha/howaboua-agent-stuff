// Skills in files, as the Skills page shows and copies them. The files stay their owner's.
import {
	arr,
	bool,
	method,
	nul,
	obj,
	oneOf,
	Server,
	str,
	WorkspaceId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { skillsPlugin } from "../plugin.ts";
import { SkillContent } from "../skills/kind.ts";

const DiskSkill = obj({
	name: str(),
	description: str(),
	category: str(),
	path: str(),
});
export type DiskSkill = Static<typeof DiskSkill>;

const Listed = obj({
	state: oneOf("looking", "ready", "failed"),
	error: str(),
	skills: arr(DiskSkill),
	/** Skills no agent gets, and why. */
	broken: arr(obj({ path: str(), problem: str() })),
});
export type Listed = Static<typeof Listed>;

/** The skills of one folder on a machine, or of the machine's home folder when `folder` is empty. */
export const DiskSkills = skillsPlugin.remote("disk", {
	version: 1,
	params: {
		workspace: WorkspaceId,
		machine: MachineId,
		folder: str({ max: 4096 }),
	},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { listed: Listed },
	methods: {
		look: method(obj({}), nul()),
		/** A listed skill whole. `left`: files that are no text, or too many. */
		read: method(
			obj({ path: str() }),
			obj({ content: SkillContent, left: arr(str()) }),
		),
		/** Writes a skill to this folder's repository. One already there needs `replace`. */
		write: method(
			obj({
				title: str({ min: 1, max: 200 }),
				content: SkillContent,
				replace: bool(),
			}),
			obj({ path: str(), written: bool() }),
		),
	},
});
