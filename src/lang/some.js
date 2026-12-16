// L022-some: `some x, y`: declared locals and their scope (DESIGN.md "The AST"). The literal
// declares its variables local to the body; it holds in every env and binds nothing itself. When
// `in` follows the variables the literal is `some … in` (L024-some-in's node), read here as the
// parser core hands it over.
//
// Three readings of a declared local live here too. A `some` in the query is no expression of the
// result (OPA's capture rewrite leaves it out), so the compiled query drops it when another
// literal stands beside it. A local named `input` or `data` shadows the root document in its
// body, so a bare mention of the name there reads the variable. And an equality whose variable
// stands in a ref index on the other side (`foo == input.foos[foo]`) iterates that variable over
// the ref's keys, as OPA's safety rewrite makes it a unification.

import { walk } from '../core/ast-walk.js';
import { afterStages, onStageError } from '../core/compile.js';
import { CODES } from '../core/errors.js';
import { evaluate, intercept, match } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';

// A declared variable as written: a name, or a root document's name shadowing it.
function asVar(p, term) {
  if (term.kind === 'Var') return term;
  if (term.kind === 'Ref' && term.path.length === 0) {
    return { kind: 'Var', name: term.head.name, text: term.text };
  }
  return p.fail('expected variable');
}

function parseSome(p, start) {
  const first = p.parseTerm(20);
  if (p.accept('in')) {
    const domain = p.parseTerm(0);
    return { kind: 'SomeIn', text: p.text(start), key: null, value: first, domain, negated: false, with: [] };
  }
  if (p.at(',')) {
    const mark = p.mark();
    p.next();
    const second = p.parseTerm(20);
    if (p.accept('in')) {
      const domain = p.parseTerm(0);
      return { kind: 'SomeIn', text: p.text(start), key: first, value: second, domain, negated: false, with: [] };
    }
    p.reset(mark);
    const vars = [first];
    while (p.accept(',')) vars.push(p.parseTerm(20));
    return { kind: 'Some', text: p.text(start), vars: vars.map((v) => asVar(p, v)), negated: false, with: [] };
  }
  return { kind: 'Some', text: p.text(start), vars: [asVar(p, first)], negated: false, with: [] };
}

defineSyntax('literal', 'some', parseSome);
defineNode('Some', (literal, env) => [env]);

// Whether `name` stands in a ref index inside `term`.
function inRefIndex(term, name) {
  let found = false;
  walk([term], (node) => {
    if (node.kind === 'Ref') {
      for (const seg of node.path) {
        walk([seg], (inner) => {
          if (inner.kind === 'Var' && inner.name === name) found = true;
        });
      }
    }
  });
  return found;
}

// `x == ref[x]` iterates x: evaluate the ref side, matching x against each value.
intercept('literal', 'Expr', (literal, env, next) => {
  const term = literal.term;
  if (literal.negated || term.kind !== 'Call' || term.target?.name !== 'equal' || term.args.length !== 2) {
    return next();
  }
  const [a, b] = term.args;
  const pair = a.kind === 'Var' && inRefIndex(b, a.name) ? [a, b]
    : b.kind === 'Var' && inRefIndex(a, b.name) ? [b, a] : null;
  if (pair === null) return next();
  return (function* iterate() {
    for (const [value, e] of evaluate(pair[1], env)) yield* match(pair[0], value, e);
  })();
});

// A body that declares `input` or `data` with `some`: bare mentions of the name in that body
// (nested bodies included) read the local, not the root document.
function shadowRoots(body) {
  const declared = new Set();
  for (const lit of body) {
    if (lit.kind === 'Some') {
      for (const v of lit.vars) if (v.name === 'input' || v.name === 'data') declared.add(v.name);
    }
  }
  if (declared.size === 0) return;
  walk(body, (node) => {
    for (const [field, value] of Object.entries(node)) {
      const read = (item) => (item?.kind === 'Ref' && item.path.length === 0
        && declared.has(item.head.name) ? { kind: 'Var', name: item.head.name, text: item.text } : item);
      node[field] = Array.isArray(value) ? value.map((item) => (Array.isArray(item) ? item.map(read) : read(item))) : read(value);
    }
  });
}

afterStages((program) => {
  for (const mod of program.modules) {
    for (const rule of mod.rules) {
      for (let r = rule; r !== null && r !== undefined; r = r.else) shadowRoots(r.body);
    }
  }
  shadowRoots(program.query);
  if (program.query.length > 1) {
    program.query = program.query.filter((lit) => lit.kind !== 'Some');
  }
});

// A rule that declares `data` with `some` and mentions only the bare name holds no recursion:
// the core's graph reads the shadowed name as the document. Let the compile go on; the finisher
// above reads the name as the local it is.
onStageError((name, error, program) => {
  if (error?.code !== CODES.recursion) return false;
  let shadowed = false;
  let realRef = false;
  for (const mod of program.modules) {
    for (const rule of mod.rules) {
      const declares = rule.body.some((lit) => lit.kind === 'Some'
        && lit.vars.some((v) => v.name === 'data'));
      if (!declares) continue;
      shadowed = true;
      shadowRoots(rule.body);
      walk([rule], (node) => {
        if (node.kind === 'Ref' && node.head.name === 'data' && node.path.length > 0) realRef = true;
      });
    }
  }
  return shadowed && !realRef;
});
