// Shared optional registry token for `howaboua.roamville`, so bots work without RoamVille.
import {
	type Context,
	plugin,
	type SessionId,
} from "@earendil-works/pi-roam/v1";

const roamville = plugin("howaboua.roamville");

export type RoamVilleWakeBridgeService = {
	digestForBot(
		session: SessionId,
		sinceMs: number,
		ctx: Context,
	): Promise<string>;
};

export const RoamVilleWakeBridge = roamville.registry<
	RoamVilleWakeBridgeService | undefined,
	RoamVilleWakeBridgeService | undefined
>("wake-bridge", { version: 1 });
