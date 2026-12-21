# Browser

Open **Browser** from the session’s + menu. It connects to the agent’s machine or, if only one machine is available, to that machine. Otherwise, choose a machine. If the agent has no tab and you have control permission, Browser opens a blank tab without pausing the agent. Reopening the pane reuses your unused blank tab. Other Chromium tabs stay out of the pane unless the agent uses one.

Browser follows the agent’s tab. A glow around the page and a cursor with a spark near the edge show when the agent navigates or reads. When the agent uses the mouse, the cursor moves to the actual target. Interacting with the page or switching tabs takes control and pauses the agent’s access to that browser. Return control to let the agent continue.

The page fits the pane without resizing the desktop window. When several people watch the same tab, the first pane with control permission sets the page size. Other panes show the whole page at that size, scaled to fit. Closing the last pane with control permission restores the tab’s normal size.

Call `browser({})` to list actions and available machines. Pass a machine ID or unique name as `host`, for example `browser({action:"tabs", host:"workstation"})`. Omit it when only one machine is available. For independent actions, use a batch such as `browser({tabs:[{}], open:[{ref_id:"…"}]})`. A failed batch stops at the first error; check completed actions before retrying.

The browser machine is independent of where code runs. Roam handles SSH and permissions. The selected machine needs Node 22.4 or later on PATH and an accessible CDP endpoint. There’s no fallback to the worker’s browser. `start` checks the endpoint and launches the configured browser if needed. `stop` clears element IDs without closing tabs. Each agent operation disconnects when it finishes.

The session agent needs Work on the machine. Watching requires Read on both session and machine. Taking control requires session Send and machine Use. Only one person can control a browser at a time within the session.

Use `tabs` to find a tab or `open` with an HTTP(S) URL to create one in the background. Pass its `ref_id` to `open` for an accessibility snapshot, `find` to search it, `show` to bring the tab forward, or `close` to close it. Ownership identifies tabs opened by this conversation on the current connection, not permission to close someone else’s tab.

Use the latest snapshot’s element IDs with `click`, `fill`, `type`, `html` or `screenshot`. Use `press` for shortcuts and `wait` for a selector, text or a URL change. `navigate` changes an existing tab. `evaluate` runs JavaScript, and `network` reads the document’s resource timings.

Continue snapshots with `next_lineno` and tab lists with `next_offset`. For oversized results, call `read_result` with the returned handle and next offset, join the JSON chunks, then call `discard_result`. The worker keeps up to 8 MB per conversation and browser machine. Restarting it or changing the configuration clears handles, element IDs and ownership.

Use `load_all` to click a selector repeatedly until it disappears, or `raw` for a CDP method on the tab. Screenshots return a JPEG image rather than a path on the machine.

## Settings

- **Enable Browser tools**: enables the agent tools and interactive pane.
- **CDP HTTP endpoint**: base URL of the Chrome DevTools Protocol server (default `http://127.0.0.1:9222`).
- **Launch command**: optional Chromium executable on the selected machine. Roam starts it if the loopback endpoint is unavailable and stops it when the worker releases the machine. Connect to an existing browser to keep it running independently.
- **Profile directory**: optional Chromium `--profile-directory` name passed when launching.
- **Headless launch**: adds `--headless=new` when launching the configured browser executable.
- **Timeout (ms)**: timeout for CDP HTTP probes, browser launch startup, and CDP commands (default `15000`).
- **Screencast max FPS**: maximum frame rate streamed into the Browser side pane (1–10, default `4`).
