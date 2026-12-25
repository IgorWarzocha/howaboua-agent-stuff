// Signing in with an app the person registered at the service, for services that let nobody else in.
import type { McpOAuthSettings } from "./credential.ts";
import { Refusal } from "./refusal.ts";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";

/** The person's app. It's kept with the sign-in, encrypted, and goes with it. */
export interface OwnApp {
	readonly clientId: string;
	readonly clientSecret?: string;
}

/** Always the same port: services compare the address with the registered one. */
const RETURN_ADDRESS = "http://localhost:3118/callback";

/** Reading only. Slack offers writing too, and a sign-in asks for everything offered unless told. */
const SLACK_SCOPES = [
	"search:read.public",
	"search:read.private",
	"search:read.im",
	"search:read.mpim",
	"search:read.users",
	"channels:read",
	"groups:read",
	"channels:history",
	"groups:history",
	"im:history",
	"mpim:history",
	"users:read",
];

/** Slack's page for a new app, filled in. */
const SLACK_APP = `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(
	JSON.stringify({
		display_information: { name: "Pi Roam" },
		oauth_config: {
			redirect_urls: ["http://localhost"],
			scopes: { user: SLACK_SCOPES },
			pkce_enabled: true,
		},
		settings: {
			org_deploy_enabled: false,
			socket_mode_enabled: false,
			token_rotation_enabled: true,
			is_mcp_enabled: true,
		},
	}),
)}`;

const isSlack = (url: string) => new URL(url).hostname === "mcp.slack.com";

export const ownAppSettings = (
	url: string,
	app: OwnApp | undefined,
): McpOAuthSettings =>
	app
		? {
				...app,
				callbackUrl: RETURN_ADDRESS,
				...(isSlack(url) ? { scope: SLACK_SCOPES.join(" ") } : {}),
			}
		: {};

export async function askForOwnApp(
	url: string,
	{ notify, prompt, signal }: CredentialInteraction,
): Promise<OwnApp> {
	const slack = isSlack(url);
	notify(
		slack
			? {
					type: "info",
					message:
						"Create the app in your Slack workspace. Its Client ID is under Basic Information.",
					links: [{ url: SLACK_APP, label: "Create the Slack app" }],
				}
			: {
					type: "info",
					message: `Register an app at the service, with this return address: ${RETURN_ADDRESS}`,
				},
	);
	const ask = async (type: "text" | "secret", message: string) =>
		(await prompt({ type, message, signal })).trim();
	const clientId = await ask("text", "Client ID");
	if (!clientId) throw new Refusal("Enter the client ID of your app.");
	if (slack) return { clientId };
	const has = await prompt({
		type: "select",
		message: "Does the app have a client secret?",
		options: [
			{ id: "yes", label: "Yes, enter it" },
			{ id: "no", label: "No" },
		],
		signal,
	});
	if (has !== "yes") return { clientId };
	return { clientId, clientSecret: await ask("secret", "Client secret") };
}
