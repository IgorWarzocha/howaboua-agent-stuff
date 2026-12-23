# Browser

Browse together with your agents. The Browser pane opens beside the chat when an agent starts browsing, without taking the focus from what you're typing. Close it and it stays closed until an agent next comes to the browser. You can also open **Browser** from the session's **+** menu.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-browser
```

The machine with the browser needs Node.js 22.4 or later and Chromium or Chrome.

## Whose browser

Each tab says whose browser it's in:

- **Agent's browser** belongs to your agents. It keeps its own logins, runs without a window and is shared by every session on that machine.
- **Private** starts empty and is forgotten when its last tab closes.
- **Personal browser** is your everyday Chromium, with your logins. Agents use it when you ask or when a task needs a login.

Select **+** to open a tab in any of the three, on any machine in the session. Tabs come back after Roam restarts, as long as the browser is still running.

To share your own browser, start it with `--remote-debugging-port=9222`. Some sites refuse logins in the agent's browser. Use your own for those.

## Watch and take over

The pane follows the agent until you pick another tab. Select the agent's tab to follow it again. The page glows while an agent is there, and each agent has a cursor with its name and what it's doing.

Use the page and the agent keeps out. It gets the tab back after you leave it alone for two minutes. **Take control** keeps it yours until you choose **Return control**.

An exclamation mark means the agent needs you, for a login or a captcha for example. Do it, choose **Done, hand back** and the agent carries on.

When a page asks "Are you sure?", the question appears at the top of the pane. Agents dismiss the ones they cause unless they mean to accept.

## Who may do what

Watching needs Read on the session and the machine. Taking control needs Send on the session and Use on the machine. The agent needs Work on the machine.

## Settings

- **Let agents browse** turns the agent's tools on or off.
- **Share your own browser** lets agents use the browser where you're logged in.
- **Control address** is where your own browser listens on each device.
- **Open it with** is the command that opens your browser when it's closed.
- **Profile folder** picks a Chromium profile to open.

The agent's browser closes after 10 minutes without tabs, or a day without changes.
