// Serves the skills in a folder to people who may use its machine.
import {
	type Admission,
	allow,
	constant,
	deny,
	invalid,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files";
import { discoverVisibleSkills } from "../catalog/discovery.ts";
import { EnvironmentSkills } from "../catalog/environment.ts";
import type { RoamContext, RoamFacetHost } from "../plugin.ts";
import { DiskSkills, type Listed } from "./contract.ts";
import { readSkillFolder, writeToRepository } from "./folder.ts";

const LOOKING: Listed = { state: "looking", error: "", skills: [], broken: [] };
const NOT_YOURS: Admission<never> = deny("You can't use this machine here");

export function serveDiskSkills(host: RoamFacetHost) {
	host.serve(
		DiskSkills,
		({ workspace, machine, folder }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const listed = self.writable<Listed>(LOOKING);
			const reach = async (ctx: RoamContext) => {
				const at = await reachMachine(
					things,
					keep.value,
					workspace,
					machine,
					ctx,
				);
				if (!at) throw invalid("args", "This machine can't be reached");
				return at;
			};
			const look = async (ctx: RoamContext) => {
				try {
					const { env, home } = await reach(ctx);
					const files = new EnvironmentSkills(env, ctx);
					const skills = await discoverVisibleSkills(
						files,
						{ includeProjectSkills: !!folder, includeUserSkills: !folder },
						home,
						folder || home,
					);
					listed.set({
						state: "ready",
						error: "",
						skills: skills.map(({ name, description, category, path }) => ({
							name,
							description,
							category: folder ? "" : (category ?? ""),
							path,
						})),
						broken: files.broken,
					});
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					listed.set({
						...LOOKING,
						state: "failed",
						error: error instanceof Error ? error.message : String(error),
					});
				}
			};
			self.onLive((ctx) => look(ctx));
			return {
				listed: self.derive([listed], ([now]) => now),
				look: async (_, ctx) => {
					await look(ctx);
					return null;
				},
				read: async ({ path }, ctx) => {
					if (!listed.value.skills.some((skill) => skill.path === path))
						throw invalid("args", "This skill isn't there any more");
					const { env } = await reach(ctx);
					return readSkillFolder(new EnvironmentSkills(env, ctx), path);
				},
				write: async ({ title, content, replace }, ctx) => {
					if (!folder) throw invalid("args", "Choose a project's folder");
					const { env } = await reach(ctx);
					const answer = await writeToRepository(
						env,
						folder,
						title,
						content,
						replace,
						ctx,
					);
					if (answer.written) await look(ctx);
					return answer;
				},
			};
		},
		{
			admit: (params, principal, self) => {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") return constant(NOT_YOURS);
				return self.derive([placeAccess(params, caller, self)], ([access]) =>
					access.kind === "use" ? allow({}) : NOT_YOURS,
				);
			},
		},
	);
}
