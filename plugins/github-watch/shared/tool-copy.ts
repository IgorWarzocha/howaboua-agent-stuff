const ownership =
	"Watch only while you own follow-up. Each update can wake this conversation.";
const cancellation = "When done or handing off, cancel just this watch: ";

export function watchGuidance(url: string) {
	return (
		"\n" +
		ownership +
		" " +
		cancellation +
		'{action:"cancel",thread:' +
		JSON.stringify(url) +
		"}"
	);
}

export const WATCH_DESCRIPTION =
	"Alerts for PR commits and feedback, issue replies or Actions completion. No gh polling. " +
	ownership +
	" Cancel by URL when done or handing off. {} for usage";
export const WATCH_PR_GUIDANCE =
	"Separate calls for PR URL and each relevant Actions run URL. Read details with gh";
export const WATCH_USAGE = [
	watchGuidance("<target URL>").trim(),
	"watch: thread required. status: list watches. cancel: missing or blank thread cancels all",
	"thread: issue, PR or Actions run URL, owner/repo#123 or local issue or PR number",
	"Updates: PR head changes, others' feedback, unresolved review threads, run completion",
	"First scheduled PR check after 7 minutes. Read bodies and logs with gh, no polling or gh run watch",
	"Paused → watch again to resume. Stops on PR close or run completion",
].join("\n");
