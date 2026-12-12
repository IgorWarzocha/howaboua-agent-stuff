import { Client, Events, GatewayIntentBits, Options } from "discord.js";
import { runConnectorCommand } from "./operations.ts";
import { openConnectorServer } from "./server.ts";

const room = process.env.DURABLE_BRIDGE_CHANNEL_ID?.trim() ?? "";
const token = process.env.DURABLE_BRIDGE_TOKEN?.trim() ?? "";
const portText = process.env.DURABLE_BRIDGE_PORT?.trim() ?? "";
const port = Number(portText);
const botToken = process.env.GATEWAY_BOT_TOKEN?.trim();
if (
	!botToken ||
	!/^[1-9]\d{0,19}$/.test(room) ||
	BigInt(room) >= 2n ** 64n ||
	!/^[A-Za-z0-9_-]{32,128}$/.test(token) ||
	!/^[1-9]\d{0,4}$/.test(portText) ||
	port > 65535
) {
	throw new Error(
		"Check GATEWAY_BOT_TOKEN and the three DURABLE_BRIDGE settings.",
	);
}

const client = new Client({
	intents: [
		GatewayIntentBits.Guilds,
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.MessageContent,
	],
	rest: { retries: 0 },
	makeCache: Options.cacheWithLimits({
		...Options.DefaultMakeCacheSettings,
		MessageManager: 0,
	}),
});
const offlineShards = new Set<number>();
client.on(Events.ShardReconnecting, (id) => {
	offlineShards.add(id);
});
client.on(Events.ShardDisconnect, (_, id) => {
	offlineShards.add(id);
});
client.on(Events.ShardResume, (id) => {
	offlineShards.delete(id);
});
client.on(Events.ShardReady, (id) => {
	offlineShards.delete(id);
});
client.on(Events.Error, () => console.error("Discord gateway error."));

const close = await openConnectorServer(
	{ room, token, port },
	() => offlineShards.size === 0 && client.isReady(),
	(op) => runConnectorCommand(client, room, op),
	console.error,
);
let stopping: Promise<void> | undefined;
function stop() {
	return (stopping ??= close().then(() => client.destroy()));
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
try {
	await client.login(botToken);
} catch {
	await stop();
	throw new Error("Discord gateway login failed.");
}
