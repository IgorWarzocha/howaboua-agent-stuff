import {
	checkValue,
	type Schema,
	type Static,
} from "@earendil-works/pi-roam/v1";
export {
	arr,
	bool,
	obj,
	opt,
	str,
	type Static,
} from "@earendil-works/pi-roam/v1";
// Roam's compile is for Chord conditions. checkValue caches the pi-schema validator.
export function compile<S extends Schema>(schema: S) {
	return {
		check(value: unknown): value is Static<S> {
			return checkValue(schema, value) === undefined;
		},
	};
}
