# Search the web, make images and add sound

Suppose you're putting together a short guide to spotting owls. You can check a fact against a wildlife charity's website, make a cover illustration and add a few seconds of woodland sound. Each tool works separately, so you can keep the [model](models.html) you're already chatting with.

## Connect the tools you want

[Codex Web Run](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/codex-web-run) uses your ChatGPT subscription for searches. **Codex Audiogen** needs a paid ChatGPT account signed in through Codex. An OpenAI API key alone won't run either tool. [Imagegen](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/codex-imagegen) lets you choose between your subscription and separate API billing.

In [Roam](roam.html), open **Plugins**, choose **Add plugin** and enter one package name at a time:

- Codex Web Run: `npm:@howaboua/pi-roam-codex-web-run`
- Imagegen: `npm:@howaboua/pi-roam-codex-imagegen`
- Codex Audiogen: `npm:@howaboua/pi-roam-codex-audiogen`

For subscription access, sign in through **OpenAI Codex** or **Howaboua Codex** in **Settings**. For API images, add your key to **OpenAI** instead. Enable the tools where you're working. Imagegen needs permission to create **Image** items. For sound, turn on **Enable Codex Audiogen tool** and make sure the session has a machine where it can save files.

In the [terminal](terminal.html), use the latest Pi and Node.js 22.19 or newer. Run just the lines you need:

```sh
pi install npm:@howaboua/pi-codex-web-run
pi install npm:@howaboua/pi-codex-imagegen
pi install npm:@howaboua/pi-codex-audiogen
```

For subscription access, start Pi and sign in with the first command. For API images, use the second and choose the API key option:

```text
/login openai-codex
/login openai
```

## Check a claim on the web

> Use Codex Web Run to find the RSPB's page on barn owls. Open it and check whether they hunt in daylight. Link the page and quote the sentence you relied on.

Open the source and compare its wording with the answer. Watch for a claim like "always" where the source says "often". Web Run can also search for images and follow links. For a page behind your own login, use the [browser](browser.html) instead.

## Make a cover and revise it

In Roam, open **Imagegen** and set **Access** to **ChatGPT** for PNG or **API key** for extra formats. In terminal Pi, the choices are **Codex OAuth** and **OpenAI API**. The latter uses your configured OpenAI credentials. Open the selector with:

```text
/imagegen
```

Imagegen never switches between subscription and API billing on its own. For a transparent background, choose API access and request PNG or WebP.

> Use Imagegen to draw a wide cover illustration of a barn owl above a meadow at dusk. Leave clear sky on the left for a title. No lettering.

In Roam, open the image to zoom in or download it. Mention it again to request an edit. It stays in the session unless you ask for a file. In the terminal, look in `.pi/openai-codex-images/` and give the agent the file path.

> Keep the pose and colours. Move the owl farther right.

If a request cuts out, check for a result before repeating it. You may already have paid for it.

## Add a few seconds of sound

> Use Codex Audiogen to make ten seconds of quiet woodland ambience. A light breeze in the trees, one twig snapping nearby, no voices or music.

In terminal Pi and the released version of Audiogen for Roam, look in `.pi/openai-codex-audio/` on the machine running the tool. Play the `.wav` and keep its matching `.dat` alongside it. [Audiogen](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/codex-audiogen) needs the second file to continue the sound and uses the first to join the two clips.

The [development version of Audiogen for Roam](package-pi-roam-codex-audiogen-dev.html) saves the clip in the session instead. Choose **Open audio** to listen or **Download WAV** for a copy. If you see **Continuation latents saved**, you can extend the clip in the session.

> Extend that woodland clip by five seconds. Let the breeze die away.
