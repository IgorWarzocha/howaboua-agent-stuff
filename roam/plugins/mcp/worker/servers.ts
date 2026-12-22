// The servers an agent holds, under the names it knows them by.
import { createHash } from "node:crypto";
import { type IdOf, withTicks } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	type HeldThing,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { Context } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "../contract.ts";

export type Held = HeldThing<typeof McpServerKind>;
type Use = NonNullable<ReturnType<typeof useOf>>;

export interface HeldServer {
	readonly held: Held;
	readonly use: Use;
	/** The server's part of its tools' names, unique among those held. */
	readonly part: string;
}

export const useOf = (held: Held) => withTicks(held.ref, "use");

const MAX_PART = 30;

function namePart(name: string): string {
	const part = name
		.replace(/[^A-Za-z0-9]+/g, "_")
		.replace(/^_|_$/g, "")
		.slice(0, MAX_PART)
		.replace(/_$/, "");
	return part === "" ? "server" : part;
}

/** Of servers whose names give the same part the nearest keeps it. The others get a hash that stays theirs. */
export function serversOf(things: readonly Held[]): HeldServer[] {
	const using = things.flatMap((held) => {
		const use = held.granted.has("use") ? useOf(held) : undefined;
		return use
			? [{ held, use, plain: namePart(use.alias.value || held.ref.name.value) }]
			: [];
	});
	const nearest = new Map(using.map(({ held, plain }) => [plain, held.thing]));
	const taken = new Set(nearest.keys());
	return using.map(({ held, plain, use }) => {
		if (nearest.get(plain) === held.thing) return { held, use, part: plain };
		const hash = createHash("sha256").update(held.thing).digest("hex");
		let length = 6;
		while (taken.has(`${plain}_${hash.slice(0, length)}`)) length += 2;
		const part = `${plain}_${hash.slice(0, length)}`;
		taken.add(part);
		return { held, use, part };
	});
}

/** Runs `work` on a server by its id, for work that outlives the turn that started it. */
export function withServer<T>(
	thing: IdOf<typeof McpServerKind>,
	context: Context,
	work: (
		use: Awaited<ReturnType<typeof getThingWith<typeof McpServerKind, "use">>>,
	) => Promise<T>,
): Promise<T> {
	return chord(
		async (ctx) => work(await getThingWith(McpServerKind, thing, "use", ctx)),
		context,
	);
}
