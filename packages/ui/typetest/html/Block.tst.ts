import { UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { describe, expect, it } from "tstyche"

const Message = UiSchema.TaggedEnum({
  Select: { id: Schema.Number },
  Edited: { id: Schema.Number, value: Schema.String }
})
type Message = typeof Message.Type
type Row = { readonly id: number; readonly label: string }

const RowBlock = Html.block<Message, [row: Row, selected: boolean]>((h, slot) =>
  h.tr.class("row", slot.class((_, selected) => selected && "danger")).children(
    h.td.children("#", slot.text((row) => String(row.id))),
    h.td.children(
      h.a.on("click", slot.on((row) => Message.Select({ id: row.id })))
        .children(
          slot.text((row) => row.label)
        ),
      h.input.value(slot.prop((row) => row.label)).on(
        "input",
        slot.on((row) => ({ value }) => Message.Edited({ id: row.id, value }))
      )
    )
  )
)

describe("Html.block", () => {
  it("is called with its arguments and gives a block node of its messages", () => {
    expect(RowBlock).type.toBe<
      View.BlockDef<Message, [row: Row, selected: boolean]>
    >()
    expect(RowBlock({ id: 1, label: "a" }, true)).type.toBe<
      View.Block<Message>
    >()
    expect(RowBlock.keyed("1", { id: 1, label: "a" }, false)).type.toBe<
      View.Block<Message>
    >()
    expect(RowBlock).type.not.toBeCallableWith({ id: 1, label: "a" })
    expect(RowBlock).type.not.toBeCallableWith("1", true)
    expect(RowBlock.keyed).type.not.toBeCallableWith(
      { id: 1, label: "a" },
      true
    )
  })

  it("is a child of a view of the same messages, and of no other", () => {
    const h = {} as Html.H<Message>
    expect(h.tbody.children).type.toBeCallableWith([
      RowBlock({ id: 1, label: "a" }, true)
    ])
    const other = {} as Html.H<"other">
    expect(other.tbody.children).type.not.toBeCallableWith([
      RowBlock({ id: 1, label: "a" }, true)
    ])
  })

  it("types each slot's function by the block's arguments", () => {
    Html.block<Message, [row: Row, selected: boolean]>((h, slot) =>
      h.td.children(
        slot.text((row, selected) => {
          expect(row).type.toBe<Row>()
          expect(selected).type.toBe<boolean>()
          return row.label
        })
      )
    )
    Html.block<Message, [count: number]>((h, slot) =>
      // @ts-expect-error Type 'number' is not assignable to type 'string'
      h.td.children(slot.text((count) => count))
    )
    Html.block<Message, [count: number]>((h, slot) =>
      // @ts-expect-error Type 'string' is not assignable to type 'Handler<
      h.button.on("click", slot.on(() => "other"))
    )
    Html.block<Message, [id: number]>((h, slot) =>
      h.input.on(
        "input",
        slot.on((id) => (payload) => {
          expect(payload).type.toBe<Html.InputPayload>()
          return Message.Edited({ id, value: payload.value })
        })
      )
    )
  })

  it("takes no arguments by default", () => {
    const Static = Html.block<never>((h) => h.hr)
    expect(Static()).type.toBe<View.Block<never>>()
    expect(Static).type.not.toBeCallableWith(1)
  })
})

describe("h.keyed", () => {
  it("gives the nodes of a list's items, with the messages of what render makes", () => {
    const view = (h: Html.H<Message>, rows: ReadonlyArray<Row>) =>
      h.tbody.children(
        h.keyed(
          rows,
          (row, index) => RowBlock.keyed(String(row.id), row, index === 0)
        )
      )
    expect(view).type.toBeCallableWith({} as Html.H<Message>, [{
      id: 1,
      label: "a"
    }])
    const h = {} as Html.H<Message>
    expect(h.keyed([{ id: 1, label: "a" }], (row) => h.tr.key(String(row.id))))
      .type.toBe<
      ReadonlyArray<View.Node<Message, never>>
    >()
    // Text is not a list item: it can't have a key.
    expect(h.keyed).type.not.toBeCallableWith([1], (n: number) => String(n))
  })
})
