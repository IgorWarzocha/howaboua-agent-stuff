import {
	allow,
	constant,
	deny,
	type defineFacet,
	forbidden,
	PI_WORKSPACE,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	Gives,
	callerKey,
	thingIdFor,
	makeThing,
	People,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { profilePlugin } from "./plugin.ts";
import type { Index } from "./server.ts";
import {
	ProfileLink,
	SharedProfileKind,
	ShareProfile,
	sharingMessages,
} from "./sharing.ts";

export function serveSharing(
	host: Parameters<Parameters<typeof defineFacet>[0]>[0],
	indexContract: typeof Index,
) {
	// A person invited to a Thing alone cannot list Pi's workspace. Check the
	// caller's live grants at Pi, never grants inherited through a session.
	host.serve(
		ProfileLink,
		(_, principal, _admission, self) => {
			const { answers } = self.get(Gives, {
				workspace: PI_WORKSPACE,
				callerKey: callerKey(principal),
			});
			return {
				thing: self.derive([answers], ([rows]) => {
					for (const [id, answer] of Object.entries(rows)) {
						if (
							answer.kind === SharedProfileKind.name &&
							answer.ticks.includes("read")
						)
							return id as ThingId;
					}
					return null;
				}),
			};
		},
		{
			admit: (_, principal) =>
				constant(
					principal.kind === "person"
						? allow({})
						: deny(
								"Profile requires a person",
								sharingMessages.message("title"),
							),
				),
		},
	);
	host.serve(
		ShareProfile,
		(_params, principal, _admission, self) => {
			if (principal.kind !== "person")
				throw forbidden("Profile requires a Pi owner");
			const index = self.get(indexContract, {});
			const things = self.get(Things, {});
			return {
				prepare: async ({ create }, ctx) => {
					const workspace = await things.pi({}, ctx);
					const key = await index.publish(
						{ person: principal.person, create },
						ctx,
					);
					if (!key) return null;
					const thing = thingIdFor(workspace, SharedProfileKind, key);
					if (!create && !(await things.kindOf({ thing }, ctx))) return null;
					if (create)
						await makeThing(
							things,
							SharedProfileKind,
							{
								workspace,
								key,
								name: "Shared profile",
								input: {},
								by: { kind: "plugin", plugin: profilePlugin.name },
							},
							ctx,
						);
					const answer = await things.answerOf(
						{ workspace, thing, callerKey: callerKey(principal) },
						ctx,
					);
					if (!answer?.ticks.includes("read"))
						throw forbidden("Move the shared profile back to Pi");
					await index.publisher({ thing }, ctx);
					return { thing, workspace };
				},
			};
		},
		{ admit: admitOwner },
	);
	thingServer(host, SharedProfileKind, {
		accepts: {
			1: {
				methods: {
					readProfile: { result: ({ name, data }) => ({ name, data }) },
				},
			},
		},
		implement: ({ thing, workspace, self }) => {
			const things = self.get(Things, {});
			const people = self.get(People, {});
			const index = self.get(indexContract, {});
			return {
				readProfile: async ({ project }, ctx) => {
					// A Thing opened through a project inherits that project's Viewer grants.
					// Only the native grants at the home of the shared profile may read it.
					if (workspace !== (await things.pi({}, ctx)))
						throw forbidden("Open the shared profile in Pi");
					const person = await index.publisher({ thing }, ctx);
					const owner = await people.named({ person }, ctx);
					if (!owner) throw forbidden("Profile not available");
					const data = await index.read(
						{ person, project, refresh: false },
						ctx,
					);
					await index.publisher({ thing }, ctx);
					if (!data.schedule.enabled) throw forbidden("Profile not available");
					return { name: owner.name, person, data };
				},
			};
		},
	});
}
