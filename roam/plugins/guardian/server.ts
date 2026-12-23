import { defineFacet, obj } from "@earendil-works/pi-roam/v1";
import {
	serveRequestTypes,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	ApprovalRequest,
	checkPattern,
	GuardianKind,
	Reviewer,
	type Rule,
	Rules,
} from "./contract.ts";
import { guardianPlugin } from "./plugin.ts";

const none: { rules: Rule[]; reviewer: Reviewer } = {
	rules: [],
	reviewer: null,
};
const settings = guardianPlugin.thingValue(GuardianKind, "config", {
	version: 1,
	schema: obj({ rules: Rules, reviewer: Reviewer }),
	empty: none,
});

export default defineFacet((host, self) => {
	serveRequestTypes(self, [ApprovalRequest]);
	thingServer(host, GuardianKind, {
		values: [settings],
		making: async ({ thing }, ctx) => {
			await settings.start(thing, none, ctx);
		},
		implement: ({ self: object, thing }) => {
			const config = settings.at(object, thing);
			return {
				rules: () => object.derive([config.value], ([value]) => value.rules),
				reviewer: () =>
					object.derive([config.value], ([value]) => value.reviewer),
				setRules: async ({ rules }, ctx) => {
					for (const { pattern } of rules) checkPattern(pattern);
					await config.update((value) => ({ ...value, rules }), ctx);
					return null;
				},
				setReviewer: async ({ reviewer }, ctx) => {
					await config.update((value) => ({ ...value, reviewer }), ctx);
					return null;
				},
			};
		},
	});
});
