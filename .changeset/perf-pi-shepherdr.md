---
"@howaboua/pi-shepherdr": patch
---

- Reduced CPU, disk, and RPC overhead when monitoring active worker sessions by using bounded prefix verification, persistent framed Core connections, and filtered event subscriptions.
- Replaced blocking synchronous Git calls during reviewer launches with parallel async checks so Pi stays responsive on large repositories.
