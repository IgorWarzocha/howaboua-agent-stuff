import { readFileSync } from "node:fs";
import {
	buildProviders,
	type Connector,
} from "../shared/connectors/catalog.ts";
import { target } from "./delivery.ts";
import { field, object } from "./protocol.ts";
import { supported } from "./whatsapp.ts";

export function alias(name: unknown): name is string {
	return (
		typeof name === "string" &&
		/^[a-z][a-z0-9_-]{0,31}$/.test(name) &&
		!/\d{7}/.test(name)
	);
}
export type Chats = Map<string, { name: string; agents: Set<string> }>;

export function chatOptIns(env: NodeJS.ProcessEnv) {
	const chats: Chats = new Map();
	if (env.DOT_WA_CHATS === undefined) return chats;
	for (const [name, entry] of Object.entries(
		object(JSON.parse(env.DOT_WA_CHATS)),
	)) {
		const { jid, agents } = object(entry);
		if (
			!alias(name) ||
			!supported(jid, env) ||
			chats.has(jid) ||
			!Array.isArray(agents) ||
			!agents.length ||
			!agents.every(alias) ||
			(jid.endsWith("@bot") && agents.some((a) => a !== "dot"))
		)
			throw new Error("Invalid DOT_WA_CHATS entry");
		chats.set(jid, { name, agents: new Set(agents) });
	}
	if (!chats.size) throw new Error("DOT_WA_CHATS must not be empty");
	return chats;
}

type Agent = { connector: Connector; options: Record<string, string> };

export function whatsappConfiguration(env: NodeJS.ProcessEnv) {
	const chats = chatOptIns(env);
	const agents = new Map<string, Agent>();
	const management = new Map<string, string>();
	const dot = env.DOT_WHATSAPP_MANAGEMENT_TOKEN;
	if (dot) management.set("dot", dot);
	const file = env.DOT_WA_AGENTS_FILE;
	const inline = env.DOT_WA_AGENTS;
	if (file && inline)
		throw new Error("Set DOT_WA_AGENTS or DOT_WA_AGENTS_FILE, not both.");
	const base = (env.DOT_WA_CALLBACK_BASE_URL ?? "").replace(/\/+$/, "");
	if (file || inline) {
		if (!chats.size || base.includes("?") || !URL.canParse(base))
			throw new Error("Set DOT_WA_CHATS and DOT_WA_CALLBACK_BASE_URL");
		target(base, new URL(base).hostname);
		const providers = buildProviders({
			resendApiKey: env.RESEND_API_KEY,
			resendFrom: env.RESEND_FROM,
		});
		const raw = file ? readFileSync(file, "utf8") : inline;
		let routes: unknown;
		try {
			routes = JSON.parse(raw ?? "");
		} catch {
			throw new Error("Invalid WhatsApp agent JSON");
		}
		for (const [name, value] of Object.entries(object(routes))) {
			const entry = object(value);
			const connector = providers.get(field(entry, "type"));
			if (!alias(name) || name === "dot" || !connector)
				throw new Error("Invalid WhatsApp provider");
			const options: Record<string, string> = {};
			for (const [key, item] of Object.entries(object(entry.options))) {
				if (typeof item !== "string")
					throw new Error("Invalid provider option");
				options[key] = item;
			}
			agents.set(name, { connector, options: connector.validate(options) });
			management.set(name, field(entry, "managementToken"));
		}
	}
	const enabled = new Set(
		[...chats.values()].flatMap((chat) => [...chat.agents]),
	);
	for (const name of enabled) {
		if (name === "dot" ? !env.DOT_WHATSAPP_TOKEN : !agents.has(name))
			throw new Error("Missing WhatsApp agent credentials");
	}
	for (const [name, token] of management) {
		if (
			!enabled.has(name) ||
			!/^[\x21-\x7e]{32,}$/.test(token) ||
			token === env.RESEND_API_KEY ||
			[...agents.values()].some((agent) =>
				Object.values(agent.options).includes(token),
			)
		)
			throw new Error(
				"Use a separate management credential for each opted-in agent",
			);
	}
	return { chats, agents, management, base };
}
