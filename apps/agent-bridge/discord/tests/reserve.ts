import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "../registry.ts";
import { RoomPostStore } from "../room-posts.ts";
const { path, key, start } = workerData;
const db = openDatabase(path);
try {
	const store = new RoomPostStore(db);
	if (Atomics.add(start, 0, 1) === 0) {
		if (Atomics.wait(start, 0, 1, 5000) === "timed-out")
			throw Error("Second writer did not start");
	} else Atomics.notify(start, 0);
	parentPort!.postMessage(store.reserve(key, "payload"));
} finally {
	db.close();
}
