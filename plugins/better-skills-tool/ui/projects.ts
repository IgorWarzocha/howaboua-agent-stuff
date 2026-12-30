import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";

export type ProjectRow = { workspace: WorkspaceId; name: string };

export function useProjects(): readonly ProjectRow[] {
	const pi = useWorkspace(PI_WORKSPACE, ["children"]);
	return pi.kind === "ready"
		? pi.held.data.children.rows.filter(({ kind }) => kind === Project.name)
		: [];
}

export type Folder = { machine: MachineId; folder: string };

/** The project's own folder. One it only inherits belongs to no project. */
export function useProjectFolder(project: WorkspaceId): Folder | undefined {
	const nearest = useNearestDefaults(project);
	if (nearest.kind !== "ready" || nearest.home !== project) return undefined;
	const at = nearest.defaults?.location;
	return at?.kind === "folder" ? at.location : undefined;
}
