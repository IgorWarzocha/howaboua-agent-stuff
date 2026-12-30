import {
	method,
	nul,
	obj,
	PersonId,
	Server,
	str,
} from "@earendil-works/pi-roam/v1";
import { tweaks } from "./contract.ts";

export const pictureUrl = str({ max: 128 * 1024 });
export const Picture = tweaks.remote("picture", {
	version: 1,
	params: { person: PersonId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { url: pictureUrl },
	methods: { set: method(obj({ url: pictureUrl }), nul()) },
});
