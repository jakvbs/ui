import * as View from "../View.ts"

// A block's blueprint runs once, with stand-ins for its slots. A slot that takes a string stands in
// as a marker string, which survives what the builder does with strings: joining class tokens,
// merging text, building a style. A property and a handler stand in as objects that carry their
// slot. Reading the built tree back gives the fixed tree and where each slot writes.

const open = "\uE000"
const close = "\uE001"
const markers = /\uE000(\d+)\uE001/g
const hasMarker = (value: string): boolean => value.includes(open)

const propSlot = Symbol.for("@effect/ui/Block/prop")
const eventSlot = Symbol.for("@effect/ui/Block/on")

/** A slot's kind: what it writes. @internal */
export const Kind = { Text: 0, Attr: 1, Prop: 2 } as const

/** @internal */
export type Kind = typeof Kind[keyof typeof Kind]

/**
 * Where one slot writes and how its value is made: by `value` alone, or by joining `parts`, the
 * fixed strings and the slot functions between them.
 *
 * @internal
 */
export interface Slot {
  readonly kind: Kind
  /** The node written: `-1` for the block's root, otherwise an index into `Compiled.paths`. */
  readonly node: number
  /** The attribute's or property's name. */
  readonly name: string
  readonly value: Function | undefined
  readonly parts: ReadonlyArray<string | Function> | undefined
  /** A class: its value is the tokens of its parts, and no tokens leaves the attribute out. */
  readonly tokens: boolean
}

/** One handler of an element of a block. @internal */
export interface EventSlot {
  /** The element's path from the root: its child indices joined with `.`, `""` for the root. */
  readonly at: string
  readonly path: ReadonlyArray<number>
  readonly name: string
  /** The slot's function of the arguments, or the handler itself when it's fixed. */
  readonly value: unknown
  readonly dynamic: boolean
  readonly options: View.EventOptions | undefined
}

/** A block's blueprint, read once. @internal */
export interface Compiled {
  readonly tag: string
  /**
   * The fixed tree: fixed attributes and text, with an empty text node where a text slot writes.
   * Handlers are kept by name with their options, for a host to know the events a block listens
   * to. Its properties are slots.
   */
  readonly template: View.Element<any, never>
  readonly paths: ReadonlyArray<ReadonlyArray<number>>
  readonly slots: ReadonlyArray<Slot>
  readonly events: ReadonlyArray<EventSlot>
  /** The events by `at + " " + name`. */
  readonly byEvent: ReadonlyMap<string, EventSlot>
  /** The names of the properties the slots write. */
  readonly props: ReadonlyArray<string>
  /** What hosts made of the template, by the host's `proto` function. */
  readonly protos: WeakMap<object, unknown>
  readonly plan: Plan
}

/** A block's tree, with where its slots write. @internal */
export interface Plan {
  readonly tag: string
  readonly attrs: Readonly<Record<string, string>>
  readonly attrSlots: ReadonlyArray<Slot>
  readonly propSlots: ReadonlyArray<Slot>
  readonly events: ReadonlyArray<EventSlot>
  readonly eventOptions: Readonly<Record<string, View.EventOptions>>
  readonly children: ReadonlyArray<Plan | string | Slot>
}

interface Registered {
  readonly kind: "text" | "class" | "attr" | "prop" | "on"
  readonly value: Function
}

const fail = (message: string): never => {
  throw new Error("Html.block: " + message)
}

/** The value of `f` for the block's arguments. @internal */
export const call = (f: Function, block: View.Block<any>): any =>
  block.args === undefined
    ? f(block.a0, block.a1, block.a2)
    : f(...block.args)

/** Whether two uses of a block have the same arguments, compared with `Object.is`. @internal */
export const sameArgs = (a: View.Block<any>, b: View.Block<any>): boolean => {
  if (a.args === undefined) {
    return b.args === undefined && Object.is(a.a0, b.a0) &&
      Object.is(a.a1, b.a1) && Object.is(a.a2, b.a2)
  }
  const x = a.args
  const y = b.args
  if (y === undefined || x.length !== y.length) return false
  for (let index = 0; index < x.length; index++) {
    if (!Object.is(x[index], y[index])) return false
  }
  return true
}

const joinTokens = (value: string): string | undefined => {
  let out = ""
  for (const token of value.split(/\s+/)) {
    if (token !== "") out = out === "" ? token : out + " " + token
  }
  return out === "" ? undefined : out
}

/**
 * A slot's value for the block's arguments: a string for a text slot, a string or `undefined` for
 * an attribute, anything for a property.
 *
 * @internal
 */
export const valueOf = (slot: Slot, block: View.Block<any>): any => {
  const f = slot.value
  if (f !== undefined) {
    const value = call(f, block)
    switch (slot.kind) {
      case Kind.Text:
        return value == null ? "" : value
      case Kind.Attr:
        return slot.tokens ? (value || undefined) : (value ?? undefined)
      default:
        return value
    }
  }
  const parts = slot.parts!
  let out = ""
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!
    if (typeof part === "string") out += part
    else {
      const value = call(part, block)
      if (value != null && value !== false) out += value
    }
  }
  return slot.tokens ? joinTokens(out) : out
}

const nullHandler = () =>
  fail("a slot's stand-in was used outside the blueprint that made it")

/** Reads a blueprint. @internal */
export const compile = (
  build: (slots: View.Slots<any, any>) => View.Content<any, any>
): Compiled => {
  const registered: Array<Registered> = []
  const mark = (kind: Registered["kind"], value: Function): string => {
    if (typeof value !== "function") {
      fail("a slot takes a function of the block's arguments")
    }
    registered.push({ kind, value })
    return open + (registered.length - 1) + close
  }
  const slotsApi: View.Slots<any, any> = {
    text: (value) => mark("text", value),
    class: (value) => mark("class", value),
    attr: (value) => mark("attr", value),
    prop: (value) => {
      mark("prop", value)
      return { [propSlot]: registered.length - 1 } as any
    },
    on: (value) => {
      mark("on", value)
      return Object.assign(() => nullHandler(), {
        [eventSlot]: registered.length - 1
      }) as any
    }
  }
  const root = View.toNode(build(slotsApi))
  if (root._tag !== "Element") return fail("a blueprint returns one element")
  const paths: Array<ReadonlyArray<number>> = []
  const slots: Array<Slot> = []
  const events: Array<EventSlot> = []
  const props = new Set<string>()
  const used = new Set<number>()

  const fnOf = (index: string): Function => {
    const entry = registered[Number(index)]
    if (entry === undefined) {
      fail(
        "the text " + JSON.stringify(index) + " looks like a slot but isn't one"
      )
    }
    used.add(Number(index))
    return entry!.value
  }
  // The parts of a string with markers: fixed strings and slot functions, or the one function when
  // the string is a marker alone.
  const partsOf = (
    value: string
  ): {
    value: Function | undefined
    parts: Array<string | Function> | undefined
  } => {
    const parts: Array<string | Function> = []
    let last = 0
    for (const match of value.matchAll(markers)) {
      if (match.index > last) parts.push(value.slice(last, match.index))
      parts.push(fnOf(match[1]!))
      last = match.index + match[0].length
    }
    if (last < value.length) parts.push(value.slice(last))
    if (parts.some((part) => typeof part === "string" && part.includes(open))) {
      fail("a slot's stand-in was cut, as by slicing the string it is in")
    }
    return parts.length === 1 && typeof parts[0] === "function"
      ? { value: parts[0], parts: undefined }
      : { value: undefined, parts }
  }

  const walk = (
    element: View.Element<any, any>,
    path: ReadonlyArray<number>,
    isRoot: boolean
  ): { template: View.Element<any, never>; plan: Plan } => {
    const where = "<" + element.tag + ">"
    if (element.owned !== undefined && element.owned.length > 0) {
      fail(
        where +
          " holds a part of a headless component; a block holds only elements and text"
      )
    }
    if (element.mount !== undefined) {
      fail(where + " has an onMount; a block can't run mounts")
    }
    if (element.refKey !== undefined) {
      fail(where + " has a ref; a block's elements can't be refs")
    }
    if (element.elementKey !== undefined) {
      fail(where + " has a key; key the block's use instead, with `keyed`")
    }
    if (hasMarker(element.tag)) fail("a slot can't name an element")
    let node = -2
    const nodeIndex = () => {
      if (node === -2) {
        node = isRoot ? -1 : paths.length
        if (!isRoot) paths.push(path)
      }
      return node
    }
    const attrs: Record<string, string> = {}
    let fixedAttrs = false
    const attrSlots: Array<Slot> = []
    for (const name in element.attrs) {
      const value = element.attrs[name]!
      if (hasMarker(name)) fail("a slot can't name an attribute")
      if (!hasMarker(value)) {
        attrs[name] = value
        fixedAttrs = true
        continue
      }
      const { parts, value: f } = partsOf(value)
      const slot: Slot = {
        kind: Kind.Attr,
        node: nodeIndex(),
        name,
        value: f,
        parts,
        tokens: name === "class"
      }
      attrSlots.push(slot)
      slots.push(slot)
    }
    const propSlots: Array<Slot> = []
    for (const name in element.props) {
      const value = element.props[name] as any
      const index = typeof value === "object" && value !== null
        ? value[propSlot]
        : undefined
      const slot: Slot = {
        kind: Kind.Prop,
        node: nodeIndex(),
        name,
        // A fixed property is a slot whose value never changes: a copied node doesn't have it.
        value: index === undefined ? () => value : fnOf(String(index)),
        parts: undefined,
        tokens: false
      }
      props.add(name)
      propSlots.push(slot)
      slots.push(slot)
    }
    const at = path.join(".")
    const own: Array<EventSlot> = []
    const handlers: Record<string, unknown> = {}
    for (const name in element.handlers) {
      const handler = element.handlers[name] as any
      const index = typeof handler === "function"
        ? handler[eventSlot]
        : undefined
      const event: EventSlot = {
        at,
        path,
        name,
        value: index === undefined ? handler : fnOf(String(index)),
        dynamic: index !== undefined,
        options: element.eventOptions[name]
      }
      handlers[name] = event
      own.push(event)
      events.push(event)
    }
    const kids: Array<View.Node<any, never>> = []
    const planKids: Array<Plan | string | Slot> = []
    const views = element.children
    for (let index = 0; index < views.length; index++) {
      const child = views[index]!
      const childPath = [...path, index]
      switch (child._tag) {
        case "Text": {
          if (!hasMarker(child.text)) {
            kids.push(child)
            planKids.push(child.text)
            break
          }
          const { parts, value: f } = partsOf(child.text)
          const slot: Slot = {
            kind: Kind.Text,
            node: paths.length,
            name: "",
            value: f,
            parts,
            tokens: false
          }
          paths.push(childPath)
          slots.push(slot)
          // The text node a text slot writes, empty until it's written.
          kids.push({ _tag: "Text", text: "" })
          planKids.push(slot)
          break
        }
        case "Element": {
          const made = walk(child, childPath, false)
          kids.push(made.template)
          planKids.push(made.plan)
          break
        }
        default:
          fail(
            where + " holds a " + (child._tag === "Child"
              ? "child component"
              : child._tag.toLowerCase()) +
              "; a block holds only elements and text, and changes only through its slots"
          )
      }
    }
    return {
      template: {
        _tag: "Element",
        tag: element.tag,
        elementKey: undefined,
        attrs: fixedAttrs ? attrs : View.noFields,
        props: View.noFields,
        handlers: own.length > 0 ? handlers as any : View.noFields,
        eventOptions: element.eventOptions,
        refKey: undefined,
        mount: undefined,
        children: kids
      },
      plan: {
        tag: element.tag,
        attrs: fixedAttrs ? attrs : View.noFields,
        attrSlots,
        propSlots,
        events: own,
        eventOptions: element.eventOptions,
        children: planKids
      }
    }
  }
  const { plan, template } = walk(root, [], true)
  for (let index = 0; index < registered.length; index++) {
    if (!used.has(index)) {
      fail(
        "a slot." + registered[index]!.kind +
          " isn't in the tree; a slot's stand-in goes where its value does, " +
          "unchanged"
      )
    }
  }
  return {
    tag: root.tag,
    template,
    paths,
    slots,
    events,
    byEvent: new Map(
      events.map((event) => [event.at + " " + event.name, event])
    ),
    props: [...props],
    protos: new WeakMap(),
    plan
  }
}

const expansions = new WeakMap<View.Block<any>, View.Element<any, never>>()
const sources = new WeakMap<View.Element<any, any>, View.Block<any>>()

/**
 * The block a tree came from, when `expand` made it.
 *
 * @internal
 */
export const sourceOf = (
  element: View.Element<any, any>
): View.Block<any> | undefined => sources.get(element)

const expandPlan = (
  plan: Plan,
  block: View.Block<any>,
  key: string | undefined
): View.Element<any, never> => {
  let attrs = plan.attrs
  if (plan.attrSlots.length > 0) {
    const out: Record<string, string> = { ...attrs }
    for (const slot of plan.attrSlots) {
      const value = valueOf(slot, block)
      if (value === undefined) delete out[slot.name]
      else out[slot.name] = value
    }
    attrs = Object.keys(out).length === 0 ? View.noFields : out
  }
  let props: Readonly<Record<string, unknown>> = View.noFields
  if (plan.propSlots.length > 0) {
    const out: Record<string, unknown> = {}
    for (const slot of plan.propSlots) out[slot.name] = valueOf(slot, block)
    props = out
  }
  let handlers: Readonly<Record<string, View.Handler<any, any>>> = View.noFields
  if (plan.events.length > 0) {
    const out: Record<string, View.Handler<any, any>> = {}
    for (const event of plan.events) {
      out[event.name] = event.dynamic
        ? call(event.value as Function, block)
        : event.value
    }
    handlers = out
  }
  const children: Array<View.Node<any, never>> = []
  for (const child of plan.children) {
    if (typeof child === "string") children.push({ _tag: "Text", text: child })
    else if ("kind" in child) {
      children.push({ _tag: "Text", text: valueOf(child, block) })
    } else children.push(expandPlan(child, block, undefined))
  }
  return {
    _tag: "Element",
    tag: plan.tag,
    elementKey: key,
    attrs,
    props,
    handlers,
    eventOptions: plan.eventOptions,
    refKey: undefined,
    mount: undefined,
    children
  }
}

/**
 * The element tree a use of a block stands for, with its slots' values: what a host that doesn't
 * copy trees renders, and what a query of a view reads. A text slot is a text node even when
 * empty, so the tree keeps its shape.
 *
 * @internal
 */
export const expand = (block: View.Block<any>): View.Element<any, never> => {
  let out = expansions.get(block)
  if (out === undefined) {
    out = expandPlan(compiledOf(block.block).plan, block, block.key)
    expansions.set(block, out)
    sources.set(out, block)
  }
  return out
}

/** A block's blueprint, read the first time it's needed. @internal */
export const compiledOf = (def: View.BlockDef<any, any>): Compiled =>
  (def as any)["~compiled"] ??= compile((def as any)["~build"])

class BlockNode {
  readonly _tag = "Block"
  readonly block: View.BlockDef<any, any>
  readonly key: string | undefined
  readonly a0: unknown
  readonly a1: unknown
  readonly a2: unknown
  readonly args: ReadonlyArray<unknown> | undefined
  constructor(
    block: View.BlockDef<any, any>,
    key: string | undefined,
    a0: unknown,
    a1: unknown,
    a2: unknown,
    args: ReadonlyArray<unknown> | undefined
  ) {
    this.block = block
    this.key = key
    this.a0 = a0
    this.a1 = a1
    this.a2 = a2
    this.args = args
  }
}

/**
 * Declares a block from its blueprint: `build` makes the tree, given the slots.
 *
 * @internal
 */
export const define = <Msg, Args extends ReadonlyArray<unknown>>(
  build: (slots: View.Slots<Msg, Args>) => View.Content<Msg, any>
): View.BlockDef<Msg, Args> => {
  const def: any = function(
    this: unknown,
    a0?: unknown,
    a1?: unknown,
    a2?: unknown
  ) {
    return arguments.length > 3
      ? new BlockNode(
        def,
        undefined,
        undefined,
        undefined,
        undefined,
        Array.prototype.slice.call(arguments)
      )
      : new BlockNode(def, undefined, a0, a1, a2, undefined)
  }
  def.keyed = function(key: string, a0?: unknown, a1?: unknown, a2?: unknown) {
    return arguments.length > 4
      ? new BlockNode(
        def,
        key,
        undefined,
        undefined,
        undefined,
        Array.prototype.slice.call(arguments, 1)
      )
      : new BlockNode(def, key, a0, a1, a2, undefined)
  }
  def["~build"] = build
  def["~expand"] = expand
  def["~tag"] = () => compiledOf(def).tag
  return def
}
