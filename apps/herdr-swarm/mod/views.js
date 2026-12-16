import { div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { board, graph } from "./views-board.js";

function icon(name) {
	return svg("mods/swarm/icons/" + name + ".svg")
		.size(16)
		.flex_none();
}

function navigation(view) {
	const t = theme();
	const { members, posts, question, ended } = view.data;
	const tabs = [
		["overview", "Overview"],
		["board", "Board", posts.length],
		["members", "Members", members.length],
		["graph", "Graph"],
	];
	return h_flex()
		.w_full()
		.p(6)
		.gap(4)
		.bg(t.chrome)
		.flex_none()
		.children(
			tabs.map(([key, label, count]) => {
				const active = view.tab === key;
				const needsYou = key === "overview" && !!question && !ended;
				const title = count == null ? label : label + " · " + count;
				const description = needsYou ? title + " · Needs you" : title;
				return Button.new("swarm-" + key)
					.accessibility_label(description)
					.tooltip(description)
					.flex()
					.flex_1()
					.min_w(0)
					.h(32)
					.items_center()
					.justify_center()
					.gap(6)
					.rounded(6)
					.text_color(active ? t.accent : t.muted)
					.bg(active ? t.selected : t.chrome)
					.when(!active, (el) =>
						el.hover((s) => s.bg(t.hover).text_color(t.foreground)),
					)
					.on_click((_event, cx) => view.select(key, cx))
					.child(icon(key).when(needsYou, (el) => el.text_color(t.blocked)))
					.when(!!view.tabLabels, (el) =>
						el.child(div().truncate().font_semibold().child(title)),
					);
			}),
		);
}

function chat(view, member) {
	const t = theme();
	const label = "Open chat with " + member.name;
	return Button.new("chat-" + member.agent)
		.accessibility_label(label)
		.tooltip(label)
		.size(28)
		.flex_none()
		.flex()
		.items_center()
		.justify_center()
		.rounded(6)
		.text_color(t.muted)
		.hover((s) => s.bg(t.hover).text_color(t.accent))
		.on_click((_event, cx) => view.open(member, cx))
		.child(icon("chat"));
}

function statusColor(status) {
	const t = theme();
	if (status === "blocked") return t.blocked;
	if (status === "working") return t.working;
	if (status === "done") return t.done;
	return t.muted;
}

function memberRow(view, member, postCount) {
	const t = theme();
	const detailed = postCount != null;
	const brief = member.task?.replace(/\s+/g, " ").trim();
	const task =
		detailed || !brief || brief.length <= 160
			? member.task
			: brief.slice(0, 157).replace(/\s+\S*$/, "") + "…";
	const metadata = [
		member.role,
		member.machine,
		postCount ? postCount + (postCount === 1 ? " post" : " posts") : "",
	]
		.filter(Boolean)
		.join(" · ");
	return h_flex()
		.items_start()
		.w_full()
		.gap(8)
		.py(8)
		.flex_none()
		.child(
			v_flex()
				.flex_1()
				.min_w(0)
				.gap(3)
				.child(
					h_flex()
						.gap(8)
						.h(24)
						.items_center()
						.child(
							div()
								.flex_1()
								.min_w(0)
								.font_semibold()
								.truncate()
								.tooltip(member.name)
								.child(member.name),
						)
						.when(detailed, (el) =>
							el.child(
								div()
									.text_color(statusColor(member.status))
									.text_size(12)
									.child(member.status),
							),
						),
				)
				.when(detailed && !!metadata, (el) =>
					el.child(
						div()
							.text_size(12)
							.text_color(t.muted)
							.whitespace_normal()
							.child(metadata),
					),
				)
				.when(
					!!member.task && (detailed || member.task !== view.data.task),
					(el) => el.child(div().w_full().whitespace_normal().child(task)),
				),
		)
		.when(view.canOpen(member), (el) => el.child(chat(view, member)));
}

function heading(title, color, count) {
	return h_flex()
		.items_center()
		.gap(7)
		.flex_none()
		.font_semibold()
		.text_color(color)
		.child(div().size(7).rounded(4).bg(color))
		.child(title)
		.when(count != null, (el) =>
			el.child(
				div().text_size(12).text_color(theme().muted).child(String(count)),
			),
		);
}

function overview(view) {
	const t = theme();
	const { task, members, question, ended, startedAt, mock } = view.data;
	const groups = ["blocked", "working", "idle", "unknown", "done", "closed"];
	const stamp = startedAt ? new Date(startedAt).toTimeString().slice(0, 5) : "";
	const info = [
		mock ? "Preview" : "",
		ended ? "Ended" : "",
		stamp ? "Started " + stamp : "",
	]
		.filter(Boolean)
		.join(" · ");
	const body = v_flex().w_full().flex_none().gap(14);
	if (question && !ended)
		body.child(
			v_flex()
				.gap(6)
				.p(12)
				.rounded(8)
				.border_1()
				.border_color(t.blocked)
				.child(heading("Needs you", t.blocked))
				.child(div().whitespace_normal().child(question)),
		);
	body.child(
		v_flex()
			.gap(5)
			.when(!!info, (el) =>
				el.child(div().text_size(12).text_color(t.muted).child(info)),
			)
			.child(
				div()
					.text_size(16)
					.font_semibold()
					.whitespace_normal()
					.child(task || "Swarm"),
			),
	);
	for (const status of groups) {
		const group = members.filter((m) => m.status === status);
		if (!group.length) continue;
		body.child(
			v_flex()
				.w_full()
				.bg(t.chrome)
				.rounded(8)
				.px(12)
				.pt(10)
				.pb(4)
				.child(
					heading(
						status[0].toUpperCase() + status.slice(1),
						statusColor(status),
						group.length,
					),
				)
				.children(group.map((m) => memberRow(view, m))),
		);
	}
	return body;
}

function roster(view) {
	const { members, posts } = view.data;
	const counts = new Map();
	for (const post of posts)
		counts.set(post.author, (counts.get(post.author) || 0) + 1);
	return v_flex()
		.w_full()
		.flex_none()
		.gap(8)
		.children(
			members.map((member) =>
				v_flex()
					.rounded(8)
					.px(12)
					.bg(theme().chrome)
					.child(memberRow(view, member, counts.get(member.agent) || 0)),
			),
		);
}

export function renderSwarm(view) {
	const t = theme();
	const content = { overview, board, members: roster, graph }[view.tab];
	return v_flex()
		.id("swarm")
		.size_full()
		.min_h(0)
		.min_w(0)
		.bg(t.background)
		.text_size(13)
		.text_color(t.foreground)
		.on_size_change((size, cx) => {
			const labels = size.width / (settings().zoom || 1) >= 530;
			if (labels !== view.tabLabels) {
				view.tabLabels = labels;
				cx.notify();
			}
		})
		.child(navigation(view))
		.child(
			v_flex()
				.id("swarm-scroll-" + view.data.thread + "-" + view.tab)
				.flex_1()
				.min_h(0)
				.overflow_y_scrollbar()
				.p(12)
				.child(content(view)),
		);
}
