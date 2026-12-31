import { grokPlugin } from "./plugin.ts";

export const messages = grokPlugin.messages({
	en: {
		kindTitle: "Grok Tools",
		oauthLabel: "Sign in with SuperGrok or X Premium",
		personRequired: "A person must sign in to Grok Tools.",
		signInAgain: "Sign in required",
		finishSignIn: "Finish signing in first.",
		signInAgainAction: "Sign in again",
		signedIn: "Signed in · subscription",
		status: "Status",
		image: "Grok image",
		read: "Read image",
		download: "Download original",
		fit: "Fit",
		zoomIn: "Zoom in",
		zoomOut: "Zoom out",
		sources: "Sources",
		open: "Open image",
		failed: "Could not display this image.",
		shareWarning:
			"People and agents in this place use the connected Grok subscription and share its quota and hosted search/image usage.",
	},
});
