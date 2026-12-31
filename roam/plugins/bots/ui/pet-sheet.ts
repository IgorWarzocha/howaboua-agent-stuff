// An animated bot's sheet, once for the whole page however often it is drawn.
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useSyncExternalStore } from "react";
import { Taggable } from "../contract.ts";
import { petName } from "../pet.ts";

const sheets = new Map<string, string>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** Its address in this page, once it is here. */
export function usePetSheet(face: string) {
	const name = petName(face);
	const hold = useHeld(Taggable, {}, ["bots"]);
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const { run } = useAction();
	const sheet = useSyncExternalStore(listen, () =>
		name ? sheets.get(name) : undefined,
	);
	useEffect(() => {
		if (!name || !plain || sheets.has(name) || loading.has(name)) return;
		loading.add(name);
		void run(async (ctx) => {
			try {
				const bytes = await plain.pet({ name }, ctx);
				sheets.set(
					name,
					URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])),
				);
				for (const listener of listeners) listener();
			} finally {
				loading.delete(name);
			}
		});
	}, [name, plain, run]);
	return sheet;
}
