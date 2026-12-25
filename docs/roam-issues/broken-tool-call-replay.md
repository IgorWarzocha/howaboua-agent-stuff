# Old broken tool calls block a chat after a model switch

**Bug in Pi** (`packages/ai`), seen in 1.11.0 in the terminal and in Roam. The code is the same in 1.12.0. Our own notice for people who hit it: [#690](https://github.com/IgorWarzocha/howaboua-agent-stuff/issues/690). Link the Pi issue there once it exists.

## What happens

Every message fails with:

> Grammar tool call "exec" requires argument "code" to be a string.

The chat stays stuck until you switch back to the earlier model.

## How to see it

1. Have a tool with grammar-constrained input, such as `exec` with its source in `code`.
2. Use a model that gets it as a normal JSON tool. DeepSeek V4.1 Flash on OpenCode Go sometimes sends `input` instead of `code`. That call fails, the model tries again and all looks well.
3. Switch the same chat to GPT-6 Luna on the `openai` provider with an API key and send anything.

Still to do before filing: a repro without our extensions. Pi asks for one with `pi -ne`. A small test on `packages/ai` with one bad call in the history would do.

## What we'd expect

One bad call that already got its error result shouldn't block the chat. Pi could send such a call the way it was made, or as plain text.

## Where

- `getGrammarToolInput` in `packages/ai/src/api/constrained-sampling.ts` throws when the argument isn't a string.
- It's called for every old call in the history, from `openai-responses-shared.ts` and `openai-completions.ts`.

## What we do meanwhile

`pi-codex-conversion` repairs broken `exec` calls before each request. That only helps our own tool.
