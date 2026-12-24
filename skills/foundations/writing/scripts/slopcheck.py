#!/usr/bin/env -S uv run --quiet --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["uharfbuzz>=0.50,<1"]
# ///
"""List stock AI phrases in prose. Usage: slopcheck.py [FILE...], or text on stdin.

Slop Sans is a font whose shaping rules swap cliche letters for underlined ones (glyphs named *.flag).
Shaping the text and reading those names back gives the exact phrases, with nothing rendered.
"""

import sys
from pathlib import Path

import uharfbuzz as hb

FONT = hb.Font(hb.Face(hb.Blob.from_file_path(str(Path(__file__).parent.parent / "assets/slop-sans/SlopSans.ttf"))))
STRAIGHT = str.maketrans("\u2018\u2019\u201c\u201d", "''\"\"")


def paragraphs(text):
    """Yield (characters, line numbers) per paragraph: soft wraps joined, emphasis dropped, code fences skipped."""
    chars, lines, fenced = [], [], False
    for number, line in enumerate(text.translate(STRAIGHT).splitlines(), 1):
        fence = line.lstrip().startswith(("```", "~~~"))
        fenced ^= fence
        if fence or fenced or not line.strip():
            if chars:
                yield "".join(chars), lines
                chars, lines = [], []
            continue
        for char in line + " ":
            if char in "*_" or (char.isspace() and (not chars or chars[-1] == " ")):
                continue
            chars.append(" " if char.isspace() else char)
            lines.append(number)
    if chars:
        yield "".join(chars), lines


def flagged(text):
    buffer = hb.Buffer()
    buffer.add_str(text)
    buffer.guess_segment_properties()
    hb.shape(FONT, buffer, {"calt": True, "liga": False})
    spans = []
    for i in sorted({g.cluster for g in buffer.glyph_infos if FONT.glyph_to_string(g.codepoint).endswith(".flag")}):
        if spans and spans[-1][1] == i:
            spans[-1][1] = i + 1
        else:
            spans.append([i, i + 1])
    return spans


def main():
    sources = [(name, Path(name).read_text(encoding="utf-8")) for name in sys.argv[1:]] or [("stdin", sys.stdin.read())]
    count = 0
    for name, text in sources:
        for prose, lines in paragraphs(text):
            for start, end in flagged(prose):
                count += 1
                print(f"{name}:{lines[start]}: {prose[start:end]}")
    print(f"{count} stock phrase{'' if count == 1 else 's'} found")


main()
