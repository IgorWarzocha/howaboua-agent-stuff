// Web contract of howaboua.browser: Browser side pane token and route shape.

import { plugin, type RouteShape } from "@earendil-works/pi-roam/v1/web";

const browserWeb = plugin("howaboua.browser");

export type BrowserSpot = { readonly tab?: string };

export const browserRoute: RouteShape<BrowserSpot> = {
	parse: (segments) => {
		const [tab] = segments;
		return { value: tab ? { tab } : {}, inner: [] };
	},
	format: (spot) => (spot.tab ? [encodeURIComponent(spot.tab)] : []),
};

export const BrowserPane = browserWeb.sidePart<BrowserSpot>("pane");
