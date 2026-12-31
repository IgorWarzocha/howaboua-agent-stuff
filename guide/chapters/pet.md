# Keep an eye on Pi with Clawa

Scale a pancake recipe for six without bringing your laptop into the kitchen. Leave Pi running at your desk and open Pi Pet on your phone. Clawa, the little orange fox, shows you when Pi is working and brings back the answer.

## Connect Clawa to your session

Start with [Pi in the terminal](terminal.html). [Pi Pet](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/pet) uses Live Voice to show what's happening in that session and send your messages back to it. You need the Live Voice extension even if you only want to type.

Run these commands in your terminal. Skip the first line if you already have Live Voice, including through the `pi-extensions` or `pi-stuff` bundle.

```sh
pi install npm:@howaboua/pi-live-voice
pi install npm:@howaboua/pi-pet
pi
```

Use a local network you trust. Anyone who can reach the remote can send requests to your Pi session. Don't expose it to the internet.

In Pi, start the remote or get its address if it's already running:

```text
/live-voice server ensure
```

Connect your phone to the same network. Take the HTTPS address Pi prints and add `/_gippity/apps/pi-pet/` after the port number. For example, if Pi prints `https://192.168.1.20:43120`, open this in your phone's browser:

```text
https://192.168.1.20:43120/_gippity/apps/pi-pet/
```

Check the address against your terminal before accepting the local certificate. Look for **Live** beside the teal dot. If you see the regular voice remote instead of Clawa, check the end of the address.

## Send a request from the kitchen

Under **Talk to Pi**, type this and press **Send**:

> My pancake recipe serves four. It takes 200 g of flour, two eggs and 300 ml of milk. Scale it to six people and give me the quantities in one line.

![Clawa shows the scaled recipe in a speech bubble. Follow Pi keeps her in sync with the session.](images/pi-pet.webp)

**Delivered** means Pi received your message. Clawa types while Pi works, then shows the first part of its reply in a speech bubble. The quantities should fit neatly: 300 g of flour, three eggs and 450 ml of milk. If you miss the bubble, the full reply stays in Pi.

Watch **Now** for progress. If Clawa looks worried and you see **A tool failed**, check the terminal for details. If she's waiting for an answer, look there for Pi's question.

Tap Clawa to make her wave. If you try an animation under **Preview**, choose **Follow Pi** afterwards. Otherwise she'll keep showing the preview even while Pi is waiting for you.

To talk instead, [connect a voice provider](voice.html) in terminal Pi. Tap **Voice** on Clawa's page and allow microphone access. **Stop voice** ends the call. Pi keeps working on requests it already accepted.

## Keep Clawa on your desktop

On the computer running Pi, you can give Clawa a transparent window above your other apps. You'll need macOS 13 or later, or a supported 64-bit Windows or Linux desktop. Pi Pet downloads Electron the first time. It needs npm and either PowerShell on Windows or `unzip` on macOS and Linux. In Pi, run:

```text
/pet attach local
```

Click Clawa to type. Right-click her for **Pet size** or **Snooze**. Pi remembers the attachment and starts Clawa and the remote whenever you open another session in this folder.

## Turn Clawa off

Close the browser tab, or right-click the desktop fox and choose **Quit for this Pi session**. To stop her coming back in this folder, run:

```text
/pet detach local
```

Closing or detaching Clawa leaves the remote running. To shut it down too, run the following in Pi. This also stops any active call or dictation.

```text
/live-voice stop
```
