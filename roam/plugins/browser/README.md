# Browser

Browse together with your agents. The Browser pane opens beside the chat when an agent starts browsing, without taking the focus from what you’re typing. Close it and it stays closed until an agent next comes to the browser. You can also open **Browser** from the session’s + menu.

Each tab says whose browser it’s in:

- **Agent’s browser** belongs to your agents. It keeps its own logins, runs without a window and is shared by every session on that machine.
- **Private** starts empty and is forgotten when its last tab closes.
- **Personal browser** is the everyday Chromium on that machine, with its owner’s logins. Agents use it when asked or when a task needs a login.

Agents use their own browser unless there’s a reason not to. Select **+** to open a tab in any of the three, on any machine in the session. Tabs come back after Roam restarts, as long as the browser is still running.

The pane follows the agent until you pick another tab. Select the agent’s tab to follow it again. The page glows while an agent is there, and each agent has a cursor with its name and what it’s doing. The pane also shows tabs you opened and existing tabs the agent uses. Listing or searching tabs doesn’t add them.

Use the page or choose **Take control** to keep the agent out of that tab. If you only used the page, the agent gets it back after two minutes without input. After **Take control**, it stays yours until you choose **Return control**. Closing the pane releases your tabs after about 30 seconds. An exclamation mark flags a tab where the agent needs your help. Choose **Done, hand back** and the agent carries on.

When a page asks something, such as “Are you sure?”, the question appears at the top of the pane. Nothing else on that page works until someone answers. Agents answer the ones they cause: they close alerts, dismiss everything else and find out what it said. To accept one, an agent has to repeat the action with `accept_dialog`. If you leave a question open, the agent’s next action in that tab dismisses it.

The page fits the pane without resizing the desktop window. When several people watch the same tab, the first pane with control permission sets the page size. Other panes show the whole page at that size, scaled to fit. Closing the last pane with control permission restores the tab’s normal size.

Call `browser({})` to list actions and available machines. Pass a machine ID or unique name as `host`, for example `browser({action:"tabs", host:"workstation"})`. Omit it when only one machine is available. For independent actions, use a batch such as `browser({tabs:[{}], open:[{ref_id:"…"}]})`. A failed batch stops at the first error; check completed actions before retrying.

The browser machine is independent of where code runs. Roam handles SSH and permissions. The selected machine needs Node 22.4 or later on PATH and Chromium or Chrome. There’s no fallback to another machine’s browser. `start` opens the profile’s browser if needed. `stop` clears element IDs without closing tabs. Each agent operation disconnects when it finishes.

The session agent needs Work on the machine. Watching requires Read on both session and machine. Taking control requires session Send and machine Use. Only one person can control a given tab at a time within the session.

Pass `profile` as `agent` (the default), `private` or `user` with `tabs`, `start` or an `open` that has a URL. Other actions use the browser their tab is in. The agent’s browser closes after 10 minutes without tabs or a day without changes. Some sites refuse logins there; use the personal browser for those.

Use `tabs` to list session tabs and popups opened by this conversation’s tabs. Supply a specific `query` to search by title or URL across the profile’s browser. Listings exclude `chrome://` pages. A unique prefix of a session tab ID or a tab ID returned to this conversation works as a `ref_id`.

Use `open` with an HTTP(S) URL or `about:blank` to create a tab in the background. Pass its `ref_id` to `open` for an accessibility snapshot, `find` to search it, `show` to bring the tab forward, or `close` to close it. Ownership identifies tabs opened by this conversation or their descendants, not permission to close someone else’s tab.

For help on a session tab, call `browser({action:"request_input", ref_id:"…"})` separately, explain in chat what the person should do and end the turn. The agent gets a message when the tab is handed back.

`open` returns the page as text. Elements the agent can use start with their number, such as `[4] button Pay now`, and embedded frames appear in place. A number stays with its element until the element leaves the page. Pass it as `id` to `click`, `fill`, `type`, `hover`, `scroll`, `upload`, `html` or `screenshot`. Actions return the lines that are new or different, so the agent rarely has to read the page again. `upload` takes absolute paths on the browser’s machine.

Use `press` for shortcuts and `wait` for a selector, text or a URL change, or for one to go away with `gone: true`. `navigate` takes a `url`, or `go` with `back`, `forward` or `reload`. `evaluate` runs JavaScript, and `network` reads the document’s resource timings.

Continue snapshots with `next_lineno` and tab lists with `next_offset`. For oversized results, call `read_result` with the returned handle and next offset, join the JSON chunks, then call `discard_result`. The worker keeps up to 8 MB per conversation and browser machine. Restarting it, disabling Browser or changing how your browser is opened clears handles and element IDs.

Use `load_all` to click a selector repeatedly until it disappears, or `raw` for a CDP method on the tab. Screenshots bring the tab to the foreground and return a JPEG image rather than a path on the machine.

## Settings

- **Let agents browse**: turns the agent tools on or off.
- **Share your own browser**: lets agents use the browser where you’re logged in.
- **Control address**: where your own browser accepts control on each device (default `http://127.0.0.1:9222`). Start it with `--remote-debugging-port=9222`.
- **Open it with**: optional command that opens your browser when it’s closed. The agent’s browser uses the same command, or finds an installed Chromium or Chrome when this is empty.
- **Profile folder**: optional Chromium `--profile-directory` name used when opening your browser.
