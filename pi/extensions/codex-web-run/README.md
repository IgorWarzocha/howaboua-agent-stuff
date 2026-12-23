# Pi Codex Web Run

Web search through Codex, for any model. The agent searches the web and images, opens pages, follows links and finds text in them, and cites what it used.

```bash
pi install npm:@howaboua/pi-codex-web-run
```

You need the latest Pi and Node.js 22.19 or newer. Run `/login openai-codex`, also if you chat with another provider. Then ask for something and ask for sources.

## Settings

Searches run on GPT-6 Luna. Set `PI_CODEX_MODEL` to override it. Configured Responses routes keep their active configured model.

For a proxy that renames Codex providers or models, create `pi-codex-tools.json` in Pi's agent directory:

```json
{
	"providers": {
		"company-codex": {
			"gpt-6-luna": "company-luna"
		}
	}
}
```

Each provider key identifies a Codex endpoint route. Its object maps the tool's canonical model names to that provider's aliases. Use an empty object when the provider renames no models.

Use an HTTPS provider endpoint without embedded credentials, a query or a fragment. Requests refuse redirects to HTTP and never resend a request body to a different origin.

Building an extension? It can [search too](../../../docs/extension-apis.md#web-search).
