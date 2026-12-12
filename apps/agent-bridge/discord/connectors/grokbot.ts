import {
	iso,
	renderTask,
	type BridgePayload,
	type OutboundMail,
} from "../payload.ts";
import type { Connector } from "./catalog.ts";
import { InvalidConfig, accepted, postStatus } from "./http.ts";

function checkTag(tag: string): void {
	if (tag.length > 32 || !/^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/.test(tag)) {
		throw new InvalidConfig(
			"Tags must start and end with a letter or number and may contain hyphens and underscores.",
		);
	}
}

function validate({ email, tag }: Record<string, string>) {
	if (!email)
		throw new InvalidConfig("Grokbot requires email on mail.grokbot.com.");
	const extra = tag?.trim().toLowerCase();
	if (extra === "")
		throw new InvalidConfig(
			"Omit the tag option, or provide a plus-tag such as research.",
		);
	if (extra) checkTag(extra);

	const raw = email.trim().toLowerCase();
	if (!raw) throw new InvalidConfig("Enter an address at mail.grokbot.com.");
	if (!/^[^@\s]*@mail\.grokbot\.com$/.test(raw)) {
		throw new InvalidConfig("Email must be an address at mail.grokbot.com.");
	}
	const [base = "", existing, ...rest] = raw
		.slice(0, raw.indexOf("@"))
		.split("+");
	if (rest.length || existing === "") {
		throw new InvalidConfig(
			"Use at most one plus-tag, like name+tag@mail.grokbot.com.",
		);
	}
	if (existing && extra) {
		throw new InvalidConfig(
			"That address already has a plus-tag. Omit the tag option, or pass the plain address and a tag.",
		);
	}
	if (
		base.length > 64 ||
		base.includes("..") ||
		!/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/.test(base)
	) {
		throw new InvalidConfig(
			"The mailbox name must start and end with a letter or number and may contain dots, hyphens, and underscores.",
		);
	}
	if (existing) checkTag(existing);
	const plus = existing ?? extra;
	const local = plus ? `${base}+${plus}` : base;
	if (local.length > 64) throw new InvalidConfig("That address is too long.");
	return { email: `${local}@mail.grokbot.com`, mode: plus ? "routine" : "bot" };
}

export function renderEmail(
	payload: BridgePayload,
	{ email = "", mode = "bot" }: Record<string, string>,
): OutboundMail {
	const stamp = `Timestamp: ${iso(payload.timestamp)}\n`;
	const text = renderTask(payload).replace(
		stamp,
		() => `${stamp}Mode: ${mode}\nTo: ${email}\n`,
	);
	return { to: email, subject: payload.subject, text };
}

export function grokbot(apiKey: string, from: string): Connector {
	return {
		type: "grokbot",
		supportsCallback: true,
		validate,
		describe: ({ mode = "bot", email = "" }) => `${mode} ${email}`,
		async deliver(payload, config) {
			const { to, subject, text } = renderEmail(payload, config);
			const status = await postStatus(
				"https://api.resend.com/emails",
				{
					Authorization: `Bearer ${apiKey}`,
					Accept: "application/json",
				},
				JSON.stringify({ from, to: [to], subject, text }),
			);
			if (!accepted(status)) {
				const summary = status
					? `Could not email your Grok Bot (Resend returned ${status}). Nothing was sent.`
					: "Could not reach Resend. Nothing was sent.";
				return { ok: false, summary };
			}
			const mode = config.mode ?? "bot";
			const summary =
				payload.label === null
					? `Sent this to your default ${mode} link.`
					: `Sent this to your ${mode} link \`${payload.label}\`.`;
			return { ok: true, summary };
		},
	};
}
