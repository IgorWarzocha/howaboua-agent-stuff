# Install Pi and try Ask in the terminal

With the Ask extension, Pi pauses for your decision in a panel you can use with the arrow keys. You'll pick a picnic time, get an invitation with that time and decide whether to keep Ask. Prefer a browser and an Inbox? [Start with Pi Roam](roam.html).

## Install Pi

You'll need a subscription or API key for a supported [model provider](models.html). The provider runs the AI that answers you. If you already use Pi in the terminal, skip to trying Ask.

Use the [official Pi installer](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/quickstart.md) for your system. It can install Node.js 22.19 or newer if you need it.

On macOS or Linux, open Terminal and run:

```sh
curl -fsSL https://pi.dev/install.sh | sh
```

On Windows, open PowerShell and run:

```powershell
powershell -c "irm https://pi.dev/install.ps1 | iex"
```

Open a fresh terminal and check that Pi prints a version number:

```sh
pi --version
```

## Try Ask for one session

Pi can read files and run commands without asking first. Extensions run with your permissions too. Only try packages you trust. You can [inspect Ask here](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/ask).

Run these lines one at a time. The first two make and open a practice folder. Pi can still work outside it. The last line starts Pi with Ask just for this run:

```sh
mkdir picnic
cd picnic
pi -e npm:@howaboua/pi-ask
```

You're now typing into Pi. If you haven't connected a provider, enter:

```text
/login
```

Choose your provider and follow the prompts. To pick a different model, enter:

```text
/model
```

## Pick a time

Send this as a message to Pi:

> Draft a one-sentence invitation to a picnic on Saturday. Use the Ask tool to let me choose between noon and 2 pm. Wait for my answer before writing. Don't send the invitation.

![The tick marks your choice. Press Right to review it before you submit.](images/pi-picnic.webp)

In the question panel, use **Up** or **Down** to highlight a time. Press **Enter** to select it. Press **Right** to open **Review**, then **Enter** to submit. Check that the invitation uses your time.

If you only see a question in plain text, remind Pi to use the Ask tool. If the download failed at startup, check your connection and restart Pi with the same launch command, including `-e`.

## Keep Ask or choose a bundle

To return to the terminal prompt, enter this inside Pi:

```text
/quit
```

That ends the trial. If you want to keep [Ask](ask.html) on its own, run:

```sh
pi install npm:@howaboua/pi-ask
```

If you want several [extensions and skills](directory.html?platform=pi), skip the standalone install and choose one bundle instead.

**Extensions** adds tools, including Ask and [Live Voice](voice.html):

```sh
pi install npm:@howaboua/pi-extensions
```

**Skills** gives Pi [instructions for tasks such as writing](skills.html). It doesn't include Ask:

```sh
pi install npm:@howaboua/pi-skills
```

**Stuff** includes both bundles. [Browser](browser.html) and [MCP](mcp.html) are separate installs:

```sh
pi install npm:@howaboua/pi-stuff
```

Check the installed list, then start Pi normally:

```sh
pi list
pi
```

## Update or remove packages

Back at the terminal prompt, update Pi and all installed packages together:

```sh
pi update --all
```

To remove a standalone copy of Ask, run:

```sh
pi remove npm:@howaboua/pi-ask
```

If Ask came in a bundle, use the bundle name instead. That removes the whole bundle. Start Pi again to use the new setup.
