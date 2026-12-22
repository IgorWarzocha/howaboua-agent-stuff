# Imagegen

Generate and edit images via Codex OAuth or the OpenAI Images API.

## Access and settings

Add an **Imagegen** configuration in Settings to choose the route and defaults:

- **Enable imagegen**: Toggle the `imagegen` tool for agents in this workspace and below.
- **Access**: Choose **Codex OAuth** (default) or **OpenAI API**. Neither route falls back to the other.
  - **Codex OAuth** uses a connected Codex OAuth provider (`openai-codex` or `howaboua.openai-responses`) and generates or edits PNG images. Optional **Codex model alias** overrides the default `gpt-image-2.5` model name for proxies.
  - **OpenAI API** uses an `openai` provider with an API key against `https://api.openai.com/v1` and adds `output_format`, `size`, and `gif` frame controls. API billing is separate from your Codex subscription.
- **Model** (OpenAI API only): `gpt-image-2.6-flare` (default) or `gpt-image-2.6-sunburst`.
- **Quality** (OpenAI API only): `auto` (default), `low`, `medium`, `high`, `xhigh`, or `max`.
- **Complexity** (OpenAI API only): `low`, `medium`, or `high` (default). Controls planning effort.

## Use

- Call `tools.imagegen({})` in PCC Code or Notebook to inspect usage without sending a request. For a string result use `text(result)`; for an image use `generatedImage(result)`. Do not print base64.
- Provide only `prompt` to generate a new image.
- For edits, pass up to five `referenced_image_paths` or set `num_last_images_to_include` (1 to 5) to select from the active conversation context after edits and compaction.
- Codex accepts PNG, JPEG, GIF, and WebP edit inputs and outputs PNG. Describe size and aspect ratio in the prompt.
- OpenAI API accepts PNG, JPEG, and WebP edit inputs and outputs PNG, JPEG, WebP, GIF, or SVG. GIF and SVG support generation only. Transparent output requires PNG or WebP.

## Artifacts and safety

Custom provider URLs must use HTTPS and omit credentials, query strings and fragments. Set the final endpoint directly. Imagegen won’t resend prompts or images to another origin on redirect.

Each result is a new **Image** Thing in the session. Open it to zoom or download the original. @mention images to edit them by ID (up to five in `image_ids`). GIFs can have a still preview in chat; open the Thing for animation or SVG.

No project files are written by default. To export an original, call `tools.imagegen({ image_ids: [id], export_path: "art.png" })` with its original extension and no prompt. This uses the conversation environment without contacting the image service.

Calls execute sequentially and are marked replay-unsafe so interrupted requests are never retried automatically. Standard Images API cost estimates are computed only for `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst`; Codex and SVG authoring usage report raw token counts without inferred costs.
