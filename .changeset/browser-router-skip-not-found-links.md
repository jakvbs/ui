---
"@effect/ui": patch
---

`BrowserRouter` now leaves links and GET forms that match only a catch-all `notFound` route to the browser instead of intercepting them as SPA navigations, while a reporting navigation block still hears them.
