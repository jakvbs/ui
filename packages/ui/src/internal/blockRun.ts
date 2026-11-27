import type * as View from "../View.ts"
import * as Block from "./block.ts"
import * as Kernel from "./kernel.ts"

// What the runtime does with a block: `Html.block` registers it, so the kernel holds none of it
// until an app declares a block.

/**
 * The rec of a block a host copied: its root is `node`, and `s` holds the nodes its slots write,
 * by `Compiled.paths`.
 *
 * @internal
 */
export class BlockRec extends Kernel.Rec {
  declare s: Array<unknown>
  constructor(
    v: View.Block<any>,
    node: unknown,
    inst: Kernel.Instance,
    s: Array<unknown>
  ) {
    super(v, node, undefined, inst)
    this.s = s
  }
}

const writeSlot = (
  host: Kernel.Host,
  slot: Block.Slot,
  node: unknown,
  value: any,
  previous: any
): void => {
  switch (slot.kind) {
    case Block.Kind.Text:
      host.setText(node, value)
      break
    case Block.Kind.Attr:
      host.setAttr(node, slot.name, value, previous)
      break
    default:
      host.setProp(node, slot.name, value)
  }
}

const createBlock = (
  inst: Kernel.Instance,
  host: Kernel.Host,
  blocks: Kernel.BlockHost,
  view: View.Block<any>
): Kernel.Rec => {
  const compiled = Block.compiledOf(view.block)
  // Made even for adopted nodes: making it readies the host for the block's events.
  let proto = compiled.protos.get(blocks.proto)
  if (proto === undefined) {
    compiled.protos.set(
      blocks.proto,
      proto = blocks.proto(compiled.template, compiled)
    )
  }
  let root = blocks.adopt?.(compiled)
  const fresh = root === undefined
  if (fresh) root = blocks.clone(proto)
  const paths = compiled.paths
  const nodes: Array<unknown> = new Array(paths.length)
  for (let index = 0; index < paths.length; index++) {
    const path = paths[index]!
    let node = root
    for (let step = 0; step < path.length; step++) {
      node = blocks.childAt(node, path[step]!)
    }
    nodes[index] = node
  }
  const rec = new BlockRec(view, root, inst, nodes)
  const slots = compiled.slots
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index]!
    const value = Block.valueOf(slot, view)
    // A copy has the template's values: no text, no attribute. Adopted nodes have the server's.
    if (
      !fresh || slot.kind === Block.Kind.Prop ||
      value !== (slot.kind === Block.Kind.Text ? "" : undefined)
    ) {
      writeSlot(
        host,
        slot,
        slot.node < 0 ? root : nodes[slot.node],
        value,
        undefined
      )
    }
  }
  rec.plain = plainBlock(host, compiled)
  if (compiled.events.length > 0) blocks.attach(root, rec, compiled)
  return rec
}

// Whether `restore` would find nothing to restore in a block: no slot writes a controlled property.
const plainBlock = (host: Kernel.Host, compiled: Block.Compiled): boolean => {
  const props = compiled.props
  if (props.length === 0) return true
  const controlled = host.controlled
  if (controlled === undefined) return false
  for (let index = 0; index < props.length; index++) {
    if (controlled.has(props[index]!)) return false
  }
  return true
}

const patchBlock = (
  host: Kernel.Host,
  rec: Kernel.Rec,
  prev: View.Block<any>,
  view: View.Block<any>
): void => {
  if (Block.sameArgs(prev, view)) {
    if (!rec.plain) restoreBlock(host, rec)
    return
  }
  rec.v = view
  const slots = Block.compiledOf(view.block).slots
  const nodes = (rec as BlockRec).s
  const controlled = host.controlled
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index]!
    const value = Block.valueOf(slot, view)
    const previous = Block.valueOf(slot, prev)
    if (
      value !== previous ||
      (slot.kind === Block.Kind.Prop && controlled?.has(slot.name) === true)
    ) {
      writeSlot(
        host,
        slot,
        slot.node < 0 ? rec.node : nodes[slot.node],
        value,
        previous
      )
    }
  }
}

const restoreBlock = (host: Kernel.Host, rec: Kernel.Rec): void => {
  const view = rec.v as View.Block<any>
  const slots = Block.compiledOf(view.block).slots
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index]!
    if (slot.kind === Block.Kind.Prop && host.controlled!.has(slot.name)) {
      host.setProp(
        slot.node < 0 ? rec.node : (rec as BlockRec).s[slot.node],
        slot.name,
        Block.valueOf(slot, view)
      )
    }
  }
}

const create = (inst: Kernel.Instance, view: View.Block<any>): Kernel.Rec => {
  const host = inst.tree.host
  return host.block === undefined
    // A host that doesn't copy trees renders the element tree the block stands for.
    ? Kernel.create(inst, Block.expand(view))
    : createBlock(inst, host, host.block, view)
}

const patch = (
  inst: Kernel.Instance,
  old: Kernel.Rec,
  prev: View.Node<any, any>,
  view: View.Block<any>
): void => {
  if (prev._tag === "Block") return patchBlock(inst.tree.host, old, prev, view)
  // The rec is of the element tree the block stands for.
  const source = Block.sourceOf(prev as View.Element<any, any>)
  if (
    source !== undefined && source.block === view.block &&
    Block.sameArgs(source, view)
  ) {
    if (inst.tree.host.controlled !== undefined) {
      Kernel.restore(inst.tree.host, old)
    }
    return
  }
  Kernel.patchElement(
    inst,
    old,
    prev as View.Element<any, any>,
    Block.expand(view)
  )
}

const run: Kernel.BlockRun = { create, patch, restore: restoreBlock }

/**
 * Lets the kernel render blocks. Called by `Html.block`, before any block can be in a view.
 *
 * @internal
 */
export const register = (): void => {
  Kernel.blocks.run ??= run
}
