---
"@howaboua/pi-roam-routines": minor
---

**FEATURES**

- With Feed installed, routines and routine scripts can publish directly to Feed without waking the agent. If a script can’t publish to Feed, you get a short notice in chat. The routine keeps its schedule.
- Pi owners can open **Routines** at the top of the sidebar to check the latest results, pause a routine or jump to its chat. Thanks @apoapostolov!
- Routines can run on events (`on <pattern>`, such as `on github:owner/repo#42`) with event payloads passed to scripts, and can publish interactive Feed cards and links directly via Feed.
- Sharing a place with Routines enabled now shows a reminder on the Share screen.

**CHANGES**

- A routine can now reach an agent working in the same chat at its next step. If the agent is answering another chat, the routine waits so its result stays in the right place.
- Failed runs no longer trigger extra retries or pause the routine. The agent gets an alert only for the first failure in a row. A successful run, resuming the routine or saving it again resets the count. One-time routines still end after their scheduled run.

**FIXES**

- Events waiting for a routine to finish now survive a restart or plugin reload.
- If you edit a routine while it’s running, the old run can no longer overwrite the memory you saved.
- An agent working on a Persistent task can now handle a routine in the same chat without ending its turn.
- The script guide distinguishes posting in chat from optional Feed delivery.
- A routine waiting in your Inbox can’t change under you. Pending and declined suggestions can no longer run on a schedule or through **Run now**.
- If a saved script loses access to its original Code Mode, the routine tells you how to restore it. A script error during setup no longer risks running the script twice.
- The **Agents in here can change this** setting now lets Admin agents inspect and change Routines tool switches.
