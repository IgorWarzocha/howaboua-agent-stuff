// Only account-level summaries cross the provider's admin boundary.
import {
	arr,
	bool,
	int,
	num,
	obj,
	oneOf,
	str,
	type Static,
} from "@earendil-works/pi-roam/v1";
export const ResetMinutes = oneOf("5", "15", "30", "60");
export type ResetMinutes = Static<typeof ResetMinutes>;
export const ResetSettings = obj({
	signIn: str(),
	revision: int(),
	enabled: bool(),
	minutes: ResetMinutes,
});
export type ResetSettings = Static<typeof ResetSettings>;
export const QuotaSummary = obj({
	plan: str(),
	windows: arr(obj({ name: str(), minutes: num(), used: num(), reset: num() })),
	available: int(),
	expires: arr(num()),
});
export type QuotaSummary = Static<typeof QuotaSummary>;
export const quotaEnglish = {
	refreshUsage: "Check Codex usage",
	quotaPlan: "Plan",
	quotaResets: "Reset credits",
	quotaExpires: "Expires",
	quotaUnknown: "Unavailable",
	quotaUsed: "used",
	quotaReset: "Resets",
	quotaMinutes: "min",
	fiveHours: "5h",
	weekly: "weekly",
	quotaLeft: (name: string, left: number, resets?: string) =>
		name +
		": " +
		left +
		"% left" +
		(resets === undefined ? "" : ", resets in " + resets),
	quotaCompact: (name: string, left: number, resets?: string) =>
		name +
		": " +
		left +
		"% left" +
		(resets === undefined ? "" : " ↻ " + resets),
	shortCredits: (count: number) =>
		count === 1 ? "1 credit" : count + " credits",
	resetCredits: (count: number) =>
		count === 1 ? "1 reset credit" : count + " reset credits",
	usageLine: "Usage under the message box",
	usageLineLine: "Show what is left and when it resets. Only for you.",
	autoRedeem: "Auto-redeem resets",
	autoRedeemLine:
		"While the Roam server is running, redeem each expiring reset credit even if quota remains. Enabling this inside the selected window can spend a credit immediately.",
	beforeExpiry: "Before expiry",
	quotaUnavailable:
		"Could not check Codex usage. Check your subscription sign-in and try again.",
} as const;
