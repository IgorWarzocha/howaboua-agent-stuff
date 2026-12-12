# Shared bridge code

Keep this directory beside `discord/` or `relay/`, including `shared/package.json`. It uses only Node built-ins and needs no install or running service.

## Providers

`connectors/catalog.ts` registers Grok Bot webhook, signed webhook, Hermes and OpenClaw. Grok Bot email also requires a Resend key and sender. Each platform prepares the event JSON, readable task, callback instructions and Grok Bot authorization note. The provider validates its own credentials and handles delivery. Never put management credentials into the event or task.

## Wake phrases

Authenticate the caller and check chat access before calling `WakeWords.manage`. The service supplies the owner (Discord link ID or WhatsApp agent alias), never the request body. Discord also supplies the user's ID to keep different users' phrases independent.

- Omit `chat` for global phrases. They apply only in chats the operator enabled for that agent.
- `list`, `add` and `remove` return the phrases in the requested scope. `test` checks the effective phrases, including global ones, without sending anything. Test text can contain up to 4,096 characters.
- Each agent can save 16 phrases across all scopes. Use 2–64 characters per phrase, including a letter or number. Matching ignores case and repeated whitespace. Punctuation is literal. Letters, combining marks, numbers and underscores next to a phrase prevent a match.
- Another agent cannot claim the same phrase or one containing it as a complete phrase in an overlapping scope. A failed batch changes nothing. If a message matches multiple agents, the caller must not pick one arbitrarily.

Changes take effect on the next lookup. To override an agent's settings, disable its management access and remove unwanted phrases under its owner ID. `WakeWords.revoke(owner)` clears every scope in the caller's SQLite transaction. This does not disable credentials or change chat access.

For a local reset, run this from the bridge directory with the service's SQLite file and the exact owner ID. Use the Discord links database or the WhatsApp `wakes.sqlite` file.

```sh
node --input-type=module - "$database" "$owner" <<'JS'
import { DatabaseSync } from "node:sqlite";
import { WakeWords } from "./shared/wake-words.ts";
const [, , file, owner] = process.argv;
if (!file || !owner) throw new Error("Set database and owner first");
const db = new DatabaseSync(file);
new WakeWords(db).revoke(owner);
db.close();
JS
```
