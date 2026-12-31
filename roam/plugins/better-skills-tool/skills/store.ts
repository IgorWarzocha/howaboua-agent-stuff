// Skill files and versions by skill. Admission is the kind's.
import {
	EpochMs,
	epochNow,
	eq,
	int,
	invalid,
	method,
	nul,
	obj,
	opt,
	queries,
	query,
	str,
} from "@earendil-works/pi-roam/v1";
import { type RoamFacetHost, skillsPlugin } from "../plugin.ts";
import {
	Author,
	FILES_MAX,
	FilePath,
	SkillContent,
	SkillFiles,
	SkillId,
	SkillVersion,
} from "./kind.ts";

const KEEP_VERSIONS = 100;

const Files = skillsPlugin.table("skill-files", {
	version: 1,
	columns: { skill: SkillId, path: str(), content: str() },
	key: ["skill", "path"],
});
/** The whole skill as JSON text, never changed once written. */
const Versions = skillsPlugin.table("skill-versions", {
	version: 1,
	columns: {
		skill: SkillId,
		version: int(),
		at: EpochMs,
		by: str(),
		content: str(),
	},
	key: ["skill", "version"],
});

const Of = obj({ skill: SkillId });

export const SkillStore = skillsPlugin.local("skill-store", {
	version: 1,
	params: {},
	members: {
		files: queries(obj({ path: str() }), { of: Of }),
		versions: queries(SkillVersion, { of: Of }),
		readFiles: method(Of, SkillFiles),
		writeFile: method(
			obj({ skill: SkillId, path: FilePath, content: str(), base: opt(str()) }),
			nul(),
		),
		removeFile: method(obj({ skill: SkillId, path: str() }), nul()),
		replaceFiles: method(obj({ skill: SkillId, files: SkillFiles }), nul()),
		/** Nothing new since the last version: nothing is written. */
		keep: method(
			obj({ skill: SkillId, by: Author, content: SkillContent }),
			nul(),
		),
		readVersion: method(obj({ skill: SkillId, version: int() }), SkillContent),
		clear: method(Of, nul()),
	},
});

const newest = (skill: SkillId) =>
	query(Versions)
		.where((row) => eq(row.skill, skill))
		.orderBy((row) => row.version, "desc");
const filesOf = (skill: SkillId) =>
	query(Files)
		.where((row) => eq(row.skill, skill))
		.orderBy((row) => row.path);

export function serveSkillStore(host: RoamFacetHost) {
	host.serve(SkillStore, (_params, self) => {
		const files = self.table(Files);
		const versions = self.table(Versions);
		return {
			files: self.queries(
				files,
				{ map: ({ path }) => ({ path }), reads: ["path"] },
				{ of: ({ skill }: { skill: SkillId }) => filesOf(skill) },
			),
			versions: self.queries(
				versions,
				{
					map: ({ version, at, by }) => ({
						version,
						at,
						by: JSON.parse(by) as Author,
					}),
					reads: ["version", "at", "by"],
				},
				{ of: ({ skill }: { skill: SkillId }) => newest(skill) },
			),
			readFiles: ({ skill }, ctx) =>
				self.tx(
					async (tx) =>
						(await tx.page(files, filesOf(skill), FILES_MAX)).items.map(
							({ path, content }) => ({ path, content }),
						),
					ctx,
				),
			writeFile: ({ skill, path, content, base }, ctx) =>
				self.tx(async (tx) => {
					const now = await tx.get(files, { skill, path });
					if (base !== undefined && now?.content !== base)
						throw invalid(
							"args",
							path + " changed since it was opened. Read it again",
						);
					if (!now) {
						const { items } = await tx.page(files, filesOf(skill), FILES_MAX);
						if (items.length >= FILES_MAX)
							throw invalid(
								"args",
								"A skill holds at most " + FILES_MAX + " files",
							);
					}
					tx.put(files, { skill, path, content });
					return null;
				}, ctx),
			removeFile: ({ skill, path }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(files, { skill, path });
					return null;
				}, ctx),
			replaceFiles: ({ skill, files: next }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(files, (row) => eq(row.skill, skill));
					for (const file of next) tx.put(files, { skill, ...file });
					return null;
				}, ctx),
			keep: ({ skill, by, content }, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(versions, newest(skill), 1);
					const text = JSON.stringify(content);
					const last = items[0];
					if (last?.content === text) return null;
					const version = (last?.version ?? 0) + 1;
					tx.put(versions, {
						skill,
						version,
						at: epochNow(),
						by: JSON.stringify(by),
						content: text,
					});
					if (version > KEEP_VERSIONS)
						tx.delete(versions, { skill, version: version - KEEP_VERSIONS });
					return null;
				}, ctx),
			readVersion: ({ skill, version }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(versions, { skill, version });
					if (!row)
						throw invalid("args", "This skill has no version " + version);
					return JSON.parse(row.content) as SkillContent;
				}, ctx),
			clear: ({ skill }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(files, (row) => eq(row.skill, skill));
					tx.deleteWhere(versions, (row) => eq(row.skill, skill));
					return null;
				}, ctx),
		};
	});
}
