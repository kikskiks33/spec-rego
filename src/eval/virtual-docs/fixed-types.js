// L019-virtual-docs: the coarse type ('string', 'other', or null when unknown) a term is
// fixed to, for the undefined-ref check over a package (undefined-refs.js). Only types OPA's
// type checker itself knows are reported: a literal, a collection element, a builtin whose
// return type is fixed, and a rule or function whose every definition gives the same coarse
// type. Anything else is null, so no ref is refused on a guess.

import { nodeAt } from '../../core/rule-tree.js';
import { isNumber, isString } from '../../core/value.js';

const COMPOSITE = new Set(['ArrayTerm', 'ObjectTerm', 'SetTerm']);
const NUMERIC = new Set(['count', 'sum', 'product', 'abs', 'ceil', 'floor', 'round',
  'plus', 'minus', 'mul', 'div', 'rem']);
const BOOLEAN = new Set(['startswith', 'endswith', 'contains']);
const STRINGY = new Set(['concat', 'sprintf', 'type_name', 'lower', 'upper']);

// The one coarse type every entry of `types` has, or null when they differ or one is unknown.
function agree(types) {
  if (types.length === 0 || types.some((t) => t === null)) return null;
  return types.every((t) => t === types[0]) ? types[0] : null;
}

// The coarse types a collection literal's keys and values have: an array's keys are numbers,
// a set's keys are its elements.
export function domainTypes(domain, env, tree) {
  if (domain?.kind === 'ArrayTerm') {
    return { key: 'other', value: agree(domain.items.map((i) => fixedType(i, env, tree))) };
  }
  if (domain?.kind === 'ObjectTerm') {
    return {
      key: agree(domain.entries.map(([k]) => fixedType(k, env, tree))),
      value: agree(domain.entries.map(([, v]) => fixedType(v, env, tree))),
    };
  }
  if (domain?.kind === 'SetTerm') {
    const value = agree(domain.items.map((i) => fixedType(i, env, tree)));
    return { key: value, value };
  }
  return { key: null, value: null };
}

// The coarse type of a literal collection element a ref reads: `[1][0]`, `{"a": 1}.a`, `[1][_]`.
function elementType(term, env, tree, seen) {
  const seg = term.path[0];
  if (seg.kind === 'Var') return domainTypes(term.head, env, tree).value;
  if (term.head.kind === 'ArrayTerm' && isNumber(seg.value)) {
    const item = term.head.items[Number(seg.value.text)];
    return item === undefined ? null : fixedType(item, env, tree, seen);
  }
  if (term.head.kind === 'ObjectTerm') {
    const entry = term.head.entries.find(([k]) => k.kind === 'Scalar' && k.value === seg.value);
    return entry === undefined ? null : fixedType(entry[1], env, tree, seen);
  }
  return null;
}

// Every definition value of a rule set, else chains and defaults included.
function definitionValues(rules) {
  const values = [];
  const take = (rule) => {
    if (!rule) return;
    if (rule.value) values.push(rule.value);
    take(rule.else);
  };
  for (const rule of rules.rules ?? []) take(rule);
  take(rules.default);
  for (const rule of rules.defaults ?? []) take(rule);
  return values;
}

// The coarse type of the document at a rule-tree node: a package or a partial rule is a
// composite, a complete rule or function is what its definitions give.
function nodeType(node, env, tree, seen) {
  if (node === undefined || seen.has(node)) return null;
  if (node.rules === null) return node.children.size > 0 ? 'other' : null;
  if (node.rules.kind !== 'complete' && node.rules.kind !== 'function') return 'other';
  seen.add(node);
  const type = agree(definitionValues(node.rules).map((v) => fixedType(v, env, tree, seen)));
  seen.delete(node);
  return type;
}

// The ground data path a ref or call head names, or null.
function groundPath(ref) {
  if (ref?.kind !== 'Ref' || ref.head?.kind !== 'Var' || ref.head.name !== 'data') return null;
  if (!ref.path.every((seg) => seg.kind === 'Scalar' && isString(seg.value))) return null;
  return ref.path.map((seg) => seg.value);
}

function callType(term, env, tree, seen) {
  const name = term.fn?.head?.name;
  if (name === 'set' || NUMERIC.has(name) || BOOLEAN.has(name)) return 'other';
  if (STRINGY.has(name)) return 'string';
  const path = groundPath(term.fn);
  if (path !== null && tree) return nodeType(nodeAt(tree, path), env, tree, seen);
  return null;
}

/** The coarse type of `term` under the variable types `env` fixes, or null when unknown. */
export function fixedType(term, env, tree, seen = new Set()) {
  if (term.kind === 'Scalar') return isString(term.value) ? 'string' : 'other';
  if (COMPOSITE.has(term.kind)) return 'other';
  if (term.kind === 'Template') return 'string';
  if (term.kind === 'Var') return env.get(term.name) ?? null;
  if (term.kind === 'Call') return callType(term, env, tree, seen);
  if (term.kind === 'Ref' && term.path.length === 1 && COMPOSITE.has(term.head.kind)) {
    return elementType(term, env, tree, seen);
  }
  if (term.kind === 'Ref' && tree) {
    const path = groundPath(term);
    if (path !== null && path.length > 0) return nodeType(nodeAt(tree, path), env, tree, seen);
  }
  return null;
}
