import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { ThingPages } from "@earendil-works/pi-roam/v1/web/kit";
import { useMemo } from "react";

// Page registrations describe renderability, not authority. The server still
// checks the signed-in person's grants for every item, even for a private place.
export function useContentKinds() {
	const pages = useRegistry(ThingPages);
	return useMemo(
		() =>
			Array.from(pages ?? [])
				.filter(
					([, entry]) =>
						!entry.value.configuration &&
						entry.value.views.some((view) => view.nests),
				)
				.map(([kind]) => kind)
				.sort()
				.join(","),
		[pages],
	);
}
