// L019-virtual-docs: Virtual documents: a ref that stops above rules (a package as an object), variables in refs over
// the rule tree, dynamic dispatch. Its row is in DESIGN.md "Leaves".
//
// The extent of a rule-tree node that holds no rules is the object of its children's documents: a child holding
// rules contributes that rule set's value (a function contributes nothing, and neither does a rule set that is
// undefined), and a child holding no rules contributes its own extent, so an empty package, and a package whose
// rules are all undefined below it, still stand as `{}`. That is the `extent` hook.
//
// A variable segment over such a node (`data.a[x]`, `data[x]`, `data.test[x]` where a child is itself a package)
// ranges over the node's children in key order, each child then read by the ground ref that names it: dynamic
// dispatch. Reading the child by its ground ref, rather than materialising the whole extent first, keeps the
// rest of the ref honest: `data.a[x].q` answers from each child's `q` alone and never asks a sibling rule of
// `q` for its value, so a conflict there raises nothing, while `data.a[x]` itself does raise it. The variable
// is bound before the rest of the ref runs, so a later segment may name it again (`data.a[x][x]`).
//
// The evaluation core already walks a variable over a flat package of rules, and base data merged under a
// package is L020-base-virtual's, so this leaf stands in front of the core only where that walk cannot go: a
// child that is itself a package, or an empty base object at the node (`data: {}` still leaves `data[x]` to
// the rules). A base document with keys of its own at the node is left to the core and to L020.

import { evaluate, intercept } from '../core/eval.js';
import { defineHook } from '../core/registry.js';
import { childOf, nodeAt } from '../core/rule-tree.js';
import { askRule } from '../core/rule-values.js';
import { compare, isNumber, isObject, isString, objectOf } from '../core/value.js';
import './virtual-docs/undefined-refs.js';

// The document one child of a package contributes to the extent above it, or undefined when it contributes
// nothing: a function, or a rule set no definition gives a value.
function documentOf(node, ctx) {
  if (node.rules === null) return extent(node, ctx);
  if (node.rules.kind === 'function') return undefined;
  if (ctx.cache.has(node.rules)) return ctx.cache.get(node.rules);
  const value = askRule(node.rules.kind, 'value', node.rules, ctx);
  ctx.cache.set(node.rules, value);
  return value;
}

/** The extent of `node`: an object of every child's document, undefined children left out. */
function extent(node, ctx) {
  const pairs = [];
  for (const child of node.children.values()) {
    const value = documentOf(child, ctx);
    if (value !== undefined) pairs.push([child.key, value]);
  }
  return objectOf(pairs);
}

defineHook('extent', extent);

// The base document at the ground `path`, as the store reads it, or undefined where it holds nothing.
function baseAt(data, path) {
  let cur = data;
  for (const key of path) {
    if (!isObject(cur)) return undefined;
    cur = isString(key) ? cur.get(key) : isNumber(key) ? cur.get(key.text) : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

// The first unbound variable segment of `ref`, with the ground keys before it when every segment there is a
// constant or a bound variable (`keys` null when one is a ref or a call, to be evaluated first), or null when
// there is no such segment or a composite stands before it.
function openSegment(ref, env) {
  const keys = [];
  let ground = true;
  for (let i = 0; i < ref.path.length; i += 1) {
    const seg = ref.path[i];
    if (seg.kind === 'Scalar') keys.push(seg.value);
    else if (seg.kind === 'Var' && env.isBound(seg.name)) keys.push(env.lookup(seg.name));
    else if (seg.kind === 'Var') return { at: i, keys: ground ? keys : null, name: seg.name };
    else if (seg.kind === 'Ref' || seg.kind === 'Call') ground = false;
    else return null;
  }
  return null;
}

// Whether the core's walk over the children of `node` cannot answer, so this leaf must: a child that is
// itself a package stands below the variable, or an empty base object at the node hides the children from it.
function needsDispatch(node, base) {
  if (isObject(base)) return base.size === 0;
  if (base !== undefined) return false;
  return [...node.children.values()].some((child) => child.rules === null && child.children.size > 0);
}

const scalarOf = (value) => ({ kind: 'Scalar', value, text: '' });

// Every [value, env] of `ref`, whose segment at `at` is the unbound variable `name` over the package `node`,
// the segments before it already the ground `keys`: one ground ref per child, in key order, the variable
// bound to the child's key.
function* dispatch(ref, env, node, at, name, keys) {
  const children = [...node.children.values()].sort((a, b) => compare(a.key, b.key));
  for (const child of children) {
    if (child.rules?.kind === 'function') continue;
    // A suffix that names a function of the child reads nothing: functions are no document, and
    // dispatching to one is undefined, not the ground ref's function-as-reference error.
    if (suffixIsFunction(child, ref.path.slice(at + 1))) continue;
    const named = { ...ref, path: [...keys.map(scalarOf), scalarOf(child.key), ...ref.path.slice(at + 1)] };
    yield* evaluate(named, env.bind(name, child.key));
  }
}

// The [keys, env] pairs the segments of `ref` before `at` take, evaluated left to right.
function* prefixKeys(ref, at, env, i = 0, keys = []) {
  if (i === at) {
    yield [keys, env];
    return;
  }
  for (const [key, e] of evaluate(ref.path[i], env)) yield* prefixKeys(ref, at, e, i + 1, [...keys, key]);
}

// `ref` with its open segment dispatched over a package, its prefix segments evaluated first
// (`data[input.k][x]`): a prefix that lands where the core can walk is read by the ground ref it names.
function* dispatchOpen(ref, env, open) {
  for (const [keys, e] of prefixKeys(ref, open.at, env)) {
    const node = e.isBound(open.name) ? undefined : nodeAt(env.ctx.program.tree, keys);
    if (node !== undefined && node.rules === null && node.children.size > 0
      && needsDispatch(node, baseAt(env.ctx.data, keys))) {
      yield* dispatch(ref, e, node, open.at, open.name, keys);
    } else {
      yield* evaluate({ ...ref, path: [...keys.map(scalarOf), ...ref.path.slice(open.at)] }, e);
    }
  }
}

intercept('node', 'Ref', (ref, env, next) => {
  if (ref.head.kind !== 'Var' || ref.head.name !== 'data' || env.isBound('data')) return next();
  if (env.ctx.overrides?.withData !== undefined) return next();
  const open = openSegment(ref, env);
  if (open === null) return next();
  if (open.keys === null) return dispatchOpen(ref, env, open);
  const node = nodeAt(env.ctx.program.tree, open.keys);
  if (node === undefined || node.rules !== null || node.children.size === 0) return next();
  if (!needsDispatch(node, baseAt(env.ctx.data, open.keys))) return next();
  return dispatch(ref, env, node, open.at, open.name, open.keys);
});

// Whether the ground suffix segments name a function below `node`.
function suffixIsFunction(node, suffix) {
  let cur = node;
  for (const seg of suffix) {
    if (seg.kind !== 'Scalar') return false;
    cur = childOf(cur, seg.value);
    if (cur === undefined) return false;
  }
  return suffix.length > 0 && cur.rules?.kind === 'function';
}
