---
"@howaboua/pi-shepherdr": patch
---

- New reviewer profiles use the fetched upstream when the local base branch is strictly behind it, so reviews skip changes that have already landed. Explicit base choices still take precedence.
