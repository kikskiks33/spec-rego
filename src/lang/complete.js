// L007-complete: Complete rules: `p := v`, `p = v`, `p if {…}`, `p := v if …`, ground multi-key heads, several
// definitions, the conflict error. Its row is in DESIGN.md "Leaves".
//
// A complete rule set has one value. Every definition is tried in module order (DESIGN.md "Rules and documents"
// takes modules in file-name order, so the first definition is the first file's): the value of the first
// definition that holds stands, and a later definition that gives a different value is OPA's conflict error,
// naming the first value found and each definition's first value that differs from it. A rule whose head has
// several ground segments (`p.q.r := v`) lives at that path in the rule tree, so its value is read the same way
// as any complete rule's; the head's segments are the tree's path, never part of the value. `p = v` and `p := v`
// differ only in the parser's reading: both evaluate the value term under the body's bindings, so a composite
// or a call on the right of `=` is a value like any other.
//
// The set is evaluated through the context's cache (core/env.js calls this entry from RuleCache.has), so a rule
// set that reads itself, directly or through others, is caught here as OPA's recursion error: the cycle is
// reported from its earliest-defined rule (OPA's compiler finds it there, whatever the query asks for), and a
// complete rule's value never depends on itself. A cycle whose body never runs at evaluation time is L033's
// static check, not this leaf's.

import { Env } from '../core/env.js';
import { CODES, regoError } from '../core/errors.js';
import { evalBody, evaluate } from '../core/eval.js';
import { defineRule } from '../core/registry.js';
import { refPathText, textOfCapped } from '../core/text.js';
import { equal } from '../core/value.js';

// The rule sets being evaluated under each context, outermost first: a set met again while it is on its own stack
// is a cycle. Kept per context, so a `with` derivation (a fresh context) starts clean.
const activeStacks = new WeakMap();

function stackOf(ctx) {
  let stack = activeStacks.get(ctx);
  if (stack === undefined) {
    stack = [];
    activeStacks.set(ctx, stack);
  }
  return stack;
}

// The values one value term gives under `env`: `true` for a bare `p if {…}`, else each value it evaluates to.
function* valuesOfTerm(rule, env) {
  if (rule.value === null) {
    yield true;
    return;
  }
  for (const [v] of evaluate(rule.value, env)) yield v;
}

// Every value one rule gives: each env its body holds under evaluates the value term. When the body never
// holds, one else step answers instead (an else chain is L017-else's; this keeps the seed's single step).
function* valuesOfRule(rule, ctx, depth = 0) {
  let ran = false;
  for (const scope of evalBody(rule.body, Env.of(ctx))) {
    ran = true;
    yield* valuesOfTerm(rule, scope);
  }
  if (!ran && rule.else !== null && depth === 0) yield* valuesOfRule(rule.else, ctx, depth + 1);
}

// The rule set's value: the first definition's value, unless a later definition disagrees (the conflict error),
// or no definition holds (the default's value when there is one, else undefined).
function completeValue(rs, ctx) {
  let first = null;
  const clashes = [];
  for (const rule of rs.rules) {
    let other = null;
    for (const v of valuesOfRule(rule, ctx)) {
      if (first === null) first = { value: v, rule };
      else if (other === null && !equal(v, first.value)) other = { value: v, rule };
    }
    if (other !== null) clashes.push(other);
  }
  if (first === null) {
    if (rs.default !== null && rs.rules.length > 0 && rs.default.value !== null && rs.default.assign) {
      for (const v of valuesOfRule(rs.default, ctx)) return v;
    }
    return undefined;
  }
  if (clashes.length > 0) {
    // OPA names the first value and each definition's first differing one, at most ten lines: a further
    // differing value is `...` on its own line.
    const shown = [first, ...clashes.slice(0, 9)];
    const lines = [];
    for (const hit of shown) {
      lines.push(`  ${textOfCapped(hit.value, 80)} at module-${hit.rule.module}.rego:${hit.rule.line}`);
    }
    if (clashes.length > 9) lines.push('  ...');
    throw regoError(
      CODES.evalConflict,
      `rule ${refPathText(rs.path)} produced conflicting values:\n${lines.join('\n')}`,
    );
  }
  return first.value;
}

// The file name a rule's module index stands for: modules are taken in file-name order (DESIGN.md "Rules and
// documents"), so `module-10.rego` sorts before `module-2.rego`.
function moduleName(module) {
  return `module-${module}.rego`;
}

// The rule that places a rule set in definition order: its first definition, or its default rule.
function placingRule(rs) {
  return rs.rules[0] ?? rs.default ?? null;
}

// Whether rule set `a` is defined before rule set `b`: by module file name, then by line, then by path.
function definedBefore(a, b) {
  const ra = placingRule(a);
  const rb = placingRule(b);
  if (ra === null || rb === null) return refPathText(a.path) < refPathText(b.path);
  const na = moduleName(ra.module);
  const nb = moduleName(rb.module);
  if (na !== nb) return na < nb;
  if (ra.line !== rb.line) return ra.line < rb.line;
  return refPathText(a.path) < refPathText(b.path);
}

// The registry's entry for a complete rule set: its value, guarded against a cycle back into itself.
function evalComplete(rs, ctx) {
  const stack = stackOf(ctx);
  const at = stack.indexOf(rs);
  if (at !== -1) {
    // The ring as evaluation found it, turned so it starts at its earliest-defined rule, as OPA reports it.
    const ring = stack.slice(at);
    let start = 0;
    for (let i = 1; i < ring.length; i += 1) {
      if (definedBefore(ring[i], ring[start])) start = i;
    }
    const cycle = [...ring.slice(start), ...ring.slice(0, start), ring[start]];
    const names = cycle.map((s) => refPathText(s.path)).join(' -> ');
    throw regoError(CODES.recursion, `rule ${refPathText(ring[start].path)} is recursive: ${names}`);
  }
  stack.push(rs);
  try {
    return completeValue(rs, ctx);
  } finally {
    stack.pop();
  }
}

defineRule('complete', { value: evalComplete });
