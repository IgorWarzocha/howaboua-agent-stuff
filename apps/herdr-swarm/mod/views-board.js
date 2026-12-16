import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";

function memberNames(members) {
	const names = new Map(members.map((m) => [m.agent, m.name]));
	return (agent) => names.get(agent) || agent;
}

export function board({ data }) {
	const t = theme();
	if (!data.posts.length)
		return div().text_color(t.muted).child("No posts yet");
	const name = memberNames(data.members);
	return v_flex()
		.w_full()
		.flex_none()
		.gap(8)
		.children(
			[...data.posts]
				.sort((a, b) => b.at - a.at)
				.map((post) =>
					v_flex()
						.id(post.id)
						.w_full()
						.flex_none()
						.p(12)
						.gap(6)
						.rounded(8)
						.bg(t.chrome)
						.child(
							h_flex()
								.gap(8)
								.items_center()
								.child(
									div()
										.flex_1()
										.min_w(0)
										.truncate()
										.font_semibold()
										.text_color(t.accent)
										.tooltip(name(post.author))
										.child(name(post.author)),
								)
								.child(
									div()
										.text_size(12)
										.text_color(t.muted)
										.child(new Date(post.at).toTimeString().slice(0, 5)),
								),
						)
						.when(post.notify.length > 0, (el) =>
							el.child(
								div()
									.text_size(12)
									.text_color(t.muted)
									.whitespace_normal()
									.child("→ " + post.notify.map(name).join(", ")),
							),
						)
						.child(div().w_full().whitespace_normal().child(post.text)),
				),
		);
}

const rowHeight = 36;
function branches(rows) {
	const path = PathBuilder.stroke(1.5);
	for (let i = 0; i < rows; i++) {
		const y = ((i + 0.5) / rows) * 100 + "%";
		path.move_to("0%", "50%").cubic_bezier_to("97%", y, "55%", "50%", "45%", y);
	}
	return window
		.paint_path(path.build(), theme().accent)
		.w(54)
		.h(rows * rowHeight)
		.flex_none();
}

function node(name) {
	return div().min_w(0).flex_1().truncate().tooltip(name).child(name);
}

export function graph({ data }) {
	const t = theme();
	const name = memberNames(data.members);
	const edges = new Map();
	for (const { author, notify } of data.posts) {
		if (!notify.length) continue;
		const targets = edges.get(author) || new Map();
		for (const target of new Set(notify))
			targets.set(target, (targets.get(target) || 0) + 1);
		edges.set(author, targets);
	}
	if (!edges.size)
		return div().text_color(t.muted).child("No Board notifications yet");
	return v_flex()
		.w_full()
		.flex_none()
		.gap(10)
		.child(div().font_semibold().child("Board notifications"))
		.children(
			[...edges].map(([sender, targets]) =>
				h_flex()
					.w_full()
					.items_center()
					.rounded(8)
					.bg(t.chrome)
					.p(10)
					.child(node(name(sender)).font_semibold().text_color(t.accent))
					.child(branches(targets.size))
					.child(
						v_flex()
							.flex_1()
							.min_w(0)
							.children(
								[...targets].map(([target, count]) =>
									h_flex()
										.h(rowHeight)
										.items_center()
										.gap(6)
										.child(div().text_color(t.accent).child("›"))
										.child(node(name(target)))
										.child(
											div()
												.text_size(12)
												.text_color(t.muted)
												.child(String(count)),
										),
								),
							),
					),
			),
		);
}
