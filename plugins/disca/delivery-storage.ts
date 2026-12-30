import {
	chmod,
	lstat,
	mkdir,
	readdir,
	readFile,
	stat,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { ensureDiscordState } from "./discord/state/state.ts";
import {
	forbidden,
	obj,
	oneOf,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";

/** Before the first folderless release, a bound bot could only have used its working folder. */
export const DeliveryStorage = union([
	oneOf("fresh", "legacy"),
	obj({ folder: str() }),
	obj({ session: SessionId }),
]);
export type DeliveryStorage = Static<typeof DeliveryStorage>;

/** Never substitute an empty ledger for receipts that might still be outstanding. */
export function planStorage(
	storage: DeliveryStorage,
	session: SessionId,
	folder: string | null,
) {
	if (typeof storage !== "string" && "session" in storage) {
		if (storage.session !== session)
			throw forbidden(
				"Reconnect in the original session to keep Discord delivery history.",
			);
		return { managed: true, existing: true };
	}
	if (
		storage !== "fresh" &&
		(!folder || (storage !== "legacy" && storage.folder !== folder))
	)
		throw forbidden(
			"Restore the original working folder on This device to keep Discord delivery history.",
		);
	return { managed: !folder, existing: storage !== "fresh" };
}

/** A private folder for transport state. It never goes into Git and its files stay unreadable to other users. */
export async function prepareState(
	workerDir: string,
	folder: string | undefined,
	plan: { managed: boolean; existing: boolean },
) {
	const home = plan.managed ? workerDir : folder;
	if (!home)
		throw new Error("Restore the Discord working folder on This device.");
	if (!(await stat(home).catch(() => undefined))?.isDirectory())
		throw new Error("The working folder is not on the machine Roam runs on.");
	const dir = join(home, ".disca");
	const database = join(dir, "discord.sqlite");
	if (
		plan.existing &&
		!(await lstat(database).catch(() => undefined))?.isFile()
	)
		throw new Error(
			plan.managed
				? "Restore this session’s original Discord database before reconnecting."
				: "Discord delivery history is missing. Restore the original working folder and its .disca database before reconnecting.",
		);
	await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== "EEXIST") throw error;
	});
	// Whoever can write in the folder must not be able to point the bot's state somewhere else.
	for (const name of [".", ...(await readdir(dir))]) {
		const info = await lstat(join(dir, name));
		if (
			info.isSymbolicLink() ||
			!(info.isDirectory() || info.isFile()) ||
			(name === "." && !info.isDirectory())
		)
			throw new Error(`Links are not allowed in ${dir}: ${name}`);
	}
	await chmod(dir, 0o700);
	await mkdir(join(dir, "live-assets"), { recursive: true, mode: 0o700 });
	const ignore = join(dir, ".gitignore");
	if (!(await readFile(ignore, "utf8").catch(() => undefined)))
		await writeFile(ignore, "*\n");
	if (!plan.existing && !(await stat(database).catch(() => undefined)))
		await writeFile(database, "", { mode: 0o600, flag: "wx" });
	await ensureDiscordState(database, plan.existing);
	return database;
}
