import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export const routinesPlugin = plugin("howaboua.routines");
export type RoamFacetHost = Parameters<typeof contribute>[0];
type Value = ReturnType<typeof routinesPlugin.thingValue>;
export type RoamContext = Parameters<Value["start"]>[2];

export type Posted = { name: string; at: number; text: string };

/**
 * What a routine says in the conversation, without a turn. `unread` is what the agent is told of it and of the
 * ones just before, in short.
 */
export const RoutinePost = routinesPlugin.entry<{
	name: string;
	text: string;
	unread: { posts: Posted[]; earlier: number };
}>("post");
