// @vitest-environment happy-dom
import { UiSchema, View } from "@effect/ui"
import { BrowserHost, Html, HtmlServer } from "@effect/ui/html"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

const tick = Effect.promise(() =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))
)

const container = () =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const app = document.createElement("div")
      document.body.appendChild(app)
      return app
    }),
    (app) => Effect.sync(() => app.remove())
  )

interface Row {
  readonly id: number
  readonly label: string
}

const RowSchema = Schema.Struct({ id: Schema.Number, label: Schema.String })

const Message = UiSchema.TaggedEnum({
  Set: { rows: Schema.Array(RowSchema) },
  Select: { id: Schema.Number }
})

const RowBlock = Html.block<
  typeof Message.Type,
  [row: Row, selected: boolean]
>((h, slot) =>
  h.li.class(slot.class((_, selected) => selected && "danger")).on(
    "click",
    slot.on((row) => Message.Select({ id: row.id }))
  ).children(slot.text((row) => row.label))
)

const List = Html.component({
  name: "List",
  model: Schema.Struct({
    rows: Schema.Array(RowSchema),
    selected: Schema.Number
  }),
  message: Message
})

type Render = "element" | "block" | "lazy" | "mixed"

const rowElement = <M>(h: Html.H<M>, row: Row, selected: boolean) =>
  h.li.key(String(row.id)).class(selected && "danger").children(row.label)

const makeList = (rows: ReadonlyArray<Row>, render: Render) =>
  List.make({
    init: () => ({ rows, selected: 0 }),
    update: ($, message) =>
      Message.match(message, {
        Set: ({ rows }) => ({ ...$.model, rows }),
        Select: ({ id }) => ({ ...$.model, selected: id })
      }),
    view: (h, model) => {
      const selected = (row: Row) => row.id === model.selected
      switch (render) {
        case "element":
          return h.ul.children(
            h.keyed(model.rows, (row) => rowElement(h, row, selected(row)))
          )
        case "block":
          return h.ul.children(
            h.keyed(
              model.rows,
              (row) => RowBlock.keyed(String(row.id), row, selected(row))
            )
          )
        case "lazy":
          return h.ul.children(
            h.keyed(
              model.rows,
              (row) => h.lazy(rowElement, row, selected(row))
            )
          )
        case "mixed":
          return h.ul.children(
            h.li.key("first").children("first"),
            h.keyed(model.rows, (row) => rowElement(h, row, selected(row))),
            false
          )
      }
    }
  })

const rows3: ReadonlyArray<Row> = [
  { id: 1, label: "one" },
  { id: 2, label: "two" },
  { id: 3, label: "three" }
]

const items = (app: Element) => [...app.querySelectorAll("li")]
const labels = (app: Element) => items(app).map((li) => li.textContent)

describe("h.keyed", () => {
  it("is used as children as it is, and a copy of an array you built is not", () => {
    const h = View.makeHelper<never, {}>({}, undefined)
    const list = h.keyed([1], (n) => View.text(String(n)))
    assert.strictEqual<unknown>(View.children([list]), list)
    // Text beside text is not normal, so `children` merges it.
    const texts = h.keyed([1, 2], (n) => View.text(String(n)))
    assert.deepStrictEqual(View.children([texts]), [View.text("12")])
    const built = [View.text("1"), View.text("2")]
    assert.notStrictEqual(View.children([built]), built)
    // With other content, it is flattened and its text merged as any array.
    assert.deepStrictEqual(View.children([list, View.text("3")]), [
      View.text("13")
    ])
  })

  for (const render of ["element", "block", "lazy", "mixed"] as const) {
    it.effect(`moves, inserts and removes ${render} rows, keeping their nodes`, () =>
      Effect.gen(function*() {
        const app = yield* container()
        const root = yield* BrowserHost.mountEffect(
          makeList(rows3, render),
          {},
          app
        )
        const head = render === "mixed" ? ["first"] : []
        assert.deepStrictEqual(labels(app), [...head, "one", "two", "three"])
        const before = items(app).slice(head.length)
        root.send(
          Message.Set({
            rows: [rows3[2]!, { id: 4, label: "four" }, rows3[0]!]
          })
        )
        yield* tick
        assert.deepStrictEqual(labels(app), [...head, "three", "four", "one"])
        const after = items(app).slice(head.length)
        assert.strictEqual(after[0], before[2])
        assert.strictEqual(after[2], before[0])
        assert.isFalse(before[1]!.isConnected)
        root.send(Message.Select({ id: 1 }))
        yield* tick
        assert.strictEqual(after[2]!.className, "danger")
        assert.strictEqual(after[0]!.className, "")
        root.send(Message.Set({ rows: [] }))
        yield* tick
        assert.deepStrictEqual(labels(app), head)
      }).pipe(Effect.scoped))
  }

  it.effect("sends a block row's message on click", () =>
    Effect.gen(function*() {
      const app = yield* container()
      yield* BrowserHost.mountEffect(makeList(rows3, "block"), {}, app)
      items(app)[1]!.click()
      yield* tick
      assert.strictEqual(items(app)[1]!.className, "danger")
    }).pipe(Effect.scoped))

  it.effect("renders the same HTML on the server as a mapped array", () =>
    Effect.gen(function*() {
      const { html: keyed } = yield* HtmlServer.renderToHtml(
        makeList(rows3, "element"),
        {}
      )
      const { html: block } = yield* HtmlServer.renderToHtml(
        makeList(rows3, "block"),
        {}
      )
      const expected = "<ul><li>one</li><li>two</li><li>three</li></ul>"
      assert.include(keyed, expected)
      assert.include(block, expected)
    }))
})
