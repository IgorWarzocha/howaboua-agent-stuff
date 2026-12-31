# Get Pi to ask before it guesses

You want a poster for a printmaking class, but you haven't settled the time or what people need to bring. Use Ask to decide both in one go, then have Pi pause while you check a detail with the venue.

## Set up Ask

In [Roam](roam.html) 1.12 or later, the owner can install [Ask for Roam](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/ask):

```sh
pi-roam plugin install npm:@howaboua/pi-roam-ask
```

[Ask for terminal Pi](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/ask) needs the latest [Pi](terminal.html) and Node.js 22.19 or newer. Skip this install if you already have the `pi-extensions` or `pi-stuff` bundle. Otherwise, run this in your shell and reopen Pi:

```sh
pi install npm:@howaboua/pi-ask
```

## Decide when Pi should wait

**Wait** is the default. Use it when the answer changes what Pi should do next. Try this in chat:

> Draft a short poster for Saturday's printmaking class. Use Ask to give me two questions together. Should we start at 10 am or 2 pm? Should people bring an apron, a sketchbook or both? Let me pick several items. Wait for my answers before drafting.

**Steer** lets Pi carry on while you decide. Give it something useful to do that you can easily change later.

> Use Ask in steer mode to find out whether I want a playful or formal headline. While I decide, trim the body of the poster to 30 words. Keep everything in draft.

## Answer the questions together

In **Roam**, open the request in **Inbox**. Choose your answers, add any comments and press **Submit**. If the button is disabled, look for an unanswered question. In a shared session, anyone with permission to answer can reply. The first answer counts.

![In a single reply you can choose a time, tick both items and add a comment.](images/roam-ask.webp)

In **terminal Pi**, each question gets a tab. With the default keys, use **Up** and **Down** to move and **Enter** to select each answer. Use **Left** and **Right** to change tabs. Press **Enter** on **Review** to submit. If you missed a question, Pi takes you back to it.

![In this example, Pi is still working while you choose what to do with duplicate addresses.](images/pi-ask.webp)

On either screen, choose **Other/rephrase** to write your own answer. Leave it blank to ask Pi to put the question differently. In the terminal, **Tab** on an unanswered question picks that option. Use **Right** to read the next question without answering this one.

## Pause for a phone call

> Before we mention step-free access, use an Ask handoff. I'll phone the venue to check the route from the street to our room. Only include what I confirm.

A handoff always waits for a person. With the standard choices, select **Done** once you've made the check. Put the result in **Comment**, for example, "Use the courtyard entrance. The front door has steps." If nobody picks up, choose **Could not complete** and say what's still unknown.

In Roam, press **Resume agent**. In terminal Pi, move to **Resume** and press **Enter**. Check that the poster gives the correct entrance or leaves the claim out. Even when [several agents](teamwork.html) are working together, the lead agent can't confirm a handoff for you.

## Work through a longer list

If Pi has just given you a long list of suggested changes, send this in chat to turn the latest report into a single set of questions. You can accept a new headline and reject a price change separately.

```text
/fold
```

If you're still planning the class, try a series of shorter rounds instead:

```text
/grill Plan a beginner printmaking class with a materials budget of £5 per person.
```

Pi updates the plan after each round. In terminal Pi and the released version of Ask for Roam, look in the project's `docs/` folder.

The [development version of Ask for Roam](package-pi-roam-ask-dev.html) opens the plan beside chat when Markdown Documents is available. Otherwise, check `docs/`.
