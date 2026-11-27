// @vitest-environment happy-dom
import { UiSchema, View } from "@effect/ui"
import { BrowserHost, Html, HtmlHydrate, HtmlServer } from "@effect/ui/html"
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

const tick = Effect.promise(() =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))
)

const container = (html = "") =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const app = document.createElement("div")
      app.innerHTML = html
      document.body.appendChild(app)
      return app
    }),
    (app) => Effect.sync(() => app.remove())
  )

interface Row {
  readonly id: number
  readonly label: string
}

const Message = UiSchema.TaggedEnum({
  Set: {
    rows: Schema.Array(
      Schema.Struct({ id: Schema.Number, label: Schema.String })
    )
  },
  Select: { id: Schema.Number },
  Remove: { id: Schema.Number }
})
type Message = typeof Message.Type

// How often each slot ran, to tell a skipped patch from a written one. Each test counts its own
// block's, as tests of the file run concurrently.
const makeRowBlock = (calls = { id: 0, label: 0, selected: 0 }) =>
  Html.block<Message, [row: Row, selected: boolean]>((h, slot) =>
    h.tr.class(
      slot.class((_, selected) => (calls.selected++, selected && "danger"))
    ).children(
      h.td.class("col-md-1").children(
        slot.text((row) => (calls.id++, String(row.id)))
      ),
      h.td.class("col-md-4").children(
        h.a.on("click", slot.on((row) => Message.Select({ id: row.id })))
          .children(
            slot.text((row) => (calls.label++, row.label))
          )
      ),
      h.td.class("col-md-1").children(
        h.a.on("click", slot.on((row) => Message.Remove({ id: row.id })))
          .children(
            h.span.class("glyphicon", "glyphicon-remove").attr(
              "aria-hidden",
              "true"
            )
          )
      ),
      h.td.class("col-md-6")
    )
  )

const RowBlock = makeRowBlock()

interface Model {
  readonly rows: ReadonlyArray<Row>
  readonly selected: number
}

const Table = Html.component({
  name: "Table",
  model: Schema.Struct({
    rows: Schema.Array(
      Schema.Struct({ id: Schema.Number, label: Schema.String })
    ),
    selected: Schema.Number
  }),
  message: Message
})

const makeTable = (rows: ReadonlyArray<Row>, Rows = RowBlock) =>
  Table.make({
    init: (): Model => ({ rows, selected: 0 }),
    update: ($, message): Model =>
      Message.match(message, {
        Set: ({ rows }) => ({ ...$.model, rows }),
        Select: ({ id }) => ({ ...$.model, selected: id }),
        Remove: ({ id }) => ({
          ...$.model,
          rows: $.model.rows.filter((row) => row.id !== id)
        })
      }),
    view: (h, model) =>
      h.table.children(
        h.tbody.children(
          model.rows.map((row) =>
            Rows.keyed(String(row.id), row, row.id === model.selected)
          )
        )
      )
  })

const rows3: ReadonlyArray<Row> = [
  { id: 1, label: "one" },
  { id: 2, label: "two" },
  { id: 3, label: "three" }
]

const rowHtml = (row: Row, selected = false) =>
  `<tr${
    selected ? ` class="danger"` : ""
  }><td class="col-md-1">${row.id}</td>` +
  `<td class="col-md-4"><a>${row.label}</a></td>` +
  `<td class="col-md-1"><a><span class="glyphicon glyphicon-remove" aria-hidden="true"></span></a></td>` +
  `<td class="col-md-6"></td></tr>`

const trs = (app: Element) => [...app.querySelectorAll("tr")]
const labels = (app: Element) =>
  trs(app).map((tr) => tr.children[1]!.textContent)

describe("Html.block", () => {
  describe("BrowserHost", () => {
    it.effect("renders the tree with its slots, and the same DOM an element tree would", () =>
      Effect.gen(function*() {
        const app = yield* container()
        yield* BrowserHost.mountEffect(makeTable(rows3), {}, app)
        assert.strictEqual(
          app.innerHTML,
          `<table><tbody>${
            rows3.map((row) => rowHtml(row)).join("")
          }</tbody></table>`
        )
      }).pipe(Effect.scoped))

    it.effect("sends a slot's message on click, with the latest arguments, and patches only what changed", () =>
      Effect.gen(function*() {
        const app = yield* container()
        const calls = { id: 0, label: 0, selected: 0 }
        const root = yield* BrowserHost.mountEffect(
          makeTable(rows3, makeRowBlock(calls)),
          {},
          app
        )
        const before = trs(app)
        const span = before[1]!.querySelector("span")!
        ;(before[1]!.children[1]!.firstElementChild as HTMLElement).click()
        yield* tick
        assert.strictEqual(before[1]!.className, "danger")
        assert.deepStrictEqual(trs(app), before)
        // Clicking inside the remove link's span finds the link's handler.
        span.click()
        yield* tick
        assert.deepStrictEqual(labels(app), ["one", "three"])
        assert.deepStrictEqual(trs(app), [before[0], before[2]])
        // A row whose arguments are the same runs none of its slots.
        const counted = { ...calls }
        root.send(Message.Select({ id: 3 }))
        yield* tick
        assert.strictEqual(before[2]!.className, "danger")
        assert.strictEqual(
          calls.id - counted.id,
          2,
          "the selected row's id slot, with the new and the old arguments"
        )
        assert.strictEqual(calls.selected - counted.selected, 2)
      }).pipe(Effect.scoped))

    it.effect("moves, inserts and removes keyed blocks, keeping their nodes", () =>
      Effect.gen(function*() {
        const app = yield* container()
        const root = yield* BrowserHost.mountEffect(makeTable(rows3), {}, app)
        const [a, b, c] = trs(app)
        root.send(
          Message.Set({
            rows: [rows3[2]!, { id: 4, label: "four" }, rows3[0]!]
          })
        )
        yield* tick
        const after = trs(app)
        assert.deepStrictEqual(labels(app), ["three", "four", "one"])
        assert.strictEqual(after[0], c)
        assert.strictEqual(after[2], a)
        assert.isFalse(b!.isConnected)
        // A new label for the same id writes the text node in place.
        const text = after[0]!.children[1]!.firstElementChild!.firstChild
        root.send(Message.Set({ rows: [{ id: 3, label: "THREE" }, rows3[0]!] }))
        yield* tick
        assert.deepStrictEqual(labels(app), ["THREE", "one"])
        assert.strictEqual(
          after[0]!.children[1]!.firstElementChild!.firstChild,
          text
        )
        root.send(Message.Set({ rows: [] }))
        yield* tick
        assert.strictEqual(app.innerHTML, "<table><tbody></tbody></table>")
      }).pipe(Effect.scoped))

    it.effect("a block patches the element tree of the same tag and key it replaces", () =>
      Effect.gen(function*() {
        const app = yield* container()
        const Cell = Html.block<boolean, [label: string]>((h, slot) =>
          h.tr.class("row").children(h.td(slot.text((label) => label)))
        )
        const Switch = Html.component({
          name: "Switch",
          model: Schema.Boolean,
          message: Schema.Boolean
        }).make({
          init: () => false,
          update: (_, message) => message,
          view: (h, block) =>
            h.tbody(
              block
                ? Cell.keyed("1", "block")
                : h.tr.key("1").children(h.td("plain"))
            )
        })
        const root = yield* BrowserHost.mountEffect(Switch, {}, app)
        const tr = app.querySelector("tr")
        root.send(true)
        yield* tick
        assert.strictEqual(
          app.innerHTML,
          `<tbody><tr class="row"><td>block</td></tr></tbody>`
        )
        assert.strictEqual(app.querySelector("tr"), tr)
        root.send(false)
        yield* tick
        assert.strictEqual(
          app.innerHTML,
          `<tbody><tr><td>plain</td></tr></tbody>`
        )
      }).pipe(Effect.scoped))

    it.effect("writes parts of text and attributes, properties, fixed handlers and more than three arguments", () =>
      Effect.gen(function*() {
        const app = yield* container()
        const Field = Html.block<
          string,
          [a: string, b: string, c: string, value: string, on: boolean]
        >((h, slot) =>
          h.label.class("field", slot.class((_a, _b, _c, _v, on) => on && "on"))
            .attr(
              "title",
              slot.attr((a) => a) + "/" + slot.attr((_, b) => b)
            ).style({ color: slot.attr((_a, _b, c) => c) }).children(
              "Name: ",
              slot.text((a) => a),
              h.input.value(slot.prop((_a, _b, _c, value) => value)).on(
                "input",
                slot.on(() => ({ value }) => value)
              ),
              h.button.on("click", "fixed").children("go")
            )
        )
        const Form = Html.component({
          name: "Form",
          model: Schema.Array(Schema.String),
          message: Schema.String
        })
          .make({
            init: () => ["x"],
            update: ($, message) => [...$.model, message],
            view: (h, log) =>
              h.div(
                Field("a", "b", "red", log[log.length - 1]!, log.length > 1),
                h.output(log.join("|"))
              )
          })
        yield* BrowserHost.mountEffect(Form, {}, app)
        const label = app.querySelector("label")!
        const input = app.querySelector("input")!
        assert.strictEqual(
          label.outerHTML,
          `<label class="field" title="a/b" style="color:red">Name: a<input><button>go</button></label>`
        )
        assert.strictEqual(input.value, "x")
        app.querySelector("button")!.click()
        yield* tick
        assert.strictEqual(app.querySelector("output")!.textContent, "x|fixed")
        assert.strictEqual(label.className, "field on")
        assert.strictEqual(input.value, "fixed")
        input.value = "typed"
        input.dispatchEvent(new Event("input", { bubbles: true }))
        yield* tick
        assert.strictEqual(
          app.querySelector("output")!.textContent,
          "x|fixed|typed"
        )
      }).pipe(Effect.scoped))

    it.effect("checks a URL an attribute slot writes as an element's attribute is checked", () =>
      Effect.gen(function*() {
        const app = yield* container()
        const Link = Html.block<never, [href: string]>((h, slot) =>
          h.a.attr("href", slot.attr((href) => href)).children("link")
        )
        const Links = Html.component({
          name: "Links",
          model: Schema.String,
          message: Schema.String
        }).make({
          init: () => "javascript:alert(1)",
          update: (_, message) => message,
          view: (h, href) => h.div(Link(href))
        })
        const root = yield* BrowserHost.mountEffect(Links, {}, app)
        assert.isNull(app.querySelector("a")!.getAttribute("href"))
        root.send("/safe")
        yield* tick
        assert.strictEqual(
          app.querySelector("a")!.getAttribute("href"),
          "/safe"
        )
      }).pipe(Effect.scoped))

    it.effect("renders SVG elements in their namespace", () =>
      Effect.gen(function*() {
        const app = yield* container()
        const Dot = Html.block<never, [r: number]>((h, slot) =>
          h.svg.attr("viewBox", "0 0 10 10").children(
            h.circle.attr("r", slot.attr((r) => String(r)))
          )
        )
        const Dots = Html.component({
          name: "Dots",
          model: Schema.Number,
          message: Schema.Number
        }).make({
          init: () => 2,
          update: (_, message) => message,
          view: (h, r) => h.div(Dot(r))
        })
        const root = yield* BrowserHost.mountEffect(Dots, {}, app)
        const circle = app.querySelector("circle")!
        assert.strictEqual(circle.namespaceURI, "http://www.w3.org/2000/svg")
        assert.strictEqual(circle.getAttribute("r"), "2")
        root.send(4)
        yield* tick
        assert.strictEqual(circle.getAttribute("r"), "4")
      }).pipe(Effect.scoped))
  })

  describe("the blueprint", () => {
    it("rejects what a block can't hold, with what to do instead", () => {
      const Inner = Html.block<never, []>((h) => h.span("inner"))
      // The blueprint runs the first time the block is needed, here by reading its text.
      const render = (block: (h: any, slot: any) => any) => () =>
        View.textOf(Html.block<never, []>(block)())
      assert.throws(
        render((h) => h.div(Inner())),
        /a block holds only elements and text/
      )
      assert.throws(
        render((h) => h.ul(h.li.key("a"))),
        /key the block's use instead/
      )
      assert.throws(
        render((h, slot: any) => (slot.text(() => "x"), h.p("no slot"))),
        /isn't in the tree/
      )
      assert.throws(render((h) => [h.p("a"), h.p("b")]), /returns one element/)
    })
  })

  describe("HtmlServer and HtmlHydrate", () => {
    const tricky: ReadonlyArray<Row> = [
      { id: 1, label: "<script>alert(\"x\")</script> & co" },
      { id: 2, label: "" }
    ]

    it.effect("renders the element tree, escaping what the slots write", () =>
      Effect.gen(function*() {
        const rendered = yield* HtmlServer.renderToHtml(makeTable(tricky), {})
        assert.include(
          rendered.html,
          "<a>&lt;script&gt;alert(\"x\")&lt;/script&gt; &amp; co</a>"
        )
        const Quoted = Html.block<never, [title: string]>((h, slot) =>
          h.p.attr("title", slot.attr((t) => t))
        )
        const quoted = yield* HtmlServer.renderToHtml(
          Html.component({
            name: "Q",
            model: Schema.Null,
            message: Schema.Never
          }).make({
            init: () => null,
            update: ($) => $.model,
            view: (h) => h.div(Quoted("\"><img src=x onerror=alert(1)>"))
          }),
          {}
        )
        assert.include(
          quoted.html,
          `<p title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"></p>`
        )
      }))

    it.effect("adopts the server's nodes, an empty text slot included, and then patches and handles events", () =>
      Effect.gen(function*() {
        const Component = makeTable(tricky)
        const rendered = yield* HtmlServer.renderToHtml(Component, {})
        const app = yield* container(rendered.html)
        const server = [...app.querySelectorAll("*")]
        const root = yield* HtmlHydrate.hydrateEffect(
          Component,
          {},
          app,
          rendered.state
        )
        yield* root.adopted
        assert.deepStrictEqual([...app.querySelectorAll("*")], server)
        assert.deepStrictEqual(labels(app), [tricky[0]!.label, ""])
        ;(trs(app)[1]!.children[1]!.firstElementChild as HTMLElement).click()
        yield* tick
        assert.strictEqual(trs(app)[1]!.className, "danger")
        root.send(
          Message.Set({ rows: [tricky[0]!, { id: 2, label: "filled" }] })
        )
        yield* tick
        assert.deepStrictEqual(labels(app), [tricky[0]!.label, "filled"])
        assert.deepStrictEqual([...app.querySelectorAll("*")], server)
      }).pipe(Effect.scoped))

    it.effect("makes its nodes again when the server's don't have the block's shape", () =>
      Effect.gen(function*() {
        const Component = makeTable(rows3.slice(0, 1))
        const rendered = yield* HtmlServer.renderToHtml(Component, {})
        const app = yield* container(
          rendered.html.replace(`<td class="col-md-6"></td>`, "<td>extra</td>")
        )
        const root = yield* HtmlHydrate.hydrateEffect(
          Component,
          {},
          app,
          rendered.state
        )
        yield* root.adopted
        assert.strictEqual(
          app.querySelector("tbody")!.innerHTML,
          rowHtml(rows3[0]!)
        )
      }).pipe(Effect.scoped))
  })

  describe("test hosts", () => {
    it.effect("TestHost renders the element tree and clicks reach the slot's handler", () =>
      Effect.gen(function*() {
        const root = yield* TestHost.mount(makeTable(rows3), {})
        Locator.fire(root.get(Locator.text("two")), "click")
        yield* TestHost.settle
        assert.deepStrictEqual(
          root.all(Locator.tag("tr")).map((tr) => tr.attrs?.class ?? ""),
          ["", "danger", ""]
        )
        Locator.fire(root.all(Locator.tag("a"))[1]!, "click")
        yield* TestHost.settle
        assert.strictEqual(root.text(), "2two3three")
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())))

    it.effect("HtmlScene queries and clicks a block's elements", () =>
      Effect.gen(function*() {
        const scene = yield* HtmlScene.make(makeTable(rows3), {})
        const selected = Locator.attr("class", "danger")
        scene.click(Locator.text("two")).expect(selected).toHaveText("2two")
          .click(Locator.text("three")).expect(selected).toHaveText("3three")
          .expect(Locator.tag("tr")).toHaveCount(3)
      }))
  })
})
