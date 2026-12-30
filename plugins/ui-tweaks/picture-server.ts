import { Buffer } from "node:buffer";
import {
	allow,
	arr,
	constant,
	contribute,
	type defineFacet,
	deny,
	eq,
	forbidden,
	invalid,
	method,
	nul,
	obj,
	PersonId,
	queries,
	query,
	str,
} from "@earendil-works/pi-roam/v1";
import { PersonsRemoved } from "@earendil-works/pi-roam/v1/server";
import { tweaks } from "./contract.ts";
import { messages } from "./messages.ts";
import { Picture, pictureUrl } from "./picture.ts";

const Pictures = tweaks.table("pictures", {
	version: 1,
	columns: { person: PersonId, url: str() },
	key: ["person"],
});
const Store = tweaks.local("picture-store", {
	version: 1,
	params: {},
	members: {
		urls: queries(pictureUrl, { one: obj({ person: PersonId }) }),
		set: method(obj({ person: PersonId, url: pictureUrl }), nul()),
		forget: method(arr(PersonId), nul()),
	},
});

// Inspect the JPEG frame and scan headers before sharing a data URL,
// without allocating a decoded bitmap or trusting the content-type prefix.
function thumbnail(url: string) {
	const prefix = "data:image/jpeg;base64,";
	if (!url.startsWith(prefix)) return false;
	const encoded = url.slice(prefix.length);
	const bytes = Buffer.from(encoded, "base64");
	if (
		bytes.length < 4 ||
		bytes.toString("base64") !== encoded ||
		bytes.readUInt16BE(0) !== 0xffd8 ||
		bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
	)
		return false;
	let components = 0;
	for (let at = 2; at + 4 < bytes.length;) {
		if (bytes[at] !== 0xff) return false;
		const marker = bytes.readUInt8(at + 1);
		at += 2;
		const size = bytes.readUInt16BE(at);
		if (size < 2 || at + size >= bytes.length - 2) return false;
		if (marker === 0xc0 || marker === 0xc2) {
			if (components || size < 8) return false;
			components = bytes.readUInt8(at + 7);
			if (
				(components !== 1 && components !== 3) ||
				size !== 8 + 3 * components ||
				bytes[at + 2] !== 8 ||
				bytes.readUInt16BE(at + 3) !== 192 ||
				bytes.readUInt16BE(at + 5) !== 192
			)
				return false;
		} else if (marker === 0xda) {
			const channels = bytes.readUInt8(at + 2);
			return (
				channels > 0 && channels <= components && size === 6 + 2 * channels
			);
		} else if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd9))
			return false;
		at += size;
	}
	return false;
}

export function servePictures(
	host: Parameters<Parameters<typeof defineFacet>[0]>[0],
) {
	host.serve(Store, (_, self) => {
		const pictures = self.table(Pictures);
		return {
			urls: self.queries(
				pictures,
				{ map: ({ url }) => url, reads: ["url"] },
				{
					one: ({ person }: { person: PersonId }) =>
						query(Pictures).where((row) => eq(row.person, person)),
				},
			),
			set: ({ person, url }, ctx) =>
				self.tx(async (tx) => {
					if (url) tx.put(pictures, { person, url });
					else tx.delete(pictures, { person });
					return null;
				}, ctx),
			forget: (persons, ctx) =>
				self.tx(async (tx) => {
					for (const person of persons) tx.delete(pictures, { person });
					return null;
				}, ctx),
		};
	});
	contribute(host, tweaks.id("picture-cleanup"), (part) => {
		const store = part.get(Store, {});
		part.contribute(PersonsRemoved, async (persons, ctx) => {
			await store.forget([...persons], ctx);
		});
	});
	host.serve(
		Picture,
		({ person }, principal, _admission, self) => {
			const store = self.get(Store, {});
			const row = self.liveQuery(store.urls.one, { person }, { first: 1 });
			return {
				url: self.derive([row], ([{ rows }]) => rows[0] ?? ""),
				set: ({ url }, ctx) => {
					if (principal.kind !== "person" || principal.person !== person)
						throw forbidden("Only your own picture can be changed");
					if (url && !thumbnail(url))
						throw invalid("args", "Expected a 192 × 192 JPEG thumbnail");
					return store.set({ person, url }, ctx);
				},
			};
		},
		{
			admit: (_, principal) =>
				constant(
					principal.kind === "person"
						? allow({})
						: deny(
								"Pictures require a signed-in person",
								messages.message("picture"),
							),
				),
		},
	);
}
