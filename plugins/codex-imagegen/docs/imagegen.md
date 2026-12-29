# Imagegen

Generates and edits images inside a Roam workspace as immutable `howaboua.imagegen.image` Things, routed through either a connected ChatGPT (Codex OAuth) subscription or an OpenAI API key provider.

## Billing routes and overrides

`howaboua.imagegen.settings` is an overridable configuration Thing (`override: true`) that controls:

- **Enabled** (`enabled`): turns `imagegen` on or off in a place while keeping `status` readable.
- **Access** (`access`): chooses `"codex"` (ChatGPT subscription; PNG only) or `"openai"` (OpenAI Images API; `png`, `jpeg`, `webp`, `gif`, `svg`, explicit `size`, and `gif` controls). Imagegen never auto-switches between billing routes.
- **Route options**: `codexModel` on the Codex route (defaults to `gpt-image-2.5`), or `model`, `quality`, and `complexity` on the OpenAI API route.

## Agent tools

- `howaboua__imagegen__settings__status`: read-only inspection of active settings, `supportedFormats`, and passive `{ codex, openai }` provider readiness without calling provider authorization. Available even when image generation is disabled.
- `howaboua__imagegen__settings__imagegen`: generates or edits images (saved as session Image Things) or exports a single Image Thing to an execution environment when requested.

## Approval and security boundaries

Creating or overriding `howaboua.imagegen.settings` is restricted to people (`editor` and above) so billing-route changes stay human-approved. When an agent needs a different route or override (for example switching from Codex PNG-only to OpenAI API for SVG/GIF/size controls), it can request a prefilled override through `pi__things__workspace__request` targeting `kind: "howaboua.imagegen.settings"` for a person to review and approve.
