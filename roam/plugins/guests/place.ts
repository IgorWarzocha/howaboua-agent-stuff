import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";

// A session is a workspace with the same id.
export const placeOf = (session: SessionId) =>
	session as unknown as WorkspaceId;
