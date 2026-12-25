# Pi Browser

Your agent in a real browser, with your logins if you want. It reads pages as text, clicks, types, uploads and takes screenshots, on this computer or another one over SSH.

```bash
pi install npm:@howaboua/pi-browser
```

You need the latest Pi, Node.js 22.19 or newer and Chrome, Chromium, Brave, Edge, Vivaldi or, on Linux, [Ardia](#ardia). Turn on remote debugging once at `chrome://inspect/#remote-debugging`. Ardia doesn't need that.

Then just ask: "open the staging site and check whether the signup form works".

## How it behaves

- New tabs open in the background. Only screenshots bring a tab to the front.
- The agent knows which tabs are its own, and leaves yours alone unless you point it at one.
- After a click or a keystroke it's told what changed, so it rarely has to read the page again.
- Alerts are closed and "Are you sure?" is answered with no, unless the agent means yes.
- **It's your browser, with your logins.** The agent is told to ask before it sends, posts, buys, deletes or changes account settings. That's an instruction, not a lock.

It works in [Pi Codex Conversion](../codex-conversion)'s cells too. Remove its example `browser.toml` if you use that.

## Other computers

Run `/browser` and add the SSH names of your machines. The agent can then use the browser over there. Nothing to install on the other side except Node.js.

## Ardia

If Ardia is your default browser on Linux, the agent uses it with your tabs and logins. The first time, Ardia asks whether `ardia-core` may control it. Choose **Always Allow** and it won't ask again.

Ardia only draws tabs that are on your screen, so the agent can't take screenshots of the others. It reads those pages as text.

To use another browser, set one of the variables below.

## Starting the browser

If no browser is listening, the agent can start one. On Linux it uses your default browser with its normal profile. Set these before you start Pi if it guesses wrong:

| Variable | |
| --- | --- |
| `CDP_PORT` | The debugging port, if it isn't 9222 |
| `CDP_PORT_FILE` | Where your browser writes its port |
| `CDP_BROWSER` | Which browser to start |
| `CDP_PROFILE_DIRECTORY` | Which profile to use |

## Only for voice

[Pi Live Voice](../live-voice) can open its page with this extension. To keep the browser away from the agent otherwise, put `{ "voiceOnly": true }` in `pi-browser.json` in Pi's agent directory and reload.

## If you saved code that uses it

`open` and `find` now return `content` as text with the element numbers in it. `elements` is gone. In cells, results are objects, so remove `JSON.parse`.

Based on [pasky/chrome-cdp-skill](https://github.com/pasky/chrome-cdp-skill).
