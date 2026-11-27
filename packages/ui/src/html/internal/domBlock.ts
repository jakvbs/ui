/**
 * What the browser host does with blocks: copying a block's tree, and finding the handler of an
 * element inside a block when an event comes. `Html.block` registers it with `register`, so an
 * app without blocks carries none of it.
 */
import * as Block from "../../internal/block.ts"
import type * as Kernel from "../../internal/kernel.ts"
import type * as View from "../../View.ts"
import { blockSupport, type DomBlocks } from "./dom.ts"
import { bubblingEvents, ownEvents } from "./ownEvents.ts"

type Node = globalThis.Node & { $r?: Kernel.Rec }

// A block's root answers for the handlers of the elements inside it, found when the event comes.
// An element inside a block whose events don't bubble to the root, or that the drag and pointer
// handling looks up as it goes, holds the rec itself.
const nearEvents: ReadonlySet<string> = new Set([
  "dragenter",
  "dragleave",
  "dragover",
  "drop",
  "pointermove",
  "dragstart",
  "dragend"
])
const holdsOwn = (name: string): boolean =>
  !bubblingEvents.has(name) || ownEvents.has(name) || nearEvents.has(name)

// The path of `node` from a block's root, as `Block.EventSlot.at`, or `undefined` outside it.
const pathIn = (
  root: globalThis.Node,
  node: globalThis.Node
): string | undefined => {
  let at = ""
  while (node !== root) {
    let index = 0
    for (
      let sibling = node.previousSibling;
      sibling !== null;
      sibling = sibling.previousSibling
    ) index++
    at = at === "" ? String(index) : index + "." + at
    const parent = node.parentNode
    if (parent === null) return undefined
    node = parent
  }
  return at
}

const element: DomBlocks["element"] = (rec, node) => {
  const at = pathIn(rec.node, node)
  if (at === undefined) return undefined
  const view = rec.v as View.Block<any>
  let handlers: Record<string, unknown> | undefined
  let eventOptions: Record<string, View.EventOptions> | undefined
  for (const event of Block.compiledOf(view.block).events) {
    if (event.at !== at) continue
    ;(handlers ??= {})[event.name] = event.dynamic
      ? Block.call(event.value as Function, view)
      : event.value
    if (event.options !== undefined) {
      ;(eventOptions ??= {})[event.name] = event.options
    }
  }
  return handlers === undefined
    ? undefined
    : { handlers: handlers as any, eventOptions: eventOptions ?? {} }
}

const innermost: DomBlocks["innermost"] = (rec, path, from, index, type) => {
  const root = path[index]!
  const byEvent = Block.compiledOf((rec.v as View.Block<any>).block).byEvent
  for (let inner = from; inner < index; inner++) {
    const at = pathIn(root, path[inner]!)
    if (at !== undefined && byEvent.has(at + " " + type)) return path[inner]
  }
  return undefined
}

const childAt = (node: globalThis.Node, index: number): globalThis.Node => {
  let child = node.firstChild!
  while (index-- > 0) child = child.nextSibling!
  return child
}

const make: DomBlocks["make"] = (host, listen) => {
  // The elements inside each block that hold its rec themselves, by their paths.
  const nearPaths = new WeakMap<
    Block.Compiled,
    ReadonlyArray<ReadonlyArray<number>>
  >()
  return {
    proto(template, compiled) {
      // Made with the host's own methods, so its fixed attributes are checked as an element's.
      const build = (
        view: View.Node<any, any>,
        parent?: globalThis.Node
      ): globalThis.Node => {
        if (view._tag === "Text") return host.createText(view.text)
        const element = view as View.Element<any, any>
        if (element.tag.toLowerCase() === "form") {
          throw new Error(
            "Html.block: a block can't hold a <form>; put the form around it"
          )
        }
        const node = host.createElement(element.tag, parent)
        host.createAttrs!(node, element.tag, element.attrs)
        for (const child of element.children) node.appendChild(build(child, node))
        for (const name in element.handlers) listen(name)
        if (element.eventOptions.dragstart !== undefined) listen("dragend")
        return node
      }
      const near: Array<ReadonlyArray<number>> = []
      for (const event of compiled.events) {
        if (
          event.path.length > 0 && holdsOwn(event.name) &&
          !near.some((path) => path.join(".") === event.at)
        ) near.push(event.path)
      }
      nearPaths.set(compiled, near)
      return build(template)
    },
    clone: (proto) => proto.cloneNode(true),
    childAt,
    attach(root, rec, compiled) {
      ;(root as Node).$r = rec
      const near = nearPaths.get(compiled)
      if (near === undefined || near.length === 0) return
      for (const path of near) {
        let node = root
        for (const index of path) node = childAt(node, index)
        ;(node as Node).$r = rec
      }
    }
  }
}

/**
 * Lets browser hosts made from now on copy a block's tree. Called by `Html.block`.
 *
 * @internal
 */
export const register = (): void => {
  blockSupport.run ??= { make, element, innermost }
}
