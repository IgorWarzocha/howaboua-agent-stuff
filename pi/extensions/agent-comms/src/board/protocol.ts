import {
	arr,
	bool,
	compile,
	int,
	lit,
	nul,
	obj,
	opt,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-schema";
import { BindingSchema } from "./identity.js";

const UUID_PATTERN =
	"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const NoticeSchema = obj(
	{
		message_id: str(),
		channel_name: str(),
		author: str(),
		thread_id: str(),
		created_at: str(),
		text_preview: str({ maxLength: 300 }),
		n_chars: int({ minimum: 0 }),
		truncated: bool(),
	},
	{ open: false },
);
const Protocol = union([
	obj(
		{
			operation: lit("board-catchup"),
			caller: BindingSchema,
			seen: arr(str()),
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-bind"),
			binding: BindingSchema,
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-join"),
			hubId: str({ minLength: 1 }),
			boardId: str({ pattern: "^[a-zA-Z0-9_.-]+$" }),
			nonce: str({ minLength: 1, maxLength: 256 }),
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-hub-wake"),
			hubId: str({ minLength: 1 }),
			boardId: str({ pattern: "^[a-zA-Z0-9_.-]+$" }),
			targetRef: str({ pattern: "^/[^\\s]+$" }),
			threadId: str({ pattern: UUID_PATTERN }),
			messageId: str({ pattern: UUID_PATTERN }),
			author: str({ minLength: 1 }),
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-register"),
			caller: BindingSchema,
			member: BindingSchema,
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-unregister"),
			caller: BindingSchema,
			member: BindingSchema,
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-enabled"),
			boardId: str(),
			enabled: bool(),
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-active"),
			caller: BindingSchema,
			turnId: union([str(), nul()]),
			previousTurnId: opt(str()),
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-call"),
			caller: BindingSchema,
			params: unknown(),
			requestId: str(),
		},
		{ open: true },
	),
	obj(
		{
			operation: lit("board-notify"),
			boardId: str(),
			target: str(),
			route: opt(arr(str())),
			sessionId: str(),
			turnId: union([str(), nul()]),
			direct: opt(bool()),
			notice: NoticeSchema,
		},
		{ open: true },
	),
]);
export type BoardEnvelope = Static<typeof Protocol>;
export type BoardJoinRequest = Extract<
	BoardEnvelope,
	{ operation: "board-join" }
>;
export type BoardHubWakeRequest = Extract<
	BoardEnvelope,
	{ operation: "board-hub-wake" }
>;
export interface BoardJoinResult {
	hubId: string;
	boardId: string;
	sessionRef: string;
}
const protocolValidator = compile(Protocol);

export function parseEnvelope(value: unknown): BoardEnvelope {
	if (!protocolValidator.check(value))
		throw new Error("Invalid board host request");
	const parsed = value as BoardEnvelope;
	if (parsed.operation === "board-join" && /\p{Cc}/u.test(parsed.nonce))
		throw new Error("Invalid board join nonce");
	return parsed;
}
export function isBoardEnvelope(value: unknown): boolean {
	return (
		!!value &&
		typeof value === "object" &&
		"operation" in value &&
		typeof value.operation === "string" &&
		value.operation.startsWith("board-")
	);
}
