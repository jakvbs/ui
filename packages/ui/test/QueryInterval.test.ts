import { Component, Query, UiSchema } from "@effect/ui"
import { Html, HtmlServer } from "@effect/ui/html"
import { Locator, Scene, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Cause, Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { TestClock } from "effect/testing"

/** A fresh query and components per test: the db is closed over. */
const makeApp = (options?: { readonly own?: "20 seconds" }) => {
  const db = { calls: 0, status: "running" }

  class GetJob extends Query.Service<GetJob>()("jobs/GetJob", {
    args: { id: Schema.String },
    success: Schema.String,
    error: Schema.Never,
    staleTime: 0,
    refetchInterval: options?.own
  }) {
    static readonly layer = this.toLayer(() =>
      Effect.sync(() => {
        db.calls++
        return `${db.status} ${db.calls}`
      }).pipe(Effect.delay("10 millis"))
    )
  }

  const MonitorMessage = UiSchema.TaggedEnum({
    Toggled: {},
    Renamed: { label: Schema.String }
  })
  /** Polls while its Model says so: the args stay the same, so one entry serves both. */
  const Monitor = Component.define({
    name: "Monitor",
    props: Schema.Struct({ every: Schema.optional(Schema.String) }),
    model: Schema.Struct({ polling: Schema.Boolean, label: Schema.String }),
    message: MonitorMessage,
    queries: {
      job: {
        query: GetJob,
        args: () => ({ id: "1" }),
        refetchInterval: ({ model, props }) =>
          model.polling
            ? (props.every ?? "5 seconds") as "5 seconds"
            : undefined
      }
    }
  }).make({
    init: () => ({ polling: false, label: "" }),
    update: ($, message) =>
      MonitorMessage.match(message, {
        Toggled: () => ({ ...$.model, polling: !$.model.polling }),
        Renamed: ({ label }) => ({ ...$.model, label })
      }),
    view: (h) =>
      h.el(
        "p",
        AsyncResult.match(h.queries.job, {
          onInitial: () => "loading",
          onSuccess: (success) => success.value,
          onFailure: () => "failed"
        })
      )
  })

  /** Polls every 5 seconds until the job it shows is done: the interval reads the entry's own result. */
  const UntilDone = Component.define({
    name: "UntilDone",
    model: Schema.Null,
    message: Schema.Never,
    queries: {
      job: {
        query: GetJob,
        args: () => ({ id: "1" }),
        refetchInterval: ({ queries }) =>
          AsyncResult.isSuccess(queries.job) &&
            queries.job.value.startsWith("done")
            ? undefined
            : "5 seconds"
      }
    }
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      h.el(
        "p",
        AsyncResult.isSuccess(h.queries.job) ? h.queries.job.value : "loading"
      )
  })

  /** A constant interval on the entry, for a query that has none of its own. */
  const Ticker = Component.define({
    name: "Ticker",
    model: Schema.Null,
    message: Schema.Never,
    queries: {
      job: {
        query: GetJob,
        args: () => ({ id: "1" }),
        refetchInterval: "5 seconds"
      }
    }
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      h.el(
        "p",
        AsyncResult.isSuccess(h.queries.job) ? h.queries.job.value : "loading"
      )
  })

  /** Polls at the interval its props give, or not at all. */
  const Poller = Component.define({
    name: "Poller",
    props: Schema.Struct({ every: Schema.String }),
    model: Schema.Null,
    message: Schema.Never,
    queries: {
      job: {
        query: GetJob,
        args: () => ({ id: "1" }),
        refetchInterval: ({ props }) =>
          props.every === "never" ? undefined : props.every as "5 seconds"
      }
    }
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => h.el("i", h.props.every)
  })

  /** Which pollers are mounted, as "key:every" each. */
  const BoardMessage = UiSchema.TaggedEnum({
    Set: { pollers: Schema.Array(Schema.String) }
  })
  const Board = Component.define({
    name: "Board",
    props: Schema.Struct({ pollers: Schema.Array(Schema.String) }),
    model: Schema.Array(Schema.String),
    message: BoardMessage
  }).make({
    init: ($) => $.props.pollers,
    update: (_, message) => message.pollers,
    view: (h, pollers) =>
      h.el(
        "div",
        pollers.map((poller) => {
          const [key, every] = poller.split(":")
          return Poller(h, { key, props: { every } })
        })
      )
  })

  return {
    db,
    GetJob,
    Monitor,
    MonitorMessage,
    UntilDone,
    Ticker,
    Board,
    BoardMessage,
    layer: Layer.mergeAll(GetJob.layer, Query.layer())
  }
}

const run = <A, E>(layer: Layer.Layer<any>, effect: Effect.Effect<A, E, any>) =>
  effect.pipe(
    Effect.provide(layer),
    Effect.scoped,
    Effect.provide(TestHost.layer())
  ) as Effect.Effect<A, E>

/** Starts what is due and lets the fetches finish: each fetcher sleeps 10 ms. */
const load = TestHost.settle.pipe(
  Effect.andThen(TestClock.adjust("10 millis")),
  Effect.andThen(TestHost.settle)
)

const triggers = (
  root: Pick<TestHost.TestRoot<any, any, any>, "fetches">
) => root.fetches().map((fetch) => fetch.trigger)

describe("a queries entry's refetchInterval", () => {
  it.effect("a constant polls a query that has no interval of its own", () => {
    const app = makeApp()
    return run(
      app.layer,
      Effect.gen(function*() {
        const root = yield* TestHost.mount(app.Ticker, {})
        yield* load
        assert.strictEqual(root.text(), "running 1")
        yield* TestClock.adjust("5 seconds")
        yield* load
        yield* TestClock.adjust("5 seconds")
        yield* load
        assert.deepStrictEqual(triggers(root), [
          "watch",
          "interval",
          "interval"
        ])
        assert.strictEqual(root.text(), "running 3")
      })
    )
  })

  it.effect("a function of the Model turns polling on and off without new args or a fetch on the toggle", () => {
    const app = makeApp()
    return run(
      app.layer,
      Effect.gen(function*() {
        const root = yield* TestHost.mount(app.Monitor, {})
        yield* load
        yield* TestClock.adjust("1 minute")
        yield* load
        // Off: nothing polls.
        assert.deepStrictEqual(triggers(root), ["watch"])
        // On: the entry settled a minute ago, longer than the interval, so it refetches at once.
        root.send(app.MonitorMessage.Toggled())
        yield* load
        assert.deepStrictEqual(triggers(root), ["watch", "interval"])
        assert.strictEqual(root.text(), "running 2")
        yield* TestClock.adjust("5 seconds")
        yield* load
        assert.deepStrictEqual(triggers(root), [
          "watch",
          "interval",
          "interval"
        ])
        // Another change of the Model keeps the interval: it still counts from the last settle.
        yield* TestClock.adjust("3 seconds")
        root.send(app.MonitorMessage.Renamed({ label: "x" }))
        yield* load
        assert.strictEqual(root.fetches().length, 3)
        yield* TestClock.adjust("2 seconds")
        yield* load
        assert.strictEqual(root.fetches().length, 4)
        // Off: no fetch for the toggle, and none after.
        root.send(app.MonitorMessage.Toggled())
        yield* load
        yield* TestClock.adjust("1 minute")
        yield* load
        assert.strictEqual(root.fetches().length, 4)
        assert.strictEqual(root.text(), "running 4")
        // One cache entry the whole time.
        assert.deepStrictEqual(
          new Set(root.fetches().map((fetch) => fetch.logKey)).size,
          1
        )
      })
    )
  })

  it.effect("a function of the entry's own result stops polling once the job is done", () => {
    const app = makeApp()
    return run(
      app.layer,
      Effect.gen(function*() {
        const root = yield* TestHost.mount(app.UntilDone, {})
        yield* load
        yield* TestClock.adjust("5 seconds")
        yield* load
        assert.strictEqual(root.text(), "running 2")
        app.db.status = "done"
        yield* TestClock.adjust("5 seconds")
        yield* load
        assert.strictEqual(root.text(), "done 3")
        yield* TestClock.adjust("1 minute")
        yield* load
        assert.deepStrictEqual(triggers(root), [
          "watch",
          "interval",
          "interval"
        ])
      })
    )
  })

  it.effect("the entry polls at the shortest interval its watchers and its query ask for", () => {
    const app = makeApp({ own: "20 seconds" })
    return run(
      app.layer,
      Effect.gen(function*() {
        const root = yield* TestHost.mount(app.Board, { pollers: ["a:never"] })
        yield* load
        const fetches = () => root.fetches().length
        assert.strictEqual(fetches(), 1)
        // The query's own 20 seconds.
        yield* TestClock.adjust("20 seconds")
        yield* load
        assert.strictEqual(fetches(), 2)
        // A watcher joins asking for 5 seconds: the entry polls at 5, counting from its last settle.
        yield* TestClock.adjust("2 seconds")
        root.send(app.BoardMessage.Set({ pollers: ["a:never", "b:5 seconds"] }))
        yield* load
        assert.strictEqual(fetches(), 2)
        yield* TestClock.adjust("3 seconds")
        yield* load
        assert.strictEqual(fetches(), 3)
        yield* TestClock.adjust("5 seconds")
        yield* load
        assert.strictEqual(fetches(), 4)
        // It leaves: back to the query's 20 seconds.
        root.send(app.BoardMessage.Set({ pollers: ["a:never"] }))
        yield* load
        yield* TestClock.adjust("15 seconds")
        yield* load
        assert.strictEqual(fetches(), 4)
        yield* TestClock.adjust("5 seconds")
        yield* load
        assert.strictEqual(fetches(), 5)
        // A watcher asking for longer than the query changes nothing.
        root.send(app.BoardMessage.Set({ pollers: ["a:1 minute"] }))
        yield* load
        yield* TestClock.adjust("20 seconds")
        yield* load
        assert.strictEqual(fetches(), 6)
        assert.deepStrictEqual(
          triggers(root),
          ["watch", "interval", "interval", "interval", "interval", "interval"]
        )
      })
    )
  })

  it.effect("a function that returns an interval that isn't one fails the instance", () => {
    const app = makeApp()
    return run(
      app.layer,
      Effect.gen(function*() {
        const root = yield* TestHost.mount(app.Board, {
          pollers: ["a:0 seconds"]
        })
        yield* load.pipe(Effect.catchTag("ChildFailed", () => Effect.void))
        yield* TestHost.expectFailure("/Board/Poller[a]")
        const failed = root.log().flatMap((entry) =>
          entry._tag === "Failed" ? [entry] : []
        )
        assert.deepStrictEqual(failed.map((entry) => entry.path), [
          "/Board/Poller[a]"
        ])
        assert.match(
          String(Cause.squash(failed[0]!.cause)),
          /Poller: the refetchInterval of queries\.job returned zero, a negative or a bare number under 1000/
        )
      })
    )
  })

  it.effect("a Story and a Scene take the result as given, and don't poll", () => {
    const app = makeApp()
    return Effect.gen(function*() {
      const story = yield* Story.make(app.Ticker, {})
      story.loaded("job", "done 1")
      assert.isTrue(AsyncResult.isSuccess(story.queries.job))
      const scene = yield* Scene.make(app.Ticker, {})
      scene.loaded("job", "done 1").expect(Locator.tag("p")).toHaveText(
        "done 1"
      )
      assert.strictEqual(app.db.calls, 0)
    })
  })

  it.live("the server render doesn't poll", () => {
    const app = makeApp()
    const Page = Html.component({
      name: "Page",
      model: Schema.Null,
      message: Schema.Never
    }).make({
      init: () => null,
      update: ($) => $.model,
      view: (h) => h.div(app.Ticker(h, { key: "t" }))
    })
    return Effect.gen(function*() {
      const rendered = yield* HtmlServer.renderToHtml(Page, {})
      assert.include(rendered.html, "running 1")
      yield* Effect.sleep("50 millis")
      assert.strictEqual(app.db.calls, 1)
    }).pipe(Effect.provide(app.layer))
  })

  it("a constant interval that isn't one fails the definition", () => {
    class Q extends Query.Service<Q>()("Q", {
      args: {},
      success: Schema.String,
      error: Schema.Never,
      staleTime: 0
    }) {}
    assert.throws(
      () =>
        Component.define({
          name: "Bad",
          model: Schema.Null,
          message: Schema.Never,
          queries: {
            q: { query: Q, args: () => ({}), refetchInterval: 500 }
          }
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) => h.el("p")
        }),
      /Bad: queries\.q has a refetchInterval that isn't positive, or is a bare number under 1000\. A bare number is milliseconds/
    )
  })
})
