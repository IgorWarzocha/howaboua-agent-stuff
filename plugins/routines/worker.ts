import {
	allow,
	constant,
	type Context,
	contribute,
	defineFacet,
	deny,
	until,
} from "@earendil-works/pi-roam/v1";
import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	SessionHarness,
	SessionSettings,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RoutinesKind, Runner, SWITCHES } from "./contract.ts";
import { routinesPlugin } from "./plugin.ts";
import { runInSession } from "./run/in-session.ts";
import { post } from "./run/post.ts";
import { persistentWaits } from "./shared/roam-waits/worker.ts";
import { steerWake } from "./run/wake.ts";
import { runRoutine } from "./run/routine.ts";
import { RunScript } from "./run/run-script.ts";
import { DESCRIPTION, INSTRUCTIONS, STANDING } from "./tool-copy.ts";
import { routineTools, SAVE_TOOL } from "./tools.ts";

export default defineFacet((host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: routinesPlugin.id("runs"),
			tasks: [RunScript],
			sections: [
				section("routines", ({ agent }) =>
					agent.callable.some(({ name }) => name === SAVE_TOOL)
						? STANDING
						: undefined,
				),
			],
		}),
	]);

	let session: (context: Context) => Promise<{
		open: Parameters<typeof runInSession>[0];
		main: Parameters<typeof runInSession>[1];
	}> = async () => {
		throw new Error("The session is not open yet");
	};
	contribute(host, routinesPlugin.id("session"), (part) => {
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		session = async (context) => {
			const open = await until(harness, (value) => !!value, context);
			const known = await until(settings, (value) => !!value?.known, context);
			if (!open || !known?.known) throw new Error("The session is not open");
			return { open, main: known.main };
		};
	});

	const waits = persistentWaits(host, routinesPlugin);
	host.serve(
		Runner,
		() => ({
			async run(job, ctx) {
				const { open, main } = await session(ctx);
				return runRoutine(open, main, job, ctx, waits);
			},
			async steerAlert({ name, text, request }, ctx) {
				const { open, main } = await session(ctx);
				return steerWake(open, main, name, text, request, waits, ctx);
			},
			async feedFailed({ name, request }, ctx) {
				const { open, main } = await session(ctx);
				await post(
					open,
					main,
					{ name, request, text: "Couldn’t publish to Feed." },
					ctx,
				);
				return null;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "server" ? allow({}) : deny("The server only"),
				),
		},
	);

	const tools = routineTools(async (job, context) => {
		const { open, main } = await session(context);
		return runInSession(open, main, job, context);
	});
	switchedTools(self, RoutinesKind, tools);
	switchesTools(self, RoutinesKind, {
		description: DESCRIPTION,
		instructions: INSTRUCTIONS,
		names: SWITCHES,
		seed: "Routines",
		scope: "main",
	});
});
