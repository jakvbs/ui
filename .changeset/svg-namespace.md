---
"@effect/ui": patch
---

An element placed inside an `svg`, until a `foreignObject`, is now created in the SVG namespace, so a `title`, an `a` or a `style` there works: an SVG `title` shows its tooltip. Outside an `svg` and inside a `foreignObject` they stay HTML. A fresh mount and the nodes a hydrated tree creates both get it. `Renderer.Host.createElement` gets the node the element will be placed in, when the renderer knows it.
