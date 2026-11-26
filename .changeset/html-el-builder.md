---
"@effect/ui": minor
---

`h.el(tag)` in an HTML view now returns an `Html.Element`, so a tag the vocabulary doesn't name, such as `svg` or `path`, gets the HTML methods: `h.el("svg").class("icon").attr("viewBox", "0 0 24 24")`. Event payloads stay untyped and the node `unknown`, as for the core `h.el`, and an HTML `h` is still a `View.HelperBase`. A vocabulary sets the builder `h.el` starts from with `Vocabulary.el` and its type with `Elements.El`; `Html.el` and `Html.El` are the HTML ones.
