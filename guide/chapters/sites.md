# Preview and publish a ChatGPT Site

Your choir has moved rehearsals to the side hall. Check the directions on a local copy of the choir's Site before publishing them. Every deployment changes the live Site, even if you're the only viewer.

## Connect the account that owns the Site

You need a ChatGPT account with access to the private Sites beta and Git on the machine where Pi will edit the files.

In [Roam](roam.html), **check who shares the place before installing the plugin or connecting an account**. The Sites tools are on by default. Agents with access to the tools and a Codex sign-in can change access and publish Sites, even if you connected that account earlier.

Choose **Plugins → Add plugin** and install `npm:@howaboua/pi-roam-chatgpt-sites`. In **Settings**, connect **OpenAI Codex** or **Howaboua Codex** with your ChatGPT account. To open and save the files with the released version, run the session on the computer running Roam, with Git installed there.

To work on another machine connected to Roam, you need the [development version of ChatGPT Sites](package-pi-roam-chatgpt-sites-dev.html). Install Git on that machine instead.

In the [terminal](terminal.html), use the latest Pi and Node.js 22.19 or newer:

```sh
pi install npm:@howaboua/pi-chatgpt-sites
pi
```

Inside Pi, sign in through the legacy OpenAI Codex provider:

```text
/login openai-codex
```

## Find the right Site

> List the Sites I own. For the choir Site, show me its address, whether it's live and who can view it. Don't make any changes.

Check the address before you proceed. If someone else owns the Site, ask Pi to list Sites you can edit. If ChatGPT asks you to accept terms, open the link yourself before retrying.

## Check the directions locally

> Open the choir Site in a new folder called choir-preview. Change the rehearsal directions to "Use the side hall entrance on Mill Lane." Start a local preview and show me the page. Don't upload anything, publish or change access.

Pi needs a folder name that isn't already in use. If Sites has no source files to copy, use the original project folder rather than creating another Site.

Check the directions on the home page and follow any link to the rehearsal details. Pi runs the preview locally. If Pi runs on another computer, a `localhost` link won't work on yours. Ask Pi to show you the page in [Browser](browser.html) on the machine running the preview.

## Save the version you checked

> Stop the preview. Commit the approved change in Git, then save a Site version. Tell me its number. Don't deploy it.

A commit records a snapshot of the files. Saving uploads that snapshot without changing the live page. Pi needs the Site's settings file, `.openai/hosting.json`, in the commit. Any leftover changes, even new files, block the save. Ask Pi to show you what's left before including anything. If the upload cuts out, check the saved versions before trying again.

## Confirm who can see it

Ask Pi which options your workspace allows. A Site can be public to anyone with the link, open to all active workspace members or limited to a list of people and groups.

**Changing access takes effect immediately**, including on the page that's live now. Publishing keeps the existing audience. If you want to change it, check the consequences first:

> Can we limit the Site to the people already on its viewer list? Who else can see it now? Don't change anything yet.

Review the list, then request the exact change separately. Ask Pi to check access afterwards.

## Publish and check the live page

Give Pi the saved version number and the audience you expect:

> Publish version 4 only if access is limited to the viewer list we checked. Otherwise stop. Don't change access. Wait for the deployment to succeed and give me the live link.

A private deployment requires you to be the only viewer, with no groups allowed. It can't serve as a preview on a shared Site.

Open the live link and check the entrance again. If the build is still running, ask Pi to check that deployment rather than starting another.
