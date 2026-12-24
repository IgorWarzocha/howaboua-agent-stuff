# @howaboua/pi-skill-foundations

Give Pi reusable guidance for writing, reviewing non-code work, reporting findings, and maintaining agent instructions across projects.

- `agents-md` keeps repository guidance scoped and separate from user documentation.
- `communication` calibrates conversational voice, reports investigation findings, and teaches worked lessons.
- `learn` tightens unclear or broken guidance, prompts, and skills in place after a recurring task snag.
- `non-code-review` identifies what matters in a document, plan, proposal, or design.
- `skill-creator` turns durable lessons into reusable skills without baking in one-off instructions.
- `writing` covers prose, interface copy, technical documentation, and telegraphic instructions. It includes a checker that lists stock AI phrases by line.

## Install

```bash
pi install npm:@howaboua/pi-skill-foundations
```

Pi discovers these skills after installation. Invoke one directly with `/skill:<name>`, for example `/skill:writing`.

## Check a draft for stock phrases

```bash
writing/scripts/slopcheck.py draft.md
```

You need [uv](https://docs.astral.sh/uv/), which fetches one small Python package on the first run. After that it works offline, and your text stays on your machine. It knows English phrases only and misses some, so a clean result isn't proof of good writing.

## Credits

The checker reads its phrases from [Slop Sans](https://github.com/context-dot-dev/slopsans) by Michael Ryaboy at [Context.dev](https://context.dev), a font built on [Inter](https://github.com/rsms/inter) under the [SIL Open Font License](./writing/assets/slop-sans/OFL.txt). The font also carries a passage scorer, unused here, distilled from [DualDet-v3-9B](https://huggingface.co/ecogpt/dualdet-v3-9b) by [EcoGPT](https://ecogpt.com) under the [EcoGPT Attribution License](./writing/assets/slop-sans/EcoGPT-LICENSE.txt). Neither project endorses this package.
