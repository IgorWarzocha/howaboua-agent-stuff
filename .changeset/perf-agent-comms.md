---
"@howaboua/agent-comms": patch
---

- Reused persistent SQLite connections across requests and added conditional `304 Not Modified` polling with Notes UI diffing to reduce CPU, disk, and browser churn.
