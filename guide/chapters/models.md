# Choose a model and sign in

You can ask Gemini to watch a recording, use Grok to check a news story or put a ChatGPT subscription to work in Pi. Skip to the account you have. Two providers can list the same model but charge different accounts.

## Pick the right Codex package

[Howaboua Codex](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/codex-provider) connects Pi to OpenAI. Choose it for controls such as **Fast mode**, which can use more quota, or **Verbosity**, which changes the length of replies without changing how hard the model thinks.

[Pi Codex Conversion (PCC)](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/codex-conversion) changes how the agent works. It can group several tasks into one step, make small edits to files and keep reusable scripts in a project notebook. You can use PCC with Gemini or Grok. It doesn't sign you in to OpenAI. Install either package on its own or use both.

In [Roam](roam.html), open **Plugins**, choose **Add plugin** and enter the package name you want:

- Howaboua Codex: `npm:@howaboua/pi-roam-codex-provider`
- PCC: `npm:@howaboua/pi-roam-codex-conversion`

For Howaboua Codex, open **Settings** and choose **New here → Model provider → Howaboua Codex**. Choose **Sign in with ChatGPT** for your subscription or **OpenAI API key** for separate API billing.

![Howaboua Codex offers two ways to sign in when you have no OpenAI account connected.](images/roam-codex.webp)

If you've already signed in to **OpenAI Codex** or **OpenAI**, you can link that provider or choose **Sign in separately** for another account. Pick a model under the new **Codex** or **API** entry. If a linked account disappears, check that this session can use both providers.

In the [terminal](terminal.html), use the latest Pi with Node.js 22.19 or newer. For PCC Notebook, use Node.js 24+ or Bun 1.4+. Run the install line for each package you want:

```sh
pi install npm:@howaboua/pi-codex-provider
pi install npm:@howaboua/pi-codex-conversion
```

For a ChatGPT subscription, start Pi and enter these one at a time. Finish signing in, then pick a model tagged `openai-codex` before opening its settings:

```text
/login openai-codex
/model
/openai-codex
```

By default, Howaboua Codex uses reset credits 15 minutes before they expire, even if you have quota left. To turn off **Auto-redeem resets**, open **Usage** for a separate ChatGPT sign-in in Roam or run `/openai-codex openai` in terminal Pi.

If PCC seems to be missing for one model, check **Model scope** in PCC settings. In terminal Pi, open them with:

```text
/pcc
```

## Ask Gemini about a video

In Roam, install `npm:@howaboua/pi-roam-google-interactions-provider-beta`. In **Settings**, choose **New here → Model provider → Howaboua Google** and enter a Google AI Studio API key. If you want **Sign in with Google AI Ultra** and it's missing, the server owner needs to configure an approved Google sign-in client for Roam.

In the terminal, install the extension:

```sh
pi install npm:@howaboua/pi-google-interactions-provider-beta
```

In Pi, use the first command for an AI Studio key or the second for an Ultra subscription:

```text
/login google
/login google-ai-ultra
```

Choose **Gemini 4 Hydrogen** with an AI Studio key or **Gemini Hydrogen** with Ultra. Put a short video in the project's folder on the machine Pi uses. Google receives the original file, including sound, so use something you're happy to share and keep it under 16 MiB.

> Watch demo.mp4. What happens on screen just before the bell rings?

If Gemini loses access after a restart, ask it to open the file again.

## Search with a Grok subscription

In Roam, install `npm:@howaboua/pi-roam-grok-tools`. In **Settings**, choose **New here → Model provider → Grok Tools**. Choose **Sign in with SuperGrok or X Premium** and pick a model from that provider. Roam's built-in xAI account is separate.

In the terminal, install:

```sh
pi install npm:@howaboua/pi-grok-tools
```

Here the extension uses Pi's own xAI sign-in. Choose the subscription rather than an API key, then select a Grok model:

```text
/login xai
/model
```

> Check the latest announcement from the European Space Agency. Link the announcement and tell me when it appeared.

In Roam, expand **Sources** to check the date yourself. Grok Tools also lets you generate images through the same subscription. For other options, see [images and sound](media.html).

## Keep a long chat readable when you switch

When a Codex chat fills up, Pi shortens it. Only Codex can read a **Codex V2** checkpoint. If you plan to change providers, choose **Summary** under **Compaction** in Roam. In terminal Pi, select **Pi summary** here:

```text
/openai-codex context
```

Already stuck with an encrypted checkpoint? If you use Agent Comms, turn on [Normal compaction](context.html) first. Switch back to Codex, select the readable summary and run this before switching again:

```text
/compact
```
