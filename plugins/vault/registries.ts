// Optional server-side bridge so sibling plugins (e.g. Disca, Bots) can read/write the Vault later without hard coupling.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type {
	GraphData,
	NoteDetail,
	NoteSummary,
	SaveNoteInput,
} from "./contract.ts";
import { type RoamContext, vaultPlugin } from "./plugin.ts";

export interface VaultBridgeService {
	listNotes(
		opts: { space?: WorkspaceId | ""; includeConnected?: boolean },
		ctx: RoamContext,
	): Promise<NoteSummary[]>;
	getNote(
		ref: { id?: string; space?: WorkspaceId | ""; path?: string },
		ctx: RoamContext,
	): Promise<NoteDetail | null>;
	saveNote(
		input: SaveNoteInput & { author?: string },
		ctx: RoamContext,
	): Promise<NoteDetail>;
	graph(
		opts: { space?: WorkspaceId | ""; includeConnected?: boolean },
		ctx: RoamContext,
	): Promise<GraphData>;
}

export const VaultBridge = vaultPlugin.registry<
	VaultBridgeService | undefined,
	VaultBridgeService | undefined
>("bridge", { version: 1 });
