import { View, div } from "gpui-kit";
import {
	focused,
	panes,
	props,
	readTextFile,
	run,
	terminals,
	theme,
} from "herdr";
import { renderSwarm } from "./views.js";

const localId = (address) => address.split("/").at(-1);
const host = (address) =>
	address.includes("/") ? address.split("/")[0] : null;
const live = (t) =>
	t.state === "live" &&
	(t.report?.app === "pi" || t.program?.key === "pi") &&
	t.labels?.["pi.session_file"];

export default class Swarm extends View {
	init() {
		this.tab = "overview";
		this.tabId = focused()?.tab;
		this.lead = props()?.lead;
	}
	select(tab, cx) {
		this.tab = tab;
		cx.notify();
	}
	// The app's machine names are not the coordinator's Core ids. Only
	// navigate to a live terminal that still owns this exact Pi session.
	address(member) {
		const matches = terminals().filter(
			(t) =>
				live(t) &&
				localId(t.address) === member.terminal &&
				t.labels["pi.session_file"] === member.sessionFile &&
				(member.machine || host(t.address) === this.machine),
		);
		return matches.length === 1 ? matches[0].address : null;
	}
	canOpen(member) {
		return !!this.address(member);
	}
	open(member) {
		const terminal = this.address(member);
		if (!terminal) return;
		if (panes().some((p) => p.terminal === terminal))
			run("pane.focus", { terminal });
		else run("terminal.peek", { terminal });
	}
	refresh(cx) {
		const paneIds = new Set(
			panes()
				.filter((p) => p.tab === this.tabId)
				.map((p) => p.terminal),
		);
		const leads = terminals().filter(
			(t) =>
				paneIds.has(t.address) && live(t) && t.labels["pi.shepherdr.swarm"],
		);
		const current = focused()?.terminal;
		const leader =
			leads.find((t) => t.address === current) ??
			leads.find((t) => localId(t.address) === this.lead) ??
			(leads.length === 1 ? leads[0] : null);
		if (!leader) {
			this.revision = null;
			this.data = null;
			this.error = leads.length
				? "Focus a coordinator to see its swarm."
				: "No active swarm in this tab.";
			return;
		}
		if (this.lead !== localId(leader.address)) this.data = null;
		this.lead = localId(leader.address);
		this.machine = host(leader.address);
		const revision = leader.labels["pi.shepherdr.swarm"];
		if (this.revision === revision) return;
		this.revision = revision;
		this.error = null;
		const file = leader.labels["pi.session_file"];
		const path = file + "." + this.lead + ".swarm.json";
		cx.spawn(async (cx) => {
			try {
				const raw = await readTextFile(path, { on: this.machine });
				if (this.revision !== revision) return;
				const snapshot = JSON.parse(raw);
				const data = snapshot?.data;
				if (
					snapshot?.revision !== revision ||
					data?.members?.[0]?.sessionFile !== file ||
					data.members[0].terminal !== this.lead ||
					!Array.isArray(data.posts)
				)
					throw new Error("Swarm changed during refresh");
				if (this.data?.thread !== data.thread) this.tab = "overview";
				this.data = data;
			} catch {
				if (this.revision !== revision) return;
				this.data = null;
				this.error = "Swarm unavailable. Click to retry.";
			}
			cx.notify();
		});
	}
	render(cx) {
		this.refresh(cx);
		if (this.data) return renderSwarm(this, cx);
		return div()
			.id("swarm-status")
			.size_full()
			.flex()
			.items_center()
			.justify_center()
			.text_color(theme().muted)
			.bg(theme().background)
			.text_size(13)
			.child(this.error ?? "Loading swarm…")
			.on_click((_event, cx) => {
				this.revision = null;
				cx.notify();
			});
	}
}
