// L033-recursion: Recursion: rules and functions that depend on themselves, rego_recursion_error
// (DESIGN.md "Compile stages"). The stage builds the graph of rule sets: an edge from a rule set to
// every rule set a data ref in its rules may read (a variable or computed segment makes the edge a
// may-be edge, explained as OPA explains it) and to every function its rules call. A cycle reachable
// from the first rule set in file-name order that has one is reported with the rule sets named as
// OPA names them, head variables and all (`data.test.p[x]`, `data.test.p[x].q`).
//
// The modules stage's own short-cycle check and the safety stage's fallback run before this stage
// and name a cycle by the bare path, dropping functions from the chain; a review of their errors
// (and of a declared-unused error, which OPA reports after recursion) re-answers with this stage's
// reading, so the message that leaves the compiler is OPA's.

import { walk } from '../core/ast-walk.js';
import { onStageError } from '../core/compile.js';
import { CODES, regoError } from '../core/errors.js';
import { headLocals } from '../core/head-locals.js';
import { defineStage } from '../core/registry.js';
import { refPathText } from '../core/text.js';
import { isNumber } from '../core/value.js';

const fileName = (i) => `module-${i}.rego`;
const fileOrder = (modules) => modules.map((_, i) => i)
  .sort((a, b) => (fileName(a) < fileName(b) ? -1 : fileName(a) > fileName(b) ? 1 : a - b));

const segKey = (v) => (isNumber(v) ? `n${v.text}` : `${typeof v}:${JSON.stringify(v)}`);
const segText = (v) => (isNumber(v) ? v.text : JSON.stringify(v));

// The name OPA gives a rule set: its path, then the head segments past the ground prefix of its
// first rule, a computed segment shown as the local OPA's head rewrite gives it.
function setName(set, locals) {
  const rule = set.rules[0] ?? set.default;
  if (rule === undefined || rule === null) return refPathText(set.path);
  const suffix = rule.ref.path.slice(set.path.length - set.pkgLen - 1);
  let text = refPathText(set.path);
  for (const seg of suffix) {
    if (seg.kind === 'Var') text += `[${seg.name}]`;
    else if (seg.kind === 'Scalar' && typeof seg.value === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(seg.value)) text += `.${seg.value}`;
    else if (seg.kind === 'Scalar') text += `[${segText(seg.value)}]`;
    else text += `[${locals.names.get(seg) ?? '__local0__'}]`;
  }
  return text;
}

// The set a rule belongs to: package, rule name and the ground prefix of its head, walked down
// the tree; a complete rule with a ground key sits at that key, an object or ref rule at the
// prefix before its first non-ground segment.
function setOfRule(program, mod, rule, byNode) {
  const ground = [];
  for (const seg of rule.ref.path) {
    if (seg.kind !== 'Scalar') break;
    ground.push(seg.value);
  }
  let node = program.tree;
  for (const key of [...mod.package.path.map((s) => s.value), rule.ref.head.name, ...ground]) {
    node = [...node.children.values()].find((c) => segKey(c.key) === segKey(key));
    if (node === undefined) return undefined;
  }
  return byNode.get(node);
}

// Every rule set of the tree, in the order its first rule appears in file-name order.
function collectSets(program) {
  const byNode = new Map();
  const walkTree = (node) => {
    if (node.rules !== null) {
      byNode.set(node, {
        node, path: node.path, edges: [], pkgLen: 0, rank: Infinity,
        rules: node.rules.rules, default: node.rules.default,
      });
    }
    for (const child of node.children.values()) walkTree(child);
  };
  walkTree(program.tree);
  let rank = 0;
  for (const i of fileOrder(program.modules)) {
    const mod = program.modules[i];
    for (const rule of mod.rules) {
      rank += 1;
      const set = setOfRule(program, mod, rule, byNode);
      if (set !== undefined && set.rank === Infinity) {
        set.rank = rank;
        set.pkgLen = mod.package.path.length;
      }
    }
  }
  return { sets: [...byNode.values()].filter((s) => s.rank !== Infinity).sort((a, b) => a.rank - b.rank), byNode };
}

function addEdge(set, to, may, explain) {
  const prev = set.edges.find((e) => e.to === to);
  if (prev === undefined) set.edges.push({ to, may, explain });
  else if (prev.may && !may) {
    prev.may = false;
    prev.explain = '';
  }
}


// The ref as OPA writes it after its rewrites: a computed segment is the local it was lifted to.
function refText(ref, segLocals) {
  let text = 'data';
  for (const seg of ref.path) {
    if (seg.kind === 'Scalar' && typeof seg.value === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(seg.value)) text += `.${seg.value}`;
    else if (seg.kind === 'Scalar') text += `[${segText(seg.value)}]`;
    else text += `[${segLocals.get(seg) ?? seg.text}]`;
  }
  return text;
}

// The locals OPA lifts computed data-ref segments to: its head rewrite draws first, then a
// capture local for each rule whose value is no scalar, then the segments in file order.
function segmentLocals(program) {
  const locals = headLocals(program.modules);
  let next = locals.names.size;
  const rules = fileOrder(program.modules).flatMap((i) => program.modules[i].rules);
  for (const rule of rules) {
    for (let r = rule; r !== null && r !== undefined; r = r.else) {
      if (r.value !== null && r.value.kind !== 'Scalar' && r.value.kind !== 'Var') next += 1;
    }
  }
  const segLocals = new Map();
  for (const rule of rules) {
    walk([rule], (node) => {
      if (node.kind !== 'Ref' || node.head.kind !== 'Var' || node.head.name !== 'data') return;
      for (const seg of node.path) {
        if (seg.kind !== 'Scalar' && seg.kind !== 'Var' && seg.kind !== 'Ref' && !segLocals.has(seg)) {
          segLocals.set(seg, `__local${next}__`);
          next += 1;
        }
      }
    });
  }
  return segLocals;
}

// The explanation of a may-be edge: the ref as written, the set it may read, and what each
// non-ground segment must be for that reading.
function explainRef(ref, target, segLocals) {
  const binds = [];
  const n = Math.min(ref.path.length, target.path.length);
  for (let i = 0; i < n; i += 1) {
    const seg = ref.path[i];
    if (seg.kind !== 'Scalar') binds.push(`${segLocals.get(seg) ?? seg.text} is ${segText(target.path[i])}`);
  }
  if (binds.length === 0) return '';
  return ` (${refText(ref, segLocals)} refers to ${refPathText(target.path)} if ${binds.join(' and ')})`;
}

function refEdges(set, ref, sets, segLocals) {
  for (const target of sets) {
    const n = Math.min(ref.path.length, target.path.length);
    let may = false;
    let matches = true;
    for (let i = 0; i < n; i += 1) {
      const seg = ref.path[i];
      if (seg.kind === 'Scalar') {
        if (segKey(seg.value) !== segKey(target.path[i])) { matches = false; break; }
      } else may = true;
    }
    if (matches) addEdge(set, target, may, may ? explainRef(ref, target, segLocals) : '');
  }
}

function collectEdges(program, sets, byNode, segLocals) {
  const byPath = new Map(sets.map((s) => [s.path.map(segKey).join('/'), s]));
  for (const i of fileOrder(program.modules)) {
    const mod = program.modules[i];
    for (const rule of mod.rules) {
      const set = setOfRule(program, mod, rule, byNode);
      if (set === undefined) continue;
      walk([rule], (node) => {
        if (node.kind === 'Call' && node.target?.kind === 'function') {
          const target = byPath.get(node.target.path.map(segKey).join('/'));
          if (target !== undefined) addEdge(set, target, false, '');
        } else if (node.kind === 'Ref' && node.head.kind === 'Var' && node.head.name === 'data'
          && node.path.length > 0) {
          refEdges(set, node, sets, segLocals);
        }
      });
    }
  }
}

// A cycle from `start` back to itself, depth first in edge order, or null.
function findCycle(start) {
  const path = [start];
  const via = [];
  const onPath = new Set([start]);
  const done = new Set();
  const dfs = (cur) => {
    for (const edge of cur.edges) {
      if (edge.to === start) return { cycle: [...path, start], edges: [...via, edge] };
      if (onPath.has(edge.to) || done.has(edge.to)) continue;
      path.push(edge.to);
      via.push(edge);
      onPath.add(edge.to);
      const hit = dfs(edge.to);
      if (hit !== null) return hit;
      path.pop();
      via.pop();
      onPath.delete(edge.to);
    }
    done.add(cur);
    return null;
  };
  return dfs(start);
}

// The recursion error of the program, or null when no rule set depends on itself.
function recursionError(program) {
  if (program.tree === null || program.tree === undefined) return null;
  const { sets, byNode } = collectSets(program);
  collectEdges(program, sets, byNode, segmentLocals(program));
  const locals = headLocals(program.modules);
  for (const set of sets) {
    const found = findCycle(set);
    if (found === null) continue;
    const mayEdge = found.edges.find((e) => e.may);
    const kind = mayEdge !== undefined ? 'may be recursive' : 'is recursive';
    const chain = found.cycle.map((s) => setName(s, locals)).join(' -> ');
    const explain = mayEdge !== undefined ? mayEdge.explain : '';
    return regoError(CODES.recursion, `rule ${setName(set, locals)} ${kind}: ${chain}${explain}`);
  }
  return null;
}

/** The `recursion` stage: every cycle of the rule graph reported, the first in file order. */
export function checkRecursion(program) {
  const error = recursionError(program);
  if (error !== null) throw error;
}

defineStage('recursion', checkRecursion);

// An earlier stage's recursion error is named by the bare path with functions dropped from the
// chain, and a declared-unused error is one OPA raises after recursion: either is re-answered
// with this stage's reading when the program does hold a cycle.
onStageError((name, error, program) => {
  const unused = error?.code === CODES.compile && /^declared var .* unused$/.test(error?.message ?? '');
  if (error?.code !== CODES.recursion && !unused) return false;
  const own = recursionError(program);
  if (own !== null && own.message !== error.message) throw own;
  return false;
});
