---
"@effect/ui": minor
---

A component's `queries` entry takes `refetchInterval`: a `Duration.Input`, or a function of the Model, the props and every query's result that returns one or `undefined`. The cache entry polls at the shortest interval its query and its watchers ask for, so a component turns polling on and off from its state without new args: the entry stays, and turning it off fetches nothing. The server render, a Story and a Scene don't poll.
