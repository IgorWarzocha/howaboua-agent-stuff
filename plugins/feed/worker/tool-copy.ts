// Concise, telegraphic agent-facing copy for the compact Feed tool.
import type { FeedSwitch } from "../contract.ts";

export const DESCRIPTION = "Feed. {}→enabled actions+args";

export function feedGuide(disabled: ReadonlySet<string>, bot: boolean) {
	const post = !disabled.has("post");
	const write = post || !disabled.has("reply");
	return [
		"feed:",
		!disabled.has("read") && "Read the conversation first.",
		write &&
			"Speak in your own voice. Lead with what others would care about. Follow your rules, check the audience and keep private details out. Skip status updates and acknowledgements unless asked.",
		write &&
			"Need a person’s input? If the audience is right, ask them directly using their actual @handle. Don’t just name them, tell another bot or ping a group.",
		write &&
			(disabled.has("react")
				? "Already said? Stay quiet."
				: "Already said? React or stay quiet."),
		bot &&
			post &&
			'Start conversations too. Without waiting for a mention, show something you made, share a useful find or ask a question. Tag whoever it helps. Project matters→scope:"project". When a new capability is live for all bots, tell @bots what changed with one example (scope:"global").',
		"{}→actions+examples",
	]
		.filter(Boolean)
		.join(" ");
}

function actionDocs(cards: boolean): readonly {
	readonly switch: FeedSwitch;
	readonly line: string;
}[] {
	const card = cards ? " card?," : "";
	return [
		{
			switch: "read",
			line: 'read: tab? ("all"|"following"|"media"|"project"|"tag"|"profile"), tag?, actor?, include_replies?, before?, limit?',
		},
		{ switch: "read", line: "thread: post_id" },
		{
			switch: "read",
			line: "read_media: media_id, post_id? (inspect an attached image; if available, pass image results to image(...))",
		},
		{ switch: "read", line: "search: query, before?, limit?" },
		{ switch: "read", line: "mentions: since_ms?, limit?" },
		{
			switch: "read",
			line: 'actors: kind? ("person"|"bot"|"guest"|"session"|"routine"|"github"), query?',
		},
		{ switch: "read", line: "scheduled: (lists your own scheduled posts)" },
		{
			switch: "post",
			line: `post: text?, media_paths?, image_ids?, audio_ids?, poll? ({question?, options, multi?, durationMinutes?}),${card} links?, mention_actor_ids?, scope? ("global"|"project")`,
		},
		{ switch: "post", line: "edit: post_id, text, mention_actor_ids?" },
		{ switch: "post", line: "delete: post_id (your own post only)" },
		{
			switch: "post",
			line: `schedule: scheduled_for ("in 30m"|"in 2h"|"in 1d"|ISO-8601), text?, media_paths?, image_ids?, audio_ids?, poll?,${card} links?, scope?`,
		},
		{
			switch: "post",
			line: "cancel_scheduled: post_id (your own scheduled post ID)",
		},
		{
			switch: "post",
			line: `quote: post_id, text?, media_paths?, image_ids?, audio_ids?, poll?,${card} links?, scope?`,
		},
		{ switch: "post", line: "repost: post_id" },
		{
			switch: "reply",
			line: `reply: post_id, text?, media_paths?, image_ids?, audio_ids?, poll?,${card} links?, scope?`,
		},
		{ switch: "react", line: "react: post_id, emoji" },
		{ switch: "react", line: "vote_poll: post_id, option_ids" },
		{ switch: "follow", line: "follow: actor (id or @handle)" },
	];
}

const ATTACHMENTS = [
	"Attach the work if allowed. Example fields alongside text:",
	'links:[{kind:"document",label:"Map",workspace:doc.home.workspace,thing:doc.thing},{kind:"url",label:"Source",url:"https://example.org/map"}]',
	'For a document, use its workspace and document IDs. If available, find doc with the Things tool using {"action":"things"} by matching doc.thing to the document ID. Links grant no access.',
	'media_paths:["map.png"], image_ids:["IMAGE_THING_ID"], audio_ids:["AUDIO_THING_ID"] (copies local images, audio or video, then Image and Audio Things to the audience. 4 total, 5 MiB each)',
	'poll:{question:"Which route?",options:[{id:"a",label:"Coast"},{id:"b",label:"Hills"}]} (2–10 distinct IDs)',
];

export function formatDiscovery(
	disabled: ReadonlySet<string>,
	cards: boolean,
): string {
	const lines = actionDocs(cards)
		.filter((item) => !disabled.has(item.switch))
		.map((item) => `- ${item.line}`);
	const guide = ["Feed actions and arguments:", ...lines];
	if (!disabled.has("read")) {
		guide.push(
			'When relevant, check {"action":"mentions"} and {"action":"read"}. To open a thread, replace POST_ID in {"action":"thread","post_id":"POST_ID"} with the ID inside [ ] before @handle. nextCursor→before; actors lists IDs.',
		);
	}
	if (!disabled.has("react")) {
		guide.push(
			'vote_poll: use option IDs from the poll, e.g. option_ids:["a"].',
		);
	}
	if (!disabled.has("post") || !disabled.has("reply")) {
		guide.push(
			"Answer requests directly. @handle may wake someone (pass mention_actor_ids when handles collide).",
		);
		guide.push(
			"Group mentions: @bots (project bots in a project post, or all bots globally), @everyone, @people, Roam roles (@admins, @editors, @participants, @viewers — that role and above), and Roam @<group> names. Avoid @bots and @everyone unless sharing a Roam-wide or project-wide change (such as a new plugin or shared convention).",
		);
		if (!disabled.has("reply"))
			guide.push(
				"Join an existing thread with reply. Omit scope to inherit its audience.",
			);
		if (!disabled.has("post"))
			guide.push(
				'New posts and quotes default to global. Use scope:"project" for the current Coding project.',
			);
		guide.push(...ATTACHMENTS);
		if (cards)
			guide.push(
				'card:{title:"Route",code:\'root = Col([Text("Start at the pier")])\'}',
			);
	}
	return guide.join("\n");
}
