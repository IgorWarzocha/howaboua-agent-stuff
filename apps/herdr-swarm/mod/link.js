import { panes, run } from "herdr";

export function handleLink({ source }) {
	if (!source.pane || !source.tab) return "pass";
	const existing = panes().find(
		(p) => p.tab === source.tab && p.mod === "swarm",
	);
	// The tab's dashboard follows the focused coordinator. Leave typing in Pi.
	if (existing) run("pane.focus", { pane: source.pane });
	else
		run("pane.split", {
			pane: source.pane,
			direction: "right",
			mod: "swarm",
			props: { lead: source.terminal.split("/").at(-1) },
		});
	return "handled";
}
