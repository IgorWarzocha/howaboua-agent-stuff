import type { PersonId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";

export type PictureProps = {
	person: PersonId;
	fallback: ReactNode;
};

export const PersonPicture =
	plugin("howaboua.ui-tweaks").component<PictureProps>("person-picture");
