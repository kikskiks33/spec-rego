# L007-complete

Complete rules: `p := v`, `p = v`, `p if {…}`, `p := v if …`, ground multi-key heads, several
definitions, the conflict error. DESIGN.md "Leaves" names the row; this note records how it is built and the
OPA behaviours it pins, so the next leaf that touches complete rules does not rediscover them.

## What it does

`src/lang/complete.js` registers the `complete` rule kind (`defineRule('complete', { value })`). A rule set
has one value: every definition is tried in module order, the first definition that holds gives the value,
and a later definition that gives a different value is OPA's conflict error. `=` and `:=` differ only in the
parser's reading — both evaluate the value term under the body's bindings, so a composite or a call on the
right of `=` is a value like any other. A head with several ground segments (`p.q.r := v`) lives at that
path in the rule tree, so its value is read the same way as any complete rule's. A bare `p if {…}` gives
`true`.

The set is evaluated through the context's cache: `src/core/env.js` `RuleCache.has` calls the registered
entry for `set` and `complete` rule sets (the L009-partial-set pattern), so the value is computed once per
query and shared by every read of the set.

## OPA behaviours pinned here

- **The conflict error** names the first value found and each definition's first value that differs from it,
  as `rule <path> produced conflicting values:` followed by `  <value> at module-<i>.rego:<line>` per value.
  OPA lists at most ten such lines; a further differing value is `  ...` on its own line. Values are quoted
  with `textOfCapped(value, 80)`. Modules are in file-name order (`module-10.rego` before `module-2.rego`),
  which decides both the first value and the order of the rest.
- **A rule that reads itself** is `rego_recursion_error`: `rule <path> is recursive: <a> -> <b> -> <a>`. The
  cycle is reported from its earliest-defined rule (by module file name, then line), whatever the query asks
  for — OPA's compiler finds it there. Cycles of one or two rules are caught earlier, by the compile-time
  check in `src/compiler/modules/checks.js`; this leaf's guard catches the longer ones the check passes over.
  A cycle whose body never runs at evaluation time is L033-recursion's static check, not this leaf's.
- **A builtin error** inside a rule's body or value term leaves the rule undefined, as OPA's non-strict
  evaluation does. The strict side of simple builtins (`plus`, `count`, …) goes through the builtin-table
  path (L015-compare, L038-arith, L043-count), not this leaf.

## Kept as the seed had it

- A `default` rule answers when no definition holds, only for `:=` and only when the set has definitions.
  The rest of `default` is L008-default's.
- One `else` step answers when the body never holds. Longer chains are L017-else's.
- A rule path that collides with base data is the compile error `conflicting rule for data path … found`
  (L004-modules' `checkBaseConflicts`).
