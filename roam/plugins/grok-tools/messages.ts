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
	},
});
