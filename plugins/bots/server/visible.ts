// The bots the person on a page may write to.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { PersonId } from "@earendil-works/pi-roam/v1";
import type { FacedBot } from "../contract.ts";
import { personMay } from "./access.ts";

export function visibleTo(
	person: PersonId,
	bots: readonly FacedBot[],
	runtime: ServerRuntime,
	context: Context,
): Promise<FacedBot[]> {
	return runtime.host.root(async (root) => {
		const may = await Promise.all(
			bots.map(({ session }) => personMay(person, session, root)),
		);
		return bots.flatMap(({ session, name, about, face }, index) =>
			may[index] ? [{ session, name, about, face }] : [],
		);
	}, context);
}
