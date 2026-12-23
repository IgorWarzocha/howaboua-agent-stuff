# Pi Cache Hit Predictor

Thinking of switching models halfway? This tells you how much of your prompt is probably still cached over there.

```text
Cache hit prediction · gpt-6.2-sol · low: ~27k / ~104k (26%) cached
```

```bash
pi install npm:@howaboua/pi-cache-hit-predictor
```

It remembers how long the conversation was when you last used each model and reasoning level. Go back to one and that part may still be cached. The line is only for you. The agent doesn't see it.

It's an estimate. Providers drop caches when they feel like it, and a compaction or a change of tools starts over. What the provider reports afterwards is what counts.
