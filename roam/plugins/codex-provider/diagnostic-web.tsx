import {
	InfoIcon,
	ErrorLine,
	plugin,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	sidePart,
	type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { DiagnosticSession } from "./diagnostic-contract.ts";
import { messages } from "./messages.ts";
import { clockTime } from "./dashboard.tsx";
import styles from "./panels.module.css";
export const logPane = sidePart({
	token: plugin("howaboua.openai-responses").sidePart<undefined>("log"),
	title: messages.message("logTitle"),
	icon: InfoIcon,
	component: Log,
});
const fields = ["report"] as const;
function Log({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const hold = useHeld(DiagnosticSession, { session, conversation }, fields);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "loading") return null;
	if (hold.kind !== "ready") return <p>Diagnostics unavailable.</p>;
	const { status, log } = hold.held.data.report;
	return (
		<div className={styles["pane"]}>
			<div className={styles["line"]}>
				<strong>{status ? label(status) : "No requests recorded"}</strong>
				{log && (
					<a
						title={t("downloadDiagnostics")}
						download="codex-diagnostics.jsonl"
						href={
							"data:application/x-ndjson;charset=utf-8," +
							encodeURIComponent(log)
						}
					>
						Download JSONL
					</a>
				)}
			</div>
			{!log ? (
				<p>
					Choose <strong>Status + log</strong> under Codex diagnostics in
					provider settings to record future requests.
				</p>
			) : (
				log
					.trim()
					.split("\n")
					.reverse()
					.map((line) => <Request key={line} line={line} />)
			)}
		</div>
	);
}
function label(status: string) {
	return status.replace(/^HIT/, "Cache hit").replace(/^MISS/, "Cache miss");
}
function Request({ line }: { line: string }) {
	const entry: {
		at: string;
		result: string;
		transport?: string;
		http: number[];
		route: string;
		durationMs: number;
		input: number;
		cached: number;
		written: number;
		output: number;
	} = JSON.parse(line);
	const {
		at,
		result,
		transport,
		http,
		route,
		durationMs,
		input,
		cached,
		written,
		output,
	} = entry;
	const date = new Date(at);
	return (
		<div className={styles["request"]}>
			<time dateTime={at}>
				{date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}{" "}
				{clockTime(date.getTime())}
			</time>
			{result !== "HIT" && <strong>{label(result)}</strong>}
			<span>{(durationMs / 1000).toFixed(1)} s</span>
			{cached > 0 && <span>{cached.toLocaleString()} cached</span>}
			<span>{input.toLocaleString()} in</span>
			<span>{output.toLocaleString()} out</span>
			{written > 0 && <span>{written.toLocaleString()} written</span>}
			{route === "direct" && <span>Direct</span>}
			{transport && <span>{transport}</span>}
			{http.length > 0 && <span>{http.join(" → ")}</span>}
		</div>
	);
}
