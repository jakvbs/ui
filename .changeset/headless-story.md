---
"@effect/ui": minor
---

`Story.make`, `Story.start` and `Story.fromLog` take a headless component, such as an owner of shared state with no view, and type its steps by its Model, messages, props and events. `Component.Headless` carries its Model and message types, and `Component.Props`, `Component.Events`, `Component.Model` and `Component.Message` read them off a headless component.
