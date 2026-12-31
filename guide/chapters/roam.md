# Install Pi Roam and try your first plugin

Pi Roam runs on your computer and opens in a browser. You'll add a plugin called Ask, choose a picnic time in your Inbox and get an invitation that uses the time you picked. If you'd rather stay at the command line, [start with Pi in the terminal](terminal.html) instead.

## Start Pi Roam on your computer

If you already have Pi Roam 1.12 or later and can chat with an agent, skip to installing Ask. If someone invited you to their Pi, ask an owner to install the plugin there.

You'll need a current browser, access to an AI model and [Node.js](https://nodejs.org/en/download) 26.15.1 or newer. Node.js includes npm, the program that installs Roam. To check your version, open Terminal on macOS or Linux, or PowerShell on Windows, and run:

```sh
node --version
```

If the command isn't recognised or the number is lower, install Node.js 26.15.1 or newer and reopen the terminal. Then run these lines one at a time:

```sh
npm install -g @earendil-works/pi-roam
pi-roam login --link
```

Roam starts in the background. On Windows, expect a warning that support is still in progress. Open the owner link in a browser on the same computer. Keep it private. It gives you full control of this Pi. The link works once and expires after ten minutes. Run the second command again for a fresh link.

## Connect a model

Signing in to Roam gets you into your own workspace. To get replies, you also need a model provider, the service that runs the AI.

On **Home**, choose your service under **Pick a model provider**. Look under **All model providers** if you don't see it. Follow the prompts to sign in or enter your API key.

On **Connected**, choose **Continue**. Check the model under **Session defaults** and choose **Continue** again to open **Coding**. If no models appear, check your account and [model setup](models.html).

## Install Ask

These steps install the published version of Ask on its own. If you want to try every plugin together, skip to [the full development set](#install-all-development-plugins).

In **Coding**, open **Settings** at the bottom of the sidebar. Under **This Pi**, choose **Plugins**.

Plugins can access all the data on this Pi. Only install software you trust. In the [Roam plugin catalogue](directory.html?platform=roam), you can check what each plugin does and inspect its source.

Choose **Add plugin** and paste this into **Source**:

```text
npm:@howaboua/pi-roam-ask
```

![Include the npm: prefix when you paste the package name.](images/roam-add-plugin.webp)

Choose **Look up**. Check that the preview shows **Ask**, then choose **Install**. Find **Ask** under **Yours** and check that its switch is on.

![The blue switch beside Ask means it is turned on.](images/roam-plugins.webp)

## Answer your first question

Go back to **Coding**. Start a new session with **Work without a project**. Pick a model if prompted, then send:

> Draft a one-sentence invitation to a picnic on Saturday. Use the Ask tool to let me choose between noon and 2 pm in my Inbox. Wait for my answer before writing. Don't send the invitation.

![The Saturday picnic request in Inbox, with 2 pm selected.](images/roam-inbox.webp)

Open **Inbox** in the sidebar. Under **Waiting for me**, open the request, pick a time and choose **Submit**. Back in the conversation, look for your time in the invitation.

If the agent just types the question in chat, check that **Enable Ask tool** is on in Ask's settings. Then remind the agent to use your Inbox.

## Check usage in Profile

With Profile installed, turn on **Collect profile statistics** in **Pi Settings** and choose a refresh schedule. Open **Profile** from Home to compare models across Roam. Choose a project to see how much of that activity came from one project.

Profile counts individually archived chats. Archived projects keep their last counts in your global totals. Scanning resumes when you restore the project.

## Update or remove a plugin

On **Plugins**, choose **Check now** beside **Plugin updates**. Select **Ask** under **Yours** to open its details. Under **Source**, choose **Update to** if a new version is available. If a download failed, check your connection and choose **Retry**.

To try working without Ask, turn its switch off. To uninstall it, choose **Remove** under **Source** and confirm. If you're keeping it, [try asking several questions together](ask.html).

## Install all development plugins

Roam installs all 27 [Howaboua plugins](directory.html?platform=roam) from GitHub and turns them on. You can turn individual plugins off, but the whole set updates and uninstalls together.

Want just one? Choose it in the directory. **Changelog** has the npm command if there's a published version. **In development** shows how to load just that plugin from a local folder.

You'll need Git on the computer running Roam. If you installed any of these plugins separately, remove their sources in **Plugins** first.

```sh
pi-roam plugin install git:github.com/IgorWarzocha/howaboua-agent-stuff@roam-dev
```

Review the list before you confirm. To update the whole set later, open **Plugins** and choose **Check now** under **Plugin updates**. Restart Pi Roam if prompted.
