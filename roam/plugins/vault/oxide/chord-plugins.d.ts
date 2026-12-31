// Ambient declaration for Chord's host-bound `pluginFile` helper (provided by Roam's server/worker loader).
declare module "@earendil-works/chord/plugins" {
	export function pluginFile(path: string): string;
}
