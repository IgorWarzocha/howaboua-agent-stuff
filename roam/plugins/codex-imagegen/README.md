# Imagegen

Generate and edit images with your ChatGPT subscription or an OpenAI API key.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-codex-imagegen
```

Ask for an image, or mention up to five and say what to change. The agent can also use images from the conversation or your project. Results open in the session, where you can zoom, download or mention them again. Nothing is written to your project unless you ask for a file.

## Choose how to pay

Add **Imagegen** in Settings and pick an **Access**. One never falls back to the other.

| | Codex OAuth | OpenAI API |
| --- | --- | --- |
| **Billing** | Your ChatGPT subscription | Your API account |
| **You get** | PNG | PNG, JPEG, WebP, GIF or SVG, transparent if you like |
| **You choose** | Size and shape, in your prompt | Model (Flare or Sunburst), quality and complexity |

GIFs and SVGs can be made, not edited.

For a proxy that renames models, set **Codex model alias**. Custom addresses must use HTTPS.

## Good to know

An image that was interrupted is never requested again by itself, because it may already have been billed. Check before you ask again.
