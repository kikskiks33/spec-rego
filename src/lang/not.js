// L021-not: Negation: `not expr`, undefined as true (DESIGN.md "Leaves"). The literal holds
// once, exactly when its expression has no solution under the bindings around it, so an
// undefined or false expression makes it hold and nothing it binds escapes. That reading
// lives in the shared core (core/negation.js): what OPA takes out of the
// expression is evaluated first, outside, binding the variables of its refs there, unless
// the module imports the keyword (`future.keywords.not`, all of `future.keywords`, or
// `rego.v2`), where all of it is evaluated inside and an undefined part makes it hold.
//
// This leaf reads the literal. A plain `not expr` is the expression literal the parser core
// reads (a term, then `=` or `:=` and a second term) with `negated` set. In a module that
// imports the keyword, `not { … }` is an explicit body and `not (…)` a group: those stand
// where this parse function would read a term, so they are handed to the `logic` table's
// `not` entry (L037-logic-ops), which reads the body or group, any `with` modifiers and an
// `and`/`or` chain after it. Without the import a `{` is a set or object term and a `(` a
// parenthesised term, as OPA reads them. `import future.keywords` also enables `and`/`or`
// after a negated literal, which the parser core records only for the narrower imports.

// NOTE: core/negation.js is deliberately not imported here. It registers its `Not`
// intercept when loaded, and intercepts chain latest-first: loading it from this leaf
// (which the wiring loads before lang/in.js) would put lang/in.js's negated-member
// intercept in front of it, so `not 1 in input.a` with `input.a` undefined would hold
// instead of staying undefined as OPA reads it (the member operands are taken out of
// the negation and evaluated outside). lang/every.js loads core/negation.js after
// lang/in.js, which keeps the core's reading in front.
import { evalLiteral } from '../core/eval.js';
import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';
import { ASSIGN, UNIFY } from '../core/syntax.js';
import { makeBuiltinRef, tryCommaIn } from '../parser/expr.js';
import { enableBareFuture, notBodyEnabled } from './logic-ops/parse.js';

function parseNot(p, token) {
  enableBareFuture(p);
  if ((p.at('{') || p.at('(')) && notBodyEnabled(p)) {
    const logicNot = syntaxOf('logic', 'not');
    if (logicNot !== undefined) return logicNot(p, null, token);
  }
  let term = tryCommaIn(p, p.parseTerm(0));
  if (p.at('=') || p.at(':=')) {
    const op = p.next();
    const right = p.parseTerm(0);
    const fnName = op.value === ':=' ? ASSIGN : UNIFY;
    term = { kind: 'Call', text: p.text(token), fn: makeBuiltinRef(fnName), args: [term, right], target: null, infix: op.value };
  }
  return { kind: 'Expr', text: p.text(token), term, negated: true, with: [] };
}

/** The envs under which a negated literal holds: `env` once when the literal itself has no solution. */
function* evalNot(literal, env) {
  const inner = { ...literal, negated: false };
  const solutions = evalLiteral(inner, env)[Symbol.iterator]();
  const found = !solutions.next().done;
  solutions.return?.();
  if (!found) yield env;
}

defineSyntax('literal', 'not', parseNot);
defineNode('Not', evalNot);
