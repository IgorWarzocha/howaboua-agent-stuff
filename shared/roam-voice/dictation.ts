import { plugin, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ReactNode } from "react";

export type DraftDictationProps = {
	workspace: WorkspaceId;
	onActive: (active: boolean) => void;
	insert: (text: string) => void;
};
type Control = {
	render: (props: DraftDictationProps) => ReactNode;
};
export const DraftDictation = plugin("howaboua.live-voice").registry<
	Control,
	Control | undefined
>("draft-dictation", { version: 2 });
