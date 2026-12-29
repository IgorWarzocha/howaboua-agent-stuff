import { setTimeout as pause } from "node:timers/promises";
import type { Surroundings } from "../contract.ts";

const API = "https://discord.com/api/v10";
const LONGEST_WAIT_MS = 5_000;
const MAX_SERVERS = 25;
/** A bot in fewer than 100 servers may switch this one on itself. The other is for verified bots. */
const READS_MESSAGES_SMALL = 1 << 19;
const READS_MESSAGES = (1 << 18) | READS_MESSAGES_SMALL;
const CATEGORY = 4;
/** Text and announcement channels. */
const ROOMS = new Set([0, 5]);

/** View, send, react, embed, attach, read history, open public threads, write in threads. */
const PERMISSIONS = [10, 11, 6, 14, 15, 16, 35, 38].reduce(
	(all, bit) => all | (1n << BigInt(bit)),
	0n,
);

type Person = { id: string; username: string; global_name?: string | null };
type Application = {
	id: string;
	flags?: number;
	owner?: Person;
	team?: {
		owner_user_id: string;
		members: { user: Person }[];
	} | null;
};
type Channel = {
	id: string;
	type: number;
	name?: string | null;
	parent_id?: string | null;
	position?: number;
};

/** Words for the person setting the bot up. */
export class DiscordRefusal extends Error {}

async function call<T>(
	token: string,
	path: string,
	signal: AbortSignal,
	change?: object,
): Promise<T> {
	for (let waited = false; ; waited = true) {
		const response = await fetch(API + path, {
			method: change ? "PATCH" : "GET",
			headers: {
				authorization: "Bot " + token,
				...(change ? { "content-type": "application/json" } : {}),
			},
			...(change ? { body: JSON.stringify(change) } : {}),
			signal,
		}).catch(() => {
			signal.throwIfAborted();
			throw new DiscordRefusal("Couldn’t reach Discord. Try again.");
		});
		if (response.ok) return (await response.json()) as T;
		if (response.status === 401)
			throw new DiscordRefusal(
				"Discord doesn’t know this token. Reset it on the Bot page and paste the new one.",
			);
		const answer = (await response.json().catch(() => ({}))) as {
			message?: string;
			retry_after?: number;
		};
		const wait = (answer.retry_after ?? 1) * 1000;
		if (response.status === 429 && !waited && wait <= LONGEST_WAIT_MS) {
			await pause(wait, undefined, { signal });
			continue;
		}
		throw new DiscordRefusal(
			`Discord said no: ${answer.message ?? response.status}.`,
		);
	}
}

const nameOf = (person: Person) => person.global_name ?? person.username;

/** Whoever made the bot in Discord's portal. A team's bot answers to the team's owner. */
function ownerOf({ owner, team }: Application) {
	const person = team
		? team.members.find(({ user }) => user.id === team.owner_user_id)?.user
		: owner;
	return person ? { id: person.id, name: nameOf(person) } : null;
}

const application = (token: string, signal: AbortSignal) =>
	call<Application>(token, "/applications/@me", signal);

/** Refuses a token Discord doesn't accept. */
export async function checkToken(token: string, signal: AbortSignal) {
	await application(token, signal);
}

/** Lets the bot read what people write, which the portal calls Message Content Intent. */
export async function allowReading(token: string, signal: AbortSignal) {
	const { flags = 0 } = await application(token, signal);
	if (!(flags & READS_MESSAGES))
		await call(token, "/applications/@me", signal, {
			flags: flags | READS_MESSAGES_SMALL,
		});
}

/** Who the bot is, who made it, and the rooms it can see. */
export async function lookAround(
	token: string,
	signal: AbortSignal,
): Promise<Surroundings> {
	const [app, bot, servers] = await Promise.all([
		application(token, signal),
		call<Person>(token, "/users/@me", signal),
		call<{ id: string; name: string }[]>(
			token,
			"/users/@me/guilds?limit=" + MAX_SERVERS,
			signal,
		),
	]);
	return {
		bot: nameOf(bot),
		reads: Boolean((app.flags ?? 0) & READS_MESSAGES),
		owner: ownerOf(app),
		invite:
			"https://discord.com/oauth2/authorize?" +
			new URLSearchParams({
				client_id: app.id,
				scope: "bot applications.commands",
				permissions: String(PERMISSIONS),
			}),
		page: `https://discord.com/developers/applications/${app.id}/bot`,
		servers: await Promise.all(
			servers.map(async ({ id, name }) => {
				const channels = await call<Channel[]>(
					token,
					`/guilds/${id}/channels`,
					signal,
				);
				const categories = new Map(
					channels
						.filter(({ type }) => type === CATEGORY)
						.map((category) => [category.id, category]),
				);
				const place = (channel: Channel) =>
					categories.get(channel.parent_id ?? "")?.position ?? -1;
				return {
					id,
					name,
					channels: channels
						.filter(({ type }) => ROOMS.has(type))
						.sort(
							(a, b) =>
								place(a) - place(b) || (a.position ?? 0) - (b.position ?? 0),
						)
						.map((channel) => ({
							id: channel.id,
							name: channel.name ?? channel.id,
							category: categories.get(channel.parent_id ?? "")?.name ?? "",
						})),
				};
			}),
		),
	};
}
