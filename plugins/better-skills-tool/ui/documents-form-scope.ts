import {
	mayMake,
	Pi,
	PI_WORKSPACE,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { useWorkspace, useMessages } from "@earendil-works/pi-roam/v1/web";
import { formMessages } from "./documents-form-messages.ts";

const READ = ["info", "makes"] as const;

export function useDocumentScopes(workspace: WorkspaceId) {
	const { t } = useMessages(formMessages);
	const here = useWorkspace(workspace, READ);
	const local = here.kind === "ready" ? here.held.data : undefined;
	const parent = useWorkspace(local?.info.parent ?? undefined, READ);
	const root = useWorkspace(PI_WORKSPACE, READ);
	const options: { label: string; value: WorkspaceId }[] = [];
	if (!local) return options;
	function offer(place: typeof local, label: string) {
		if (place && mayMake(place.makes, DocumentKind))
			options.push({ value: place.info.workspace, label });
	}
	const kind = local.info.kind;
	offer(
		local,
		t(kind === Pi.name ? "global" : kind === Project.name ? "project" : "here"),
	);
	if (parent.kind === "ready" && parent.held.data.info.kind === Project.name)
		offer(parent.held.data, t("project"));
	if (root.kind === "ready" && kind !== Pi.name)
		offer(root.held.data, t("global"));
	return options;
}
