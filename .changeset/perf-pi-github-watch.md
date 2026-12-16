---
"@howaboua/pi-github-watch": patch
---

- Reduced pull request polling overhead by collapsing separate state, comment, review, and thread queries into a single GraphQL request.
