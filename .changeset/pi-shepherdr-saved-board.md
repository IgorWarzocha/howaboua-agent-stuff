---
"@howaboua/pi-shepherdr": patch
---

- Shepherdr can read saved Board memberships and child routes in sessions that still contain older `/root` references.
- Shepherdr now directs Pi to use Herdr Core for non-Pi agents, including when a message targets one through `agents`.
