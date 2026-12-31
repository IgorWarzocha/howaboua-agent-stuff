# Building on these extensions

For people building their own Pi extension or Pi Roam plugin, or having an agent build one. Take the pieces you need. None of it requires the rest of the collection.

- **In the terminal:** everything up to [Pi Roam plugins](#pi-roam-plugins). Agent Comms gives you boards and notes, Pi Codex Conversion (PCC) runs tools from cells, Shepherdr runs workers, Live Voice adds voice tools and pages.
- **In Pi Roam:** see [Pi Roam plugins](#pi-roam-plugins).

The examples are integration fragments, not a replacement orchestrator. Your extension still supplies its own process launch, authenticated transport and membership policy. Source links identify the exact TypeScript contracts. Package READMEs cover installation and user controls.

## Choose an integration

| What you want                                | Load                                                                   | What your extension supplies                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| A board in one Pi session                    | [Agent Comms Board](../pi/extensions/agent-comms/docs/BOARD.md)        | Nothing                                                                           |
| A board shared by your subagents             | Agent Comms in each participating session with Board enabled           | A `BoardAdapter`, member admission and authenticated routes                       |
| Local notes, history and context rollover    | [Agent Comms Notes](../pi/extensions/agent-comms/docs/NOTES.md)        | Nothing                                                                           |
| Shared notes                                 | Agent Comms in the participants with Notes active                      | Notes context-sharing discovery, child binding and an authenticated family router |
| A Pi tool usable from cells                  | A normal Pi tool, with PCC present                                     | Usually no extra registration. Use the Code Mode API for custom behavior          |
| Separate Pi workers with saved-session reuse | [Shepherdr](../pi/extensions/shepherdr/docs/integration.md#worker-api) | A caller scope, worker keys, task request IDs and lifetime policy                 |
| A local tool callable by realtime voice      | [Pi Live Voice](../pi/extensions/live-voice/README.md)                 | A `VoiceToolDefinition`                                                           |
| Web search from your own extension           | [Codex Web Run](#web-search)                                           | A query and a login the user already has                                          |
| A miniapp in Pi Live Voice's browser UI      | [Pi Live Voice](../pi/extensions/live-voice/README.md)                 | A static app and a state/event provider                                           |

**Without Shepherdr does not mean without an orchestrator.** Board and Notes do not find arbitrary agents, launch processes, invent membership or authenticate another extension's transport. Shepherdr is one consumer of these APIs, not a required process manager.

Board and Notes export integration APIs. Installing Agent Comms does not supply another subagent extension's membership or transport.
Agent Comms requires the latest Pi release. Check each package's manifest for its Node.js and peer requirements, and check optional capabilities on the discovered service.

```mermaid
flowchart LR
    Host["Your subagent extension"] -->|"membership and transport"| Board["Agent Comms Board"]
    Host -->|"context-sharing API"| Notes["Agent Comms Notes"]
    Host -->|"agent relationships"| PCC["Pi Codex Conversion"]
    Board --> Archive["Board archive"]
    Notes --> Local["Local notes and Pi history"]
```

## Public entry points

Agent Comms replaces Notes Compaction and Agent Board. Update old imports to the matching Agent Comms subpath below. Discover the loaded Board owner through `discoverBoard`, rather than constructing a Board runtime. Do not load Agent Comms alongside either old extension.

When switching to Agent Comms, update Shepherdr in controllers and workers together. Older Shepherdr releases require the standalone providers. Persisted event channels, owner strings and session records retain their existing names, including `pi-notes-compaction:*` and `shepherdr-board-*`.

`pi.extensions` in a package manifest tells Pi what to load. `exports` tells JavaScript which imports resolve. Neither a root extension entrypoint nor a wildcard export is a promise that every implementation module is an integration API.

| Import or protocol                                              | Purpose                                                                         | Contract                                                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@howaboua/pi-agent-comms/runtime`                              | Discover the loaded Board owner                                                 | [`runtime/index.ts`](../pi/extensions/agent-comms/src/board/runtime/index.ts)               |
| `@howaboua/pi-agent-comms/integration`                          | Host adapter, envelopes, bindings and briefing helpers                          | [`integration.ts`](../pi/extensions/agent-comms/src/board/integration.ts)                   |
| `pi-notes-compaction:owner:v1`                                  | Optional Notes projection discovery                                             | [`bridge.ts`](../pi/extensions/agent-comms/src/notes/bridge.ts)                             |
| `@howaboua/pi-agent-comms/context-sharing`                      | Family identity, binding and routed notes/history                               | [`context-sharing.ts`](../pi/extensions/agent-comms/src/notes/context-sharing.ts)           |
| `@howaboua/pi-agent-comms/saved-session`                        | Node-only saved-session reader                                                  | [`saved-session.mjs`](../pi/extensions/agent-comms/src/notes/saved-session.mjs)             |
| `@howaboua/pi-agent-comms/saved-session-index`                  | Saved-session index helpers                                                     | [`saved-session-index.mjs`](../pi/extensions/agent-comms/src/notes/saved-session-index.mjs) |
| `@howaboua/pi-codex-wire/agent-relationship`                    | Typed Codex parent linkage and cache affinity discovery for subagent extensions | [`agent-relationship.ts`](../pi/extensions/codex-wire/src/agent-relationship.ts)            |
| `@howaboua/pi-codex-conversion/agent-relationship`              | Backwards-compatible re-export of `@howaboua/pi-codex-wire/agent-relationship`  | [`agent-relationship.ts`](../pi/extensions/codex-conversion/src/agent-relationship.ts)      |
| `@howaboua/pi-codex-conversion/compaction`                      | Context projection and ordered provider-compaction preparation                  | [`compaction.ts`](../pi/extensions/codex-conversion/src/compaction.ts)                      |
| `@howaboua/pi-codex-conversion/code-mode`                       | Custom nested-tool registration                                                 | [`code-mode.ts`](../pi/extensions/codex-conversion/src/code-mode.ts)                        |
| `@howaboua/pi-codex-conversion/code-mode-hooks`                 | Nested-call preflight and completion                                            | [`code-mode-hooks.ts`](../pi/extensions/codex-conversion/src/code-mode-hooks.ts)            |
| `@howaboua/pi-codex-conversion/code-mode-preflight`             | Supported older preflight import                                                | [`code-mode-preflight.ts`](../pi/extensions/codex-conversion/src/code-mode-preflight.ts)    |
| `@howaboua/pi-codex-wire/developer-context`                     | Context briefings, toolkit discovery and provider preparation                   | [`developer-context.ts`](../pi/extensions/codex-wire/src/developer-context.ts)              |
| `@howaboua/pi-codex-conversion/developer-messages`              | Developer delivery, reminder annotation and context briefings                   | [`developer-messages.ts`](../pi/extensions/codex-conversion/src/developer-messages.ts)      |
| `@howaboua/pi-codex-conversion/apply-patch-display`             | Custom patch presentation                                                       | [`apply-patch-display.ts`](../pi/extensions/codex-conversion/src/apply-patch-display.ts)    |
| `pi-codex-conversion:background-shells:query:v1` / `changed:v1` | Read-only live running background shell count per native Pi session ID          | [`shell-lifecycle.ts`](../pi/extensions/codex-conversion/src/extension/shell-lifecycle.ts)  |
| `@howaboua/pi-codex-provider/compaction`                        | The same compaction and projection protocol without the toolkit                 | [`compaction.ts`](../pi/extensions/codex-provider/src/compaction.ts)                        |
| `@howaboua/pi-pulses/runner/v1`                                 | Source-only detached-worker protocol, not an npm import                         | [`integration.ts`](../pi/extensions/pulses/integration.ts)                                  |
| `@howaboua/pi-live-voice/tools`                                 | Register local voice tools (OpenAI Realtime, Grok and Gemini)                   | [`tools.ts`](../pi/extensions/live-voice/src/tools.ts)                                      |
| `@howaboua/pi-live-voice/realtime-voice`                        | Voice announcements                                                             | [`realtime-voice.ts`](../pi/extensions/live-voice/src/realtime-voice.ts)                    |
| `@howaboua/pi-live-voice/remote-app`                            | Register a browser miniapp                                                      | [`remote-app.ts`](../pi/extensions/live-voice/src/remote-app.ts)                            |
| `@howaboua/pi-live-voice/host-settings`                         | Read and change voice settings from outside Pi                                  | [`host-settings.ts`](../pi/extensions/live-voice/src/host-settings.ts)                      |
| `@howaboua/pi-shepherdr/worker-api`                             | Discover and run Shepherdr workers                                              | [`worker-api.ts`](../pi/extensions/shepherdr/worker-api.ts)                                 |
| `@howaboua/pi-live-voice/lan-service`                           | Request the session's LAN service                                               | [`lan-service.ts`](../pi/extensions/live-voice/src/lan-service.ts)                          |

The Pi Live Voice root also exports its local voice tool, remote-app, LAN-service and realtime-announcement helpers. PCC's root has additional [tool and tool-selection helpers](#additional-pcc-root-exports).

When a dependency is optional, load its integration module lazily and handle its absence. Do not treat an arbitrary import or delivery error as an absent dependency. Once a helper has accepted an operation, a later failure is not permission to silently repeat it through another route.

## Three identifiers to keep separate

| Identity         | Meaning                                                 | Owner                             |
| ---------------- | ------------------------------------------------------- | --------------------------------- |
| Pi session ID    | One persisted Pi session                                | Pi                                |
| Board binding    | Membership in a particular board and its owning archive | Board and your membership adapter |
| Context identity | A notes/history family and one agent path within it     | Notes context sharing             |

Board names and context names can differ for the same agent. Never derive one from the other. Keep the bindings returned by each subsystem.

A context window is not an agent identity. Notes can open another window while preserving the session's family membership. A new root session or fork must not inherit another live agent's identity merely because it shares a working directory.

Your transport owns the association between a trusted peer, its current Pi session and its saved binding. A model-provided path, process ID, route string or JSON object is not authentication.

## Board

### Discover the owner

Load Agent Comms normally. An integration calls `discoverBoard` during its own initialization. Discovery works in either extension load order and attaches once. It exposes the Board facade even when Board is disabled. Discovery, adapter attachment and settings reads do not activate the engine.

```ts
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  discoverBoard,
  type BoardRuntime,
} from "@howaboua/pi-agent-comms/runtime";
import type {
  BoardAdapter,
  BoardEnvelope,
} from "@howaboua/pi-agent-comms/integration";

// The caller implements and authenticates the transport behind adapter.
export function connectBoardHost(pi: ExtensionAPI, adapter: BoardAdapter) {
  let board: BoardRuntime | undefined;
  discoverBoard(pi, runtime => {
    runtime.attach(adapter);
    board = runtime;
  });

  return {
    receive(ctx: ExtensionContext, envelope: BoardEnvelope, signal?: AbortSignal) {
      if (!board) throw new Error("Board is not available in this session");
      return board.handle(ctx, envelope, signal);
    },
  };
}
```

Authenticate and admit the peer before calling `receive`. The TypeScript annotation is not runtime authorization.

`discoverBoard` returns no disposer. It removes its discovery listener on `session_shutdown`. `runtime.attach(adapter)` accepts one adapter and rejects a second. `acquireBoard(pi)` is also exported, but it is the Board extension's owner-creation function. Consumer extensions should discover the explicitly loaded owner instead of creating a competing one.

### Implement `BoardAdapter`

| Method                                             | Contract                                                                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `request(route, request, signal?)`                 | Return `Promise<unknown>` from an authenticated peer request. `route` is a host-owned string                             |
| `commitDirectory(own, directory, caller, request)` | Apply an admitted `board-register` or `board-unregister` and persist the resulting membership. Returns the host's result |
| `routeNotice(ctx, request, signal?)`               | Return `Promise<unknown>` after routing `board-notify` toward its target                                                 |
| `propagateEnabled(ctx, enabled)`                   | Return `Promise<void>` after forwarding the root's enablement change to children                                         |
| `briefing(member, population)`                     | Optional string guidance. `population` is `empty`, `populated` or `unavailable`                                          |

The runtime owns storage operations, settings, subscriptions, tool registration, request validation and current-turn notification checks. Your adapter owns member admission, transport and route persistence.

Use `runtime.execute(ctx, input, requestId)` for local Board operations. It returns a promise of the operation's result. `runtime.handle(ctx, envelope, signal?)` is the peer receiver. Preserve `requestId` when retrying the same operation. A lost response can follow a successful write, so do not retry a post with a fresh ID just to restore presentation.

### Bindings and envelopes

`BoardBinding` has `protocol: 1`, `boardId`, `rootSessionId`, `sessionId`, `agentName`, `ownerFolder`, `databasePath`, `enabled` and optional `upstream`. The IDs are UUID-shaped strings. Agent paths use `/root` and child segments. `upstream` is opaque to Board.

The integration module exports `BindingSchema`, `parseBinding`, `binding`, `members`, `children`, `saveBinding`, `saveMember`, `removeMember`, `saveChild` and `rootBoardSetting`. These operate on Pi-owned session entries. They do not authenticate a peer or create a process.

The [`BoardEnvelope` union](../pi/extensions/agent-comms/src/board/protocol.ts) contains these operations:

| Operation          | Fields beyond `operation`                            | Purpose                                                   |
| ------------------ | ---------------------------------------------------- | --------------------------------------------------------- |
| `board-bind`       | `binding`                                            | Adopt a fresh child's board membership                    |
| `board-register`   | `caller`, `member`                                   | Admit a member at the owner                               |
| `board-unregister` | `caller`, `member`                                   | Remove an admitted member                                 |
| `board-call`       | `caller`, `params`, `requestId`                      | Execute a Board tool operation                            |
| `board-catchup`    | `caller`, `seen`                                     | Retrieve updates not represented by the supplied seen IDs |
| `board-active`     | `caller`, `turnId`, optional `previousTurnId`        | Report a live turn or clear it with `turnId: null`        |
| `board-notify`     | `boardId`, `target`, `sessionId`, `turnId`, `notice` | Deliver an update to a particular live turn               |
| `board-enabled`    | `boardId`, `enabled`                                 | Propagate the root's board setting                        |

`notice` carries `message_id`, `channel_name`, `author`, `thread_id`, `created_at`, `text_preview`, `n_chars` and `truncated`. `isBoardEnvelope(value)` is a routing discriminator, not full validation. Pass admitted envelopes to `runtime.handle`, which validates them.

For a fresh child, prepare its parent-owned binding, launch Pi, wait for initialization, deliver `board-bind`, verify the returned child identity, register the member at the owner, then retain the route. Binding is allowed only before the first task and before an existing board binding. Resume uses the saved binding. Attachment of an already-used session is a separate host membership operation, not a retry of fresh-child binding.

### Delivery and persistence

Board notifications target a specific running turn. Route them without waking an idle agent. The runtime supplies catch-up at the next prepared turn. A discussion post is not a task assignment.

Archives live at `<owner folder>/.pi/agent-message-board.sqlite`. Existing `shepherdr-board-*` session-entry names are persisted format identifiers, not a requirement to install Shepherdr. Preserve them when reading existing sessions.

The browser viewer is read-only. It is not a membership, transport or posting API. A missing route must remain an explicit failure rather than opening another archive with a similar path.

The integration module also exports `registerContextBriefing`, `recordContextBriefing`, `contextBriefingWindow` and `hasContextRollover`. These support Board's durable guidance across context windows. Their signatures and persistence rules live in [`context-briefing.ts`](../pi/extensions/agent-comms/src/board/context-briefing.ts).

See the package's [host integration reference](../pi/extensions/agent-comms/INTEGRATION.md). Shepherdr's [`board` adapter](../pi/extensions/shepherdr/src/board) is a concrete consumer, not a module another orchestrator needs to import.

## Notes

### Standalone contract

Notes provides three Pi tools: `notes`, `history` and `new_context`. It manages checkpoint guidance, note freshness, window markers, rollover and its local response cache. Pi owns the transcript. Configure Notes with `/notes`.

Notes use virtual paths. Relative paths belong to the current agent. Cross-agent paths have the form `/<Pi-session-ID>/notes/<path>` and require an installed family-routing capability. `/root` remains an alias for the family root, not an arbitrary shared child.

New writes stay local. Local data is stored in `<Pi agent directory>/notes-compaction/notes.sqlite`; saved session snapshots support resume, forks and branch navigation. Do not use direct SQLite writes as an integration API.

`history` reads the selected Pi branch. A note window and a Pi branch are distinct objects.

Notes marks its empty native window checkpoint with `details["pi-notes-compaction/window-checkpoint"] === 1`. Its `firstKeptEntryId` is the committed window boundary; the checkpoint preserves the entries from that boundary onward rather than summarising them. Consumers may retain their prior state only when its required entries survive that cut.

### Discover Notes projection

The process-local `pi-notes-compaction:owner:v1` channel accepts `{ protocol: 1, reply(owner) }`. The reply is synchronous during event emission, not after an awaited operation. Discover during loading and again at `session_start`. Do not serialise callback objects into worker messages.

This optional contract exposes Notes projection to consumers such as Suggestions. It does not transfer tool registration or session authority. PCC consumes ordinary Pi context hooks instead. There is no PCC takeover bridge.

### Owner methods

`NotesOwner` requires `protocol: 1`, `owner: "pi-notes-compaction"` and these methods:

| Method                                       | Result and purpose                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `identity(ctx)`                              | `WindowIdentity` or `undefined`; first/current/previous window IDs and zero-based `windowNumber`                    |
| `projectMessages(messages, entries?)`        | The active-window `AgentMessage[]`; optional current-branch entries refresh projection before later lifecycle hooks |
| `projectBranch(entries)`                     | The corresponding projected `SessionEntry[]`                                                                        |
| `canBind(ctx, entries?)`                     | Optional boolean startup check for a host's family binding. With `entries`, classify only those child-owned records |
| `snapshotNotes(entries, agentName)`          | Optional plaintext note snapshot for that owner                                                                     |
| `executeShared(query, callId, ctx, signal?)` | Optional owner-side execution returning an `AgentToolResult<SharedNotesDetails>`                                    |

The first three methods are required. Optional methods must be checked before use. A fresh session can already contain startup UI metadata. That alone is not a user turn, but it is not permission to accept arbitrary custom entries or to rebind a used session.

For `projectMessages`, pass `ctx.sessionManager.getBranch()` when projection must reflect the current branch before the owner's lifecycle hooks run. Omitting it uses the owner's existing window state. The optional argument is backward-compatible, but older owners do not perform this early refresh.

For `canBind`, the optional `entries: readonly SessionEntry[]` argument excludes history through an explicitly asserted inherited fork boundary. Omission checks the full session. Older owners that ignore this argument reject inherited conversation history rather than silently adopting it.

### Compaction preparation

Extensions whose policy or context edits must precede Pi Codex Provider compaction can call `registerCompactionPreparation(pi, handler)` from either package's `compaction` export. The toolkit import remains supported. Use one import and register the returned `prepare` with Pi's `session_before_compact` hook too. The helper memoises by event, so the handler runs once in either extension load order. It returns `{ prepare, dispose }`. Dispose the registration on shutdown.

The handler uses Pi's ordinary compaction event and result, including cancellation. Notes uses this generic API to prepare its projected branch and apply its own rollover policy. It is not a Notes ownership hook or a substitute for normal turn preparation.

For context retirement without compaction, register an asynchronous consumer with `registerContextWindowPreparation(pi, handler)`. The context owner awaits `prepareContextWindow(pi, ctx)` before changing the outgoing window, then rechecks session validity. Registration returns an unsubscribe function. Pi Live Voice uses this boundary to finish configured realtime voice refresh before Notes starts the successor. Ordinary compaction already has its own refresh and must not invoke this boundary again.

### Context for isolated consumers

Both `compaction` exports provide `registerContextBranchProjection(pi, project)` and `projectContextBranch(pi, ctx, entries)`. The synchronous `project(entries, ctx)` callback returns a projected branch without changing saved entries. Registration returns an unsubscribe function for shutdown. Without a registered projector, the original branch is returned.

Use this read-only projection when an isolated consumer, such as voice summarisation, needs current context outside Pi's normal context hook. Notes supplies archived checkpoints, window cuts and handoff reads through this API. Projection does not run turn preparation or trigger compaction.

`trySummarizeNativeCompactionBranch(pi, request)` on the same export looks up the independent Pi Codex Provider. It returns `undefined` when the provider has not registered the summary service. Provider failures propagate.

### Local authority

Notes and history come from local Pi storage, shared family sessions or, when the user chose it, their own Agent Comms server. There is no lookup in a provider's archive.

The full provider adaptation contract is [PCC-INTEGRATION.md](../pi/extensions/agent-comms/PCC-INTEGRATION.md).

## Connecting an ordinary subagent extension through Notes

Notes' `context-sharing` API does not depend on Shepherdr. It supplies family identity and storage-aware execution. Your extension supplies authenticated routes and the actual agent lifecycle.

### Migrating from PCC's context-sharing API

PCC 4.0.5 removed `@howaboua/pi-codex-conversion/context-sharing`. Update integrations to use the independent services below. Shared notes and history use Agent Comms Notes. Older Notes releases used the same `context-sharing` suffix under `@howaboua/pi-notes-compaction`. Native parent linkage and cache affinity now require [Pi Codex Provider](../pi/extensions/codex-provider); the connector import remains in PCC.

| Previous API                                                    | Replacement                                                                               |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `connectCodexContextSharing(pi)`                                | `connectNotesContextSharing(pi)` from `@howaboua/pi-agent-comms/context-sharing`          |
| Shared-context types and family, routing and attachment methods | Import types and discover the service through Notes' `context-sharing` export             |
| `service.bindRelationship(ctx, relationship)`                   | `relationships.service.bind(ctx, relationship)` from `connectCodexAgentRelationships(pi)` |
| `service.cacheAffinityId(ctx)`                                  | `relationships.service.cacheAffinityId(ctx)`                                              |
| `CodexAgentRelationship` type                                   | Import from `@howaboua/pi-codex-conversion/agent-relationship`                            |

Discover each service independently and check availability before calling it. Notes' `bind` adopts a notes family. PCC's relationship `bind` establishes parent linkage or cache affinity. Neither replaces the other. Ordinary delegation needs neither service.

### Connect Notes

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { connectNotesContextSharing, type ContextRouter } from
  "@howaboua/pi-agent-comms/context-sharing";

// The host supplies its authenticated family router.
export function connectContextHost(pi: ExtensionAPI, router: ContextRouter) {
  let unregister: (() => void) | undefined;
  let connection: ReturnType<typeof connectNotesContextSharing> | undefined;
  const register = () => {
    const service = connection?.service;
    if (service && !unregister) unregister = service.registerRouter(router);
  };
  connection = connectNotesContextSharing(pi, register);
  register(); // Also handles synchronous discovery during connection creation.
  pi.on("session_shutdown", () => {
    unregister?.();
    connection?.dispose();
  });
  return connection;
}
```

Read `connection.service` at the point of use. It is optional and can become available after your extension loads or when Notes activates later. `connectNotesContextSharing(pi, onAvailable?)` invokes the optional callback on service availability. Register host routes then, not only at `session_start`. Discovery does not activate Notes, launch a child or grant sharing permission.

### Service reference

| Member                                               | Result or effect                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `protocol`                                           | `1`                                                                                   |
| `canCreateChild(ctx)`                                | Whether parental shared-context opt-in permits a new child                            |
| `describe(ctx)`                                      | `ContextAgentIdentity` or `undefined`                                                 |
| `verify(ctx)`                                        | Checks that the binding still holds                                                   |
| `createChild(ctx, { threadId, routing? })`           | A promise of `{ binding, adopt() }`; prepares a child identity                        |
| `bind(ctx, binding, options?)`                       | Adopts an explicit family binding before child work; returns its identity             |
| `execute(ctx, request, signal?)`                     | Executes an admitted request at the local session owner                               |
| `registerRouter(router)`                             | Installs one router and returns its unregister function                               |
| `inspectAttachment(ctx, standalone?)`                | Optional inspection/authentication for an existing idle owner                         |
| `retainAttachmentIdentity(ctx)`                      | Optional pinning of that owner's native identity                                      |
| `exportAttachmentNotes(ctx)`                         | Optional plaintext snapshot                                                           |
| `validateAttachmentNotes(snapshot, identity)`        | Optional validation against the intended owner                                        |
| `parseAttachmentNotes(entries, identity)`            | Optional conversion of verified saved-owner entries to a snapshot                     |
| `readAttachmentNotes(snapshot, params, annotation?)` | Optional read from a validated snapshot                                               |
| `registerSavedSessionLoader(loader)`                 | Optional reader for saved sessions on other machines; returns its unregister function |

The optional attachment methods vary with the installed provider. Check their presence before offering the capability. They support a host's alias/attachment workflow without pretending an existing session is a fresh child.

### Parent and worker relationships

`@howaboua/pi-codex-wire/agent-relationship` exports `connectCodexAgentRelationships(pi)` and `discoverCodexAgentRelationships(pi)` along with `CodexAgentRelationship` and `CodexAgentRelationshipService` so any subagent extension can integrate with typed imports without depending on PCC or Pi Codex Provider. (`@howaboua/pi-codex-conversion/agent-relationship` re-exports the same helpers for backwards compatibility.)

The optional live service is hosted by Pi Codex Provider and exposes `bind(ctx: ExtensionContext, relationship: unknown): CodexAgentRelationship` and `cacheAffinityId(ctx): string`. `CodexAgentRelationship` has optional `parentThreadId: string`, `subagentKind: string` and `cacheAffinityId: string` fields. At least one must be present. Values must be nonempty printable ASCII without spaces. Cache affinity is limited to 64 characters. A worker cannot name itself as its parent.

Check capability availability on the live child service before binding:

```ts
import { connectCodexAgentRelationships, type CodexAgentRelationship } from
  "@howaboua/pi-codex-wire/agent-relationship";

const relationship: CodexAgentRelationship = {
  parentThreadId: parentCtx.sessionManager.getSessionId(),
  subagentKind: "collab_spawn",
};
// After child startup, in its live owner, before submitting the first task:
const relationships = connectCodexAgentRelationships(childPi);
const childRelationships = relationships.service;
if (childRelationships) {
  const adopted = childRelationships.bind(childCtx, relationship);
  // Verify adopted against relationship before task delivery.
}
```

Your orchestrator supplies the trusted transport to that live child owner. This is a PCC service contract, not a public RPC endpoint. Shepherdr implements the transport and automatically binds fresh spawned workers before their first task when both participants expose the capability. It uses the immediate parent's native Pi session ID and `collab_spawn`, including for nested workers. Profiles selecting existing sessions do not create a new relationship.

Parent and worker retain distinct native Pi session IDs. Linkage does not merge their transcripts, grant notes access or require **Share subagent context**. Shared-note family IDs and agent paths remain a separate contract. Establishing a relationship requires an idle thread, not empty history. Fresh children, native forks and previously used unbound idle threads can all receive explicit linkage. The caller supplies the intended parent and root cache affinity. Repeating the same binding is idempotent; a conflicting binding fails. Resume preserves the relationship on the original native thread. A fork creates a new native thread and does not inherit it automatically.

Pi Codex Provider includes the relationship in supported Codex request metadata, including prewarm and native compaction. These fields identify linkage and classification, not shared storage or a promised backend quota policy. Targets without this service retain ordinary delegation.

An orchestrator can explicitly add `cacheAffinityId` to route selected workers with a shared `prompt_cache_key` and Responses `session-id`. The `cacheAffinityId(ctx)` relationship method returns the parent's effective affinity, falling back to its native Pi session ID. It works with shared notes disabled and can be read after the parent has started work. Shepherdr uses it for fresh workers, so roots and nested children use matching routing without rebinding active parents. Verify the returned binding includes the requested affinity, since older services may omit unsupported fields. Shepherdr accepts older targets' parent linkage with a warning that shared cache routing is unavailable. Native `thread-id`, request identity, sockets, cancellation and canonical history remain private to each worker. Attachments do not change cache routing. Sharing helps only matching prompt prefixes. Fresh workers do not inherit their parent's transcript, and different instructions, models or tools can reduce overlap.

### Forked children

External orchestrators bind relationships in forked children with `bind(ctx, relationship)` on the separate PCC relationship service, just as for fresh children. No fork assertion or Notes approval is needed for linkage or cache affinity.

Optional notes-family adoption remains restricted to children before their own first task. For inherited history, `bind` accepts exported `ContextFamilyBindingOptions`:

```ts
// Immediately after SessionManager.createBranchedSession() or forkFrom(),
// before child startup or task delivery. Capture from the resulting child,
// including any label entries regenerated by Pi.
const options = {
  fork: { lastInheritedEntryId: childSession.getEntries().at(-1)!.id },
};
// In the live child owner after startup:
childRelationships.bind(childCtx, relationship);
// Optional, using a separately prepared createChild() binding and routing:
await childService.bind(childCtx, binding, options);
```

The caller asserts all entries through this boundary are inherited history, not work performed by the child. Notes requires native `parentSession` header metadata and an existing entry boundary. It applies normal family startup checks to every later entry and rechecks admission after asynchronous authentication. These checks detect post-boundary work, not whether a trusted caller lied about the boundary. Never capture a new boundary from an already-used child to bypass family admission. Timestamp comparisons are not lineage proof. Empty forks use ordinary fresh-family binding without options.

Copied relationship, family and backend records remain immutable and are ignored when their native thread ID differs. Bind a new relationship and, if needed, a new child family identity through the live owner. Do not copy the parent's binding as the child's identity. Obtain cache affinity from the parent's live service, independently of Notes or sharing opt-in. The child retains its own execution, socket, cancellation and response-continuation state. No parent `previous_response_id` is transferred. Binding does not rewrite past prompts or tool records. Normal preparation supplies the child's identity on its next kickoff.

Shepherdr continues to launch fresh workers by default. This API does not add a fork argument to its agent tools. Older services may reject fork binding; keep that failure visible rather than retrying as a fresh session.

### Fresh-child lifecycle

Register a router in every participant that uses local session storage. The router receives `(ctx, request, signal?)` and returns `Promise<SharedContextResult | undefined>`. `undefined` delegates to another supported route. It must not conceal a missing member.

```mermaid
sequenceDiagram
    participant Parent as Parent orchestrator
    participant Service as Parent context service
    participant Child as Fresh Pi child
    Parent->>Service: canCreateChild(ctx)
    Parent->>Service: createChild(ctx, name and routing)
    Service-->>Parent: binding and adopt callback
    Parent->>Child: Launch and complete startup
    opt Board integration is active
        Parent->>Child: Bind Board and admit membership
    end
    Parent->>Child: Deliver context binding through trusted transport
    Child-->>Parent: Return adopted context identity
    Parent->>Parent: Verify returned identity and retain route
    Parent->>Service: adopt()
    Parent->>Child: Send first task through normal Pi input
```

`createChild` returns a preparation object. Send **its `binding` member**, not the whole object. `adopt()` belongs to the parent and runs only after successful child binding and verification. It rechecks the parent's identity before persisting family adoption.

For a local route, the host supplies `routing` and must have registered its router.

Wait for the actual extension startup and binding prerequisites. An empty message list alone does not prove readiness. Never append a child's identity into another process's JSONL. Bind through the live child service, before its first task. If startup fails, roll back only the process or container your launch owns and report the failure.

Board and context binding are separate transactions. If both are enabled, complete both before delivering the task. Keep their identities separately and clean up your own partial membership when a later step fails.

### Requests, results and snapshots

`ContextAgentIdentity` has `protocol: 1`, `sessionId` for the family, `threadId` for the current Pi session, `agentName`, optional `storage`, optional `accountScope`, optional `backendUrl` and optional host-owned `routing`. A `ContextAgentBinding` omits `threadId` and requires `storage`.

`SharedContextRequest` carries `sessionId`, `agentName`, `namespace: "notes" | "history"` and `params`.

`SharedContextResult` is an `AgentToolResult` whose details include `codexHistoryNotes`. Preserve content, details, errors and abort signals across transport.

`AttachmentNotesData` is a plaintext `NoteSnapshotData`. Validate its owner before using it.

Fresh-child sharing opt-in controls new children. It does not detach an already-adopted family when turned off. Resume retains identity. Forks get their own identity. Existing-agent attachment must preserve the original owner rather than rebind it under a new child path.

## Tools in cells

Register a normal Pi tool first. PCC can expose ordinary Pi extension and MCP tools automatically. Use the `code-mode` API when you need custom usage, activation, blocking, input conversion or result projection.

```ts
import type {
  ExtensionAPI,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  adaptToolForCodeMode,
  registerCodeModeExtensionTools,
} from "@howaboua/pi-codex-conversion/code-mode";

export function registerNestedExample(pi: ExtensionAPI, tool: ToolDefinition) {
  pi.registerTool(tool);
  const registration = registerCodeModeExtensionTools(pi, () => [
    adaptToolForCodeMode(tool, {
      usage: `await tools.${tool.name}(input)`,
      deferLoading: true,
    }),
  ]);
  pi.on("session_shutdown", () => registration.unregister());
}
```

This fragment assumes a tool name that is a JavaScript identifier. Use PCC's namespace support and documented translation for other names. A complete existing example is in [code-mode-extension](../pi/extensions/codex-conversion/examples/code-mode-extension).

`registerCodeModeExtensionTools(pi, provider, options?)` returns `refresh()` and `unregister()`. The provider receives an optional `ExtensionContext` and returns definitions. `options.isActive(ctx)` gates availability. Keep returning the definitions when inactive, then call `refresh()` when the gate changes. Activation is also sampled at preparation boundaries; do not rewrite the prompt midway through an active run.

`adaptToolForCodeMode(tool, options)` accepts:

| Option                | Effect                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `usage`               | Concise callable contract, required unless `discovery: "empty"` supplies the default empty discovery call                             |
| `discovery: "empty"`  | List the tool's capability without a call signature; an empty call must return usage without performing an operation                  |
| `blocking`            | Boolean or input predicate for a call that must hold the turn                                                                         |
| `deferLoading`        | Keep startup small and expose the contract through discovery                                                                          |
| `kind`                | `function` or `freeform`                                                                                                              |
| `prepareInput(input)` | Required for freeform input; maps it to normal parameters                                                                             |
| `promptMetadata`      | Translate Pi snippets and guidelines by default; only guidelines accompany the callable contract in the standing nested-tool guidance |
| `toolName`            | Explicit Code Mode tool identity/namespace                                                                                            |
| `resultValue(result)` | Custom JavaScript result projection                                                                                                   |

For an empty-call discovery tool, use `adaptToolForCodeMode(tool, { discovery: "empty", deferLoading: true })`. Omitting `usage` generates its no-argument discovery call, and structured callers pass `{}`. This is an explicit contract, not inferred behaviour: the tool must accept empty input and return usage instead of executing its task. The option does not implement discovery for you. Ordinary operation tools retain their explicit `usage` signatures.

Nested tools remain callable through `tools` and discoverable through `ALL_TOOLS`, which retains descriptions, snippets and schemas for on-demand help. They are not necessarily separate provider JSON schemas. Do not infer that prompt guidance survived merely because a callable exists.

`new_context` remains a sequential model-only tool. Never put it under an `exec` cell or a nested-tool wrapper.

PCC Notebook is `.pi/notebook.ts` and `.pi/notebook.json` in the project. Read or edit them as ordinary files. They are not an inter-agent transport API.

### Observe and guard nested calls

Pi's ordinary tool events see outer `exec` and `wait` calls and any nested calls dispatched through Pi's `ctx.executeTool()`. Nested Pi events carry `parentToolCallId`, which can name a later `wait` call rather than the original `exec`.

PCC's native tools inside cells use Pi's live callable loadout. Its nested catalogue describes the tools Pi can call, not the decisions of runtime `tool_call` guards. A guard can still veto a listed tool, and Pi rejects a stale tool name if it is no longer callable. This is tool admission, not a JavaScript or OS sandbox.

PCC-native nested calls run PCC preflight before Pi dispatch and report PCC completion afterwards. Custom Code tools that do not use Pi dispatch still use PCC hooks. Ordinary Pi-bridged tools use Pi events instead. A Pi-dispatched call already in progress can delay an outer yield until it settles, so Pi can record the result on its parent call.

`registerCodeModeToolPreflight(pi, handler)` and `registerCodeModeToolCompletion(pi, handler)` each return `{ available, dispose() }`. They discover the broker in either load order and dispose on shutdown. The older `code-mode-preflight` subpath remains supported. An older broker may support preflight without completion.

Both callbacks receive `toolName`, `input`, `toolCallId`, optional `originalExecCallId`, `cwd`, `extensionContext` and `signal`. PCC-native calls supply prepared arguments. Preflight can return `{ block: true, reason }` or allow execution by returning nothing or `{ block: false }`.

`dispatchViaPi: true` marks PCC calls that also go through Pi admission. If you enforce the same policy in both hooks, let your Pi `tool_call` handler decide these marked calls so it reviews the action once.

### Background shell activity

PCC publishes live running background shell counts per native Pi session ID over `pi.events` with no package import required:

- **Query current count (synchronous):** emit `pi-codex-conversion:background-shells:query:v1` with `{ protocol: 1, sessionId, reply(runningCount) }`. No reply means PCC is not loaded (treat as `0`).
- **Subscribe to count changes:** listen on `pi-codex-conversion:background-shells:changed:v1` for `{ protocol: 1, sessionId, runningCount }`. Fires only when `runningCount` changes (start, exit, termination, or shutdown), never on shell output chunks.

Only live running background shells (`exposed && exitCode == null && delivery !== "silent"`) are counted. Completed shells retained for result collection are excluded. On `session_shutdown`, PCC emits `runningCount: 0` for any session that still had running shells.

Completion adds `status: "success"` and `result`, or `status: "error"`, `phase: "preflight" | "execution"`, `error` and `result`. The result is the captured full Pi result when available, otherwise the returned value. An error can follow partial side effects.

Completion observes; it cannot rewrite the result or enlarge agent-visible output. Subscribers receive independent structured clones in registration order and are awaited even after cancellation. Keep handlers bounded. Subscriber failures are reported without changing the tool outcome.

## Developer messages and context briefings

For briefings alone, import `registerCodexContextBriefing` and `hasCodexContextBriefingHost` from `@howaboua/pi-codex-wire/developer-context`. This needs no Pi Codex Conversion installation. A host must still be active to record briefings.

`@howaboua/pi-codex-conversion/developer-messages` exports the same briefing helpers alongside its delivery functions:

| Function                                                    | Contract                                                                                                                    |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `sendCodexDeveloperMessage(pi, content, options?)`          | Accepts persistent developer content for delivery or throws                                                                 |
| `trySendCodexDeveloperMessage(pi, content, options?)`       | Returns `true` when accepted, or `false` only when delivery capability is unavailable. Delivery failures throw              |
| `trySendCodexDeveloperCustomMessage(pi, message, options?)` | Same distinction while preserving the caller's custom renderer/details                                                      |
| `registerCodexDeveloperMessageBroker(pi, isActive)`         | Registers a delivery host when neither Codex extension is installed, or an admission policy when one is. Returns a disposer |
| `withCodexDeveloperMessageDetails(message)`                 | Return a copy with PCC developer-message metadata. Requires object-valued `details`. Does not send or start a turn          |
| `registerCodexContextBriefing(pi, handler)`                 | Registers an admission-time briefing callback; returns an unsubscribe function                                              |
| `hasCodexContextBriefingHost(pi)`                           | Checks whether briefing projection is available                                                                             |

Message options are optional `deliverAs: "steer" | "followUp" | "nextTurn"` and `triggerTurn`. `nextTurn` queues context without starting a turn, even if `triggerTurn` is true. An accepted message may still be waiting for preparation. Acceptance does not acknowledge task execution, and a preparation failure can leave the message pending rather than unsent.

PCC 4.0 removed `tryStartCodexPreparedIdlePrompt`, `tryStartCodexPreparedIdleKickoff` and `updateCodexPreparedIdleKickoff`. Use Pi's `pi.sendUserMessage(content, options?)` for a user task, or `pi.sendMessage(message, { triggerTurn: true })` for a custom-message kickoff. Pi runs `before_agent_start` for new user-message runs and idle custom kickoffs. Custom kickoffs skip `input` hooks, and steering into an existing run does not start a new preparation cycle. Finish any tree navigation before starting the run, since preparation already counts as busy.

The PCC delivery helpers require a compatible Responses route. Pi Codex Conversion handles delivery when active on that route without Pi Codex Provider. With both installed, the provider handles delivery once. When the capability is unavailable, callers can use ordinary Pi custom-message delivery. Its `display` flag controls UI visibility, not provider role.

A custom message supplies `customType`, nonempty `content`, `display` and optional plain-object `details`. PCC reserves the `@howaboua/pi-codex-conversion/developer-message` details key. Do not fall back after a delivery failure and risk sending the same task twice.

A `CodexContextBriefing` is `{ protocol: 1, id, owner, key, content }`, persisted with `pi.appendEntry(CODEX_CONTEXT_BRIEFING_TYPE, briefing)`. IDs and content are immutable. The handler receives `(ctx, windowId, messages?)` at inference admission. Use selected context to decide what is already present; do not edit earlier messages or the static system prompt to refresh guidance.

## Shepherdr workers

The public [`WorkerService`](../pi/extensions/shepherdr/worker-api.ts) contract is exported from `@howaboua/pi-shepherdr/worker-api`. Discover it synchronously through `@howaboua/pi-shepherdr/workers/v1/request`, emitting `{ protocol: "@howaboua/pi-shepherdr/workers/v1", accept(service) }`. No answer means unavailable. Use a type-only import when Shepherdr is optional, and discover again after reload.

The service exposes `protocol`, a provider `id` and these methods:

| Method                          | Contract                                                             |
| ------------------------------- | -------------------------------------------------------------------- |
| `isWorker(ctx)`                 | Generic worker role, including saved worker sessions                 |
| `start(ctx, input)`             | `Promise<WorkerStatus>` confirming admission, never task completion  |
| `inspect(ctx, scope, workerId)` | `Promise<WorkerStatus>` reporting the owned worker's current state   |
| `subscribe(listener)`           | Subscribe to worker-state changes and return an unsubscribe function |

`WorkerStart` requires nonempty `scope`, `key`, `requestId`, `title`, `prompt` and absolute `cwd`. It accepts an optional receipt `workerId` and `lifetime: "parent" | "detached"`, defaulting to `parent`. Each caller chooses a stable scope and worker key. Existing workers retain their lifetime and working directory. Repeating the latest acknowledged request ID inspects that request without resending it. `WorkerStatus` contains an opaque `workerId` and `state: "working" | "idle" | "closed"`.

Start and inspect require the caller's active TUI session after resource discovery. Ownership follows its selected native branch and scope. Callers own scheduling and controller eligibility. A rejected start remains uncertain unless its error carries `dispatched: false`. Never retry an uncertain rejection, even with the same request ID. Inspection does not clear an uncertain admission. Workers use normal Shepherdr final-result delivery, waking the controller through ordinary kickoff preparation.

### Pulses consumer

[Pulses](../pi/extensions/pulses/README.md) is private and source-only. Its [`connectPulseRunner(pi)`](../pi/extensions/pulses/integration.ts) adapts this generic service. Pulses maps task and run IDs to worker keys and request IDs, chooses detached lifetime, and schedules only in non-worker TUI sessions. These policies belong to Pulses, not Shepherdr. Without a compatible service, Pulses retains definition authoring but cannot execute work. Old runner receipts require explicit manual recovery rather than automatic replay.

## Voice and browser integrations

### Local voice tools

`registerVoiceTool(pi, definition)` from `@howaboua/pi-live-voice/tools` (or the `@howaboua/pi-live-voice` root) accepts `name`, `description`, an `@earendil-works/pi-schema` `parameters` schema, optional `providers?: ("openai" | "grok" | "gemini")[]`, and `execute(args, { signal, ctx, callId })`. It returns an unsubscribe function. Arguments are schema-validated before execution. Return JSON-compatible data or a promise of it.

These tools belong to the realtime voice model (OpenAI Realtime, Grok or Gemini), not Pi's working-model tool list. Registration grants neither authorization nor approval UI. Preserve the approvals your action requires. Interruption of speech does not undo a started operation; cooperate with the shutdown signal.

Definitions are collected once at call start. Reloads or registration changes apply to the next call. Duplicate and reserved names fail collection. Reserved are `send_task`, `end_call` and `web_search` for OpenAI Realtime, `send_task`, `end_the_call`, `stay_quiet` and `work_landed` for Grok, and `send_task` and `end_the_call` for Gemini. A local `web_search` can't coexist with Grok's own.

See [local voice tools](../pi/extensions/live-voice/docs/tools.md) for the exact schema and cancellation contract and its small clock example.

### Realtime announcements

Import `reportRealtimeVoicePrompt` from `@howaboua/pi-live-voice/realtime-voice` or the `@howaboua/pi-live-voice` root. Call it with `{ id, active, prompt }`. `parseRealtimeVoicePrompt(value)` validates a report without emitting it and returns `undefined` for invalid input. The reporting helper throws for invalid reports. IDs are limited to 160 characters and prompts to 8 KiB. The underlying Pi event channel retains its persisted name `@howaboua/pi-codex-conversion/realtime-voice-prompt/v1`.

For an ongoing state, emit `active: true` at the start and `active: false` at the end. A one-off announcement emits both immediately. This asks an active voice session to speak; it does not create a voice call or substitute for a work assignment.

### Browser remote apps

`registerVoiceRemoteApp(pi, provider)` (also exported as `registerGippityRemoteApp`) is exported by the `@howaboua/pi-live-voice` root and `remote-app` subpath. A provider has:

```ts
import type { GippityRemoteAppUpdate } from
  "@howaboua/pi-live-voice/remote-app";

interface RemoteAppProvider {
  id: string;
  root: string;
  snapshot(): unknown;
  subscribe(listener: (update: GippityRemoteAppUpdate) => void): () => void;
}
```

`root` is an absolute static-app directory. An update is either `{ state }` or `{ event, data }`. State/events must be bounded JSON values. App IDs follow the exported implementation's lowercase identifier rules; message payloads are limited to 64 KiB. Registration returns `{ available, dispose() }` and handles load order over the retained `@howaboua/pi-gippity-control/remote-app/v1` protocol.

Pi Live Voice supports one active miniapp provider per session. Registering another replaces the previous provider and unsubscribes it; registrations do not accumulate independent apps.

Pi Live Voice serves the app at `/_gippity/apps/<id>/` alongside the hosted `/_gippity/client.js` (`window.GippityRemote`) mini-SDK. State snapshots are replayed to reconnecting browsers; events are transient. Use the existing remote mini-SDK and server. Do not add a parallel web server to publish the same app.

`ensureVoiceLan(pi, ctx)` (also exported as `ensureGippityLan`) from `@howaboua/pi-live-voice/lan-service` returns `Promise<{ running, urls }>` or throws if the service cannot provide a display URL. It requests the session-owned LAN service and is not merely a status read. [Pi Pet](../pi/extensions/pet) is an existing consumer of these APIs.

## Web search

Other extensions can discover optional search and navigation through Pi's event bus on each call:

```ts
let service: CodexWebRunService | undefined;
pi.events.emit("@howaboua/pi-codex-web-run.service/v1", {
	use(candidate: CodexWebRunService) {
		service = candidate;
	},
});
if (!service)
	throw new Error("Web search is unavailable. Install pi-codex-web-run.");
const result = await service.run(
	ctx,
	{ search_query: [{ q: "Pi extensions" }] },
	signal,
);
```

`CodexWebRunService` is a type export from this package. Discovery is synchronous and works in either extension load order after initialisation. It does not check account access or start a request.

`run` accepts the existing `web_run` arguments, including `open`, `click` and `find`. It returns `{ text, details }` with the same source URLs and reusable result references as the tool. It uses the tool's configured provider and existing login without switching accounts. Errors reject the promise. Pass an `AbortSignal` to cancel work. Session shutdown cancels outstanding requests and invalidates retained service handles.

Results go only to the caller. The API does not add messages to Pi's conversation or change the model's tools.

## Patch presentation and root helpers

`registerApplyPatchDisplay(pi, { customType, render })` from PCC's `apply-patch-display` subpath installs an entry renderer and requests patch-display delivery to that custom type. The registration exposes `available` and `dispose()` and cleans up on shutdown.

`ApplyPatchDisplayData` contains `toolCallId`, `input`, optional `details`, `content` and `error`, plus `isError` and `source: "direct" | "nested"`. This is presentation, not permission to execute a patch or change its result.

### Additional PCC root exports

The [root declaration](../pi/extensions/codex-conversion/types/index.d.ts) also exports:

| Function                                                           | Purpose                                         |
| ------------------------------------------------------------------ | ----------------------------------------------- |
| `getCodexSkillPaths(cwd, home?)`                                   | Resolve the adapter's skill paths               |
| `mergeAdapterTools(activeTools, adapterTools, adapterOwnedTools?)` | Compose active and adapter tool selections      |
| `restoreTools(previousTools, activeTools, adapterOwnedTools?)`     | Restore tool selection around adapter ownership |
| `stripAdapterTools(toolNames, adapterOwnedTools?)`                 | Remove adapter-owned selections                 |
| `createApplyPatchTool(options?)`                                   | Create a Pi patch-tool definition               |
| `isApplyPatchToolDetails(value)`                                   | Recognise structured patch details              |
| `registerApplyPatchResultEvent(pi)`                                | Register patch result-state integration         |

`ApplyPatchToolOptions` includes `promptSnippet`, `showDiffWhenCollapsed`, `renderCall` and `renderResult`. Associated result/render types are exported from the root. Prefer the display API when you only need presentation changes. Do not register a second `apply_patch` tool over an existing owner.

## Pi Roam plugins

Roam plugins find each other through registries: one plugin declares a named list, others contribute to it. Nothing breaks when the other plugin isn't installed. Read Pi Roam's own plugin guide first. This covers what ours add.

| Registry              | Contribute it to                                    | Where                                                                     |
| --------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| `ContextMenuActions`  | Offer actions on right-click in Roam                | `@howaboua/pi-roam-ui-tweaks/contract`                                    |
| `VoiceTools`          | Give the voice assistant functions of its own       | `@howaboua/pi-roam-live-voice/contract`                                   |
| `VoicePersonas`       | Say who answers calls in a chat                     | `@howaboua/pi-roam-live-voice/contract`                                   |
| `VoiceRing`           | Read it on the page to open a chat and call it      | [`ring.ts`](../roam/plugins/live-voice/ui/ring.ts)                        |
| `VoicePrompts`        | Hear when Ask is waiting for someone                | `@howaboua/pi-roam-ask/contract`                                          |
| `PccToolPresentation` | Rename or hide your tool in PCC's cells             | `@howaboua/pi-roam-codex-conversion/contract`                             |
| `PccShellChecks`      | Check shell commands an agent runs from cells       | `@howaboua/pi-roam-codex-conversion/contract`                             |
| `Recordings`          | Let GPT-6.3 Astra hear recordings your plugin keeps | [`recordings.ts`](../roam/plugins/codex-provider/responses/recordings.ts) |

`VoiceRing` and `Recordings` have no npm export. Declare those registries with the same plugin id, name and version. For optional integrations, leave the other plugin out of `requires`.

### Right-click actions

Contribute an array of [`ContextMenuAction`](../roam/plugins/ui-tweaks/contract.ts) items to `ContextMenuActions` from your web facet. Leave UI Tweaks out of `requires`. Give each item a plugin-scoped `id`, a translated `title` and an `order` (lower first, then by ID). The `icon` is optional.

`appliesTo(target)` checks the clicked element synchronously. Use `target.closest(...)` to recognise your own content. A pick calls `run(target)` with the same element and handles its result like a Roam command. Check permissions and current state when the action runs. Roam's menus take priority. Text selections, code blocks in chats and links have their own menus. Those menus, editors and media skip plugin actions. Shift + right-click leaves the browser menu available.

### Persistent

Both `@howaboua/pi-roam-codex-conversion/contract` and `@howaboua/pi-roam-codex-provider/contract` export their own `PersistentMode`. Hold it on the session worker as the caller, with `{ session, conversation }`. Follow `status` with Read. Use the one offering `on` or `off`: PCC when it owns Persistent, otherwise the Codex provider on a supported model.

`hidden` is no offer, including while loading. `paused` is a saved selection that isn't active. With Send, `select({ enabled }, ctx)` can turn a paused selection off. It returns `false` for a busy or no longer current main, or when enabling isn't offered. The choice follows the session's main conversation. It doesn't set the thinking level.

### Codex Fast mode

`@howaboua/pi-roam-codex-provider/contract` exports `FastModeKind`. Read `rules` from the nearest visible Thing. For a session-only change, use the Thing **in that session**. If it has none, make one with `{ rules }` copied from the inherited Thing, as **Override here** does. Editing the inherited Thing would change it for other sessions too.

```ts
const policy = await ctx.get(FastModeKind.contract, { workspace: session, thing });
const edit = withTicks(policy, "edit");
if (edit) await edit.setFast({ provider, family: "astra", tier: "priority" }, ctx);
```

Call as the person editing the policy. Each rule needs Edit on the matching Howaboua Codex subscription (`provider` is its Thing ID). `setFast` changes one family, or every family with `all`, and returns the saved rules. Use `off`, `priority` or `ultrafast`. Send `null` to remove a rule, even for an account that’s gone. Missing rules follow the account, not a second policy. GPT-6.3 Astra uses Priority for Ultrafast.

The session worker needs Use on both Things. Each generation reads the current choice before preparing its request. A change can affect the next request in the same turn, never one already sent. API and custom routes, cache refreshes and compaction keep their existing settings.

### Voice tools

They run in the session's worker, without asking the agent. OpenAI Realtime, Grok and Gemini calls can use them. Codex Live and GPT Live take no functions.

```ts
import { voiceTool, VoiceTools } from "@howaboua/pi-roam-live-voice/contract";

contribute(host, myPlugin.id("voice-tools"), (part) => {
	part.contribute(VoiceTools, [
		voiceTool({
			name: "clock",
			description: "The time in a zone, such as Europe/London",
			parameters: obj({ zone: str() }),
			execute: ({ zone }) =>
				new Date().toLocaleTimeString("en-GB", { timeZone: zone }),
		}),
	]);
});
```

`execute` also gets the session, conversation, person and a `signal` that ends with the call. Set `providers` to offer a tool on some providers only. Changes apply to the next call. Reserved names are the same as [in the terminal](#local-voice-tools), and `web_search` is reserved for Grok too.

### Waiting questions

Contribute a `VoicePromptListener` to `VoicePrompts`. It gets `{ id, active, prompt }` when a blocking question or handoff opens, and again with `active: false` when it clears. It never gets the question or the answers. Questions the agent doesn't wait for stay silent, and nothing is repeated after a restart.

### Tools in PCC's cells

Register your tool with Roam as usual. PCC picks it up by itself. To change how it appears:

```ts
import { PccToolPresentation } from "@howaboua/pi-roam-codex-conversion/contract";

contribute(host, catalogPlugin.id("pcc-tools"), (part) => {
	part.contribute(PccToolPresentation, {
		[SEARCH_TOOL]: { alias: "search_catalog", exposure: "direct" },
	});
});
```

- `alias` asks for a short name. PCC settles clashes and keeps using the real registration for permissions.
- `exposure` is `direct` (in the prompt), `deferred` (found when needed) or `hidden`.

This can't add a tool or switch one on that the session doesn't have.

### Shell checks

Import `PccShellChecks` from `@howaboua/pi-roam-codex-conversion/contract` and contribute from the session worker.

Roam's tool hooks don't see commands that run inside a cell. A `ShellCheck` names a tool of yours that PCC calls first, with the command as the agent wrote it. An error from it stops the command. [Guardian](../roam/plugins/guardian) works this way.

### Search from a tool

With Codex Web Run on, another tool can call `await api.executeTool("howaboua__web__settings__run", args, context)`. Check `isError` before you read `structuredOutput`, and pass the caller's context so it can be cancelled.

### Changing a kind you shipped

Roam itself holds model provider kinds, not only your worker. If you edit one in place, every open chat loses its models until Roam restarts. Make the next version with `Kind.evolve()` and map older holders with `accepts`. Then test it: open a chat, run `pi-roam apply` and send another message.

## Compatibility and failure handling

Use package versions to select a supported import surface and protocol versions to select a compatible event contract. A `protocol: 1` value is not a guarantee that every optional capability exists. Inspect the returned service and the capability you need.

| Situation                                | Integration behavior                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Optional owner is absent                 | Keep unrelated features available. Do not create a hidden replacement owner                     |
| Another adapter or Notes owner answers   | Treat it as an ownership conflict, not a load-order preference                                  |
| Child has already received a task        | Reject fresh binding. Use an explicit existing-session attachment workflow if supported         |
| Fresh child contains startup UI metadata | Let the owning freshness check classify it. Do not infer a conversation from every custom entry |
| Route or owner is missing                | Return an explicit unavailable result. Do not guess another session or archive                  |
| Write response is lost                   | Preserve invocation identity and inspect state before retrying a mutation                       |
| Account/backend does not match           | Keep the access failure visible. Do not send protected data through another provider            |
| A hook observes an error                 | Preserve the original error and any partial-side-effect information                             |
| Session is reloaded or shut down         | Dispose owned registrations, routes and listeners according to their contracts                  |

Persist only the owning subsystem's documented data. Process-local callback objects are not JSONL records. Another session's path is not permission to edit its file.

The public integration surface does not currently include a general Shepherdr SDK, arbitrary-agent auto-discovery for Board/Notes, or a generic voice-handoff API for third-party orchestrators. Do not infer those promises from wildcard imports or private consumer code.

## Agent tools and user controls

These APIs are for extension code. Agents call tools; users operate commands and panels. Do not turn user slash commands into a second agent API.

For Board and Notes tool operation names, call their help entry points. For ChatGPT Sites' changing service schema, use `sites_documentation` rather than copying it into an integration. Other installable packages, including Ask, Browser, web search, image generation, skills, charts and Sandbox, document their user/tool surface in their package READMEs. A package exposing its extension entrypoint alone is not offering a generic programmatic client.

Use the [package catalog](./pi.md#extensions) for those surfaces and the linked TypeScript contracts above when implementing an extension adapter.
