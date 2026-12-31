import {
	plugin,
	type Context,
	type WorkspaceId,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { useLinks, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentType, ReactNode } from "react";

import type { AdoptPage, ResidentPages } from "./page-contract.ts";
export type BotProfileData = {
	pages: ResidentPages & { decisions: DocumentId };
	adopt: (input: AdoptPage, context: Context) => Promise<unknown>;
};
export type ProfileProps = {
	session: SessionId;
	readOnly: boolean;
	naps: boolean;
	children: (bot?: BotProfileData) => ReactNode;
};
type ProfileLink = ComponentType<{
	workspace: WorkspaceId;
	children: ReactNode;
}>;
/** Disca supplies the route. Bots supplies only the controls the viewer may use. */
export const ResidentProfile = plugin("howaboua.bots").registry<
	ProfileLink,
	{ Link: ProfileLink; Profile: ComponentType<ProfileProps> } | undefined
>("profile", { version: 1 });

/** Session Settings has a pane host. Standalone Settings needs the session's native Thing address. */
export function useResidentPage(workspace: WorkspaceId, session = true) {
	const side = useSessionSide();
	const narrow = useNarrowViewport();
	const links = useLinks();
	return (thing: DocumentId) => {
		if (side)
			return {
				onChoose: () => {
					// Close the phone's Settings detail sheet before replacing its tab.
					if (narrow)
						links.open({ kind: "workspace", workspace }, { kind: "settings" });
					side.open(thing);
				},
			};
		return {
			href: session
				? links.href(
						{ kind: "workspace", workspace },
						{ kind: "app", app: CodingApp, piece: ["~thing", thing] },
					)
				: links.href({ kind: "thing", workspace, thing }),
		};
	};
}
