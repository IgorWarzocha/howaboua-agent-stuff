# Check a booking before you pay

Give Pi the link to a workshop and ask it to find two places on the same date. You can watch it work in Roam, take over to sign in and check the total yourself before you book.

## Choose which browser Pi can use

In Roam, the machine that opens the page needs Chromium or Chrome and Node.js 22.4 or later. **Share your own browser** is on by default. Before installing, check which agents can use the machine, especially if your signed-in browser already accepts remote control.

Ask the owner to install [Browser for Roam](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/browser) if it's missing:

```sh
pi-roam plugin install npm:@howaboua/pi-roam-browser
```

Open **Browser** in Settings before you start. Turn off **Share your own browser** if you don't want agents using your signed-in tabs. **Let agents browse** controls whether agents get the browser tool at all.

For a one-off booking, ask Pi to use **Private**. It starts empty and forgets the login when you close the last private tab. Other people with viewing access can still see the page.

**Agent's browser** keeps logins across sessions on the same machine. Avoid signing in there with a personal account. **Personal browser** uses your own logins and needs a browser that accepts remote control. For Chromium, the default port matches the launch option `--remote-debugging-port=9222`.

## Give Pi a stopping point

Paste the workshop link into chat with this request:

> Open this link in a private tab. Find a Saturday pottery class with two places. Check whether the price includes firing. Tell me the total including fees and leave the page open. Don't reserve places or pay.

The Browser pane opens beside the chat. Check that the tab says **Private**. If you close the pane, choose **+ → Browser** in the session and select Pi's tab to follow along again.

![The Private tab shows the agent checking the £94 total. Take control lets you finish the booking yourself.](images/panel-browser.webp)

An exclamation mark on the tab means Pi needs you. Sign in on the page rather than pasting a password into chat. Choose **Done, hand back** when you're ready. To finish the booking yourself, choose **Take control**. Clicking the page alone gives it back to Pi after two idle minutes. **Take control** lasts until you choose **Return control**.

With the [development version of Browser](package-pi-roam-browser-dev.html), Pi also asks for your help in **Inbox**. Open the request to go straight to the Browser pane.

If you can watch but can't take over, check permissions. Watching needs **Read** on both the session and machine. Control also needs **Send** on the session and **Use** on the machine. The agent needs **Work** on that machine.

## Require approval for the Browser tool

Pi's instructions say to ask before making a purchase unless you've authorised it. They can't block a click. To review each use of the Browser tool in Roam, install [Guardian](safety.html) and open **Settings → Guardian → Add a rule**.

1. Under **Applies to**, choose **A tool**. Enter `howaboua__browser__settings__browser` in **Tool name**.
2. Leave **Only when it matches** empty, choose **Ask me** and save.
3. Ask Pi to list its tabs. Check that you get an approval request before relying on the rule. Read the entire request before choosing **Run it** or **Don't run it**.

This covers all three browser profiles. Any participant can approve a request.

The [development version of Guardian](package-pi-roam-guardian-dev.html) calls those buttons **Allow once** and **Deny**. If you also use the development version of Browser, choose **Browser: personal profile** to ask only when Pi uses your browser.

## Use your browser from terminal Pi

[Pi Browser](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/browser) needs Node.js 22.19 or later and a supported browser such as Chrome or Chromium.

```sh
pi install npm:@howaboua/pi-browser
```

In Chrome, enable remote debugging at `chrome://inspect/#remote-debugging`. Start Pi and give it the link and the same stopping point. Leave out the private tab instruction. Terminal Pi uses your actual browser, with its logins. New tabs open in the background, so ask Pi to bring the booking page to the front when it's ready.
