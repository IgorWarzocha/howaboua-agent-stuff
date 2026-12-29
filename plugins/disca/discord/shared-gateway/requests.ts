export type SharedGateway = {
	port: number;
	token: string;
	room: string;
	/** Who is speaking, as every post through a shared bot has to say: Sam's Disca. */
	label: string;
};

export type RoomMessage = {
	id: string;
	author: string;
	authorId: string;
	text: string;
	replyTo: string | null;
};

/** `sent: false` proves nothing reached Discord. Anything else has to be checked there. */
export class SharedGatewayFailure extends Error {
	readonly sent: false | "unknown";

	constructor(sent: false | "unknown", message: string) {
		super(message);
		this.sent = sent;
	}
}

const TIMEOUT_MS = 15_000;
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Agent Bridge's local connection: one channel, over this machine's loopback only. */
export function sharedGatewayRequests(
	{ port, token, room }: SharedGateway,
	lifetime: AbortSignal,
) {
	async function call(
		path: string,
		body: object,
	): Promise<Record<string, unknown>> {
		let response: Response;
		try {
			response = await fetch(`http://127.0.0.1:${port}/connector/${path}`, {
				method: "POST",
				redirect: "error",
				signal: AbortSignal.any([lifetime, AbortSignal.timeout(TIMEOUT_MS)]),
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ room, ...body }),
			});
		} catch (error) {
			const refused =
				error instanceof Error &&
				(error.cause as NodeJS.ErrnoException | undefined)?.code ===
					"ECONNREFUSED";
			throw new SharedGatewayFailure(
				refused ? false : "unknown",
				refused
					? `Nothing answers on port ${port}.`
					: "The shared gateway did not answer.",
			);
		}
		const answer = (await response.json().catch(() => undefined)) as
			| Record<string, unknown>
			| undefined;
		if (response.ok && answer) return answer;
		const code = text(answer?.["code"]);
		if (code === "durable_offline")
			throw new SharedGatewayFailure(
				false,
				"The shared gateway is not connected to Discord.",
			);
		if (code !== "not_sent")
			throw new SharedGatewayFailure(
				"unknown",
				"The shared gateway could not confirm it.",
			);
		throw new SharedGatewayFailure(
			false,
			response.status === 401
				? "The shared gateway refused the secret."
				: response.status === 403
					? "The shared gateway does not serve this channel, or may not write there."
					: response.status === 404
						? "That message is gone."
						: "The shared gateway refused the request.",
		);
	}

	return {
		/** Oldest first. */
		async read(limit: number, after?: string): Promise<RoomMessage[]> {
			const { messages } = await call("read_room", {
				limit,
				...(after === undefined ? {} : { after }),
			});
			if (!Array.isArray(messages))
				throw new SharedGatewayFailure(
					"unknown",
					"The shared gateway sent something unreadable.",
				);
			return messages
				.map((item: Record<string, unknown>) => ({
					id: text(item["id"]),
					author: text(item["author"]),
					authorId: text(item["author_id"]),
					text: text(item["text"]),
					replyTo: text(item["reply_to"]) || null,
				}))
				.filter(({ id }) => /^[1-9]\d{0,19}$/u.test(id));
		},
		async post(content: string, replyTo?: string): Promise<string> {
			const id = text(
				(
					await call("post", {
						content,
						...(replyTo ? { reply_to: replyTo } : {}),
					})
				)["id"],
			);
			if (!id)
				throw new SharedGatewayFailure(
					"unknown",
					"The shared gateway could not confirm it.",
				);
			return id;
		},
		async react(messageId: string, emoji: string) {
			await call("react", { message_id: messageId, emoji });
		},
	};
}
export type SharedGatewayRequests = ReturnType<typeof sharedGatewayRequests>;
