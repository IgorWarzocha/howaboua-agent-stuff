# Check a claim against its source

A friend says the National Gallery in London stays open late on Fridays. You can get there by 7.30 pm, but will they still let you in? Ask Pi to find the last admission time for your date and give you the gallery's own words to check.

## Choose one way to search

**Codex Web Run** lets you keep your current chat model. Searches count towards your ChatGPT subscription. **Grok Tools** searches as part of a Grok conversation and uses your Grok subscription. You only need one.

### Set up search in Roam

In [Roam](roam.html), open **Plugins**, choose **Add plugin** and install the package for your choice.

- **Web Run:** Install `npm:@howaboua/pi-roam-codex-web-run`. In **Settings**, sign in through **OpenAI Codex** or **Howaboua Codex**. Check that **Enable Codex Web Run** is on for your session.
- **Grok:** Install `npm:@howaboua/pi-roam-grok-tools`. In **Settings**, choose **New here → Model provider → Grok Tools** and then **Sign in with SuperGrok or X Premium**. Select a model from that provider in your chat. Roam's built-in xAI sign-in is separate. People and agents who share this provider share its quota too.

If Web Run can't search, check that the session has access to the signed-in Codex account. For Grok, check the selected [model](models.html) and use **Sign in again** if the provider asks.

### Set up search in terminal Pi

Use the latest [Pi](terminal.html) and Node.js 22.19 or newer. For Web Run, install the extension and start Pi:

```sh
pi install npm:@howaboua/pi-codex-web-run
pi
```

In Pi, sign in to Codex even if another provider handles your chat:

```text
/login openai-codex
```

For Grok instead, run:

```sh
pi install npm:@howaboua/pi-grok-tools
pi
```

Enter these commands one at a time. Choose **Sign in with SuperGrok or X Premium** for the first, then pick a Grok model. An API key won't activate these tools.

```text
/login xai
/model
```

## Find the rule that applies to your visit

If you've set up both tools, name the one you want in your question.

> Search the web for admission times at London's National Gallery this coming Friday. State the date. Open the gallery's own pages and check for special closures. Can I enter the main collection at 7.30 pm? Quote the line about last admission and link the page. If you only find closing time, say so.

Open the link in the answer. In Roam, you can also expand the source count under a Web Run search with several results. For Grok, expand **Sources** in Roam or **Grok sources** in the terminal.

Check what the time refers to. A ticket for a late exhibition might only get you into that exhibition. If two pages disagree, give Pi both links:

> Compare these pages. Which rooms and dates does each cover? Show me where it says that.

Web Run can search for images as well as pages. It can narrow a search to a site such as `nationalgallery.org.uk` or to recent results. A recent announcement can still describe last Friday's event.

## Check what's available to book

If you need to pick a date on a calendar or see tickets in your account, switch to [Browser](browser.html). It can use a real tab with your login. Neither search service uses the tabs on your computer.

> Open the gallery's booking page and select that Friday. Show me the latest available entry slot. Don't reserve anything.
