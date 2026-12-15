# L021-not: Negation

`not expr` holds once, exactly when its expression has no solution under the bindings
around it, so an undefined or false expression makes it hold and nothing it binds
escapes. What OPA takes out of the expression is evaluated first, outside, binding the
variables of its refs there; in a module that imports the keyword
(`future.keywords.not`, all of `future.keywords`, or `rego.v2`) all of it is evaluated
inside the negation instead, so an undefined part makes it hold. That reading lives in
the shared core (`src/core/negation.js`), which this leaf imports.

This leaf reads the literal: a plain `not expr` is the expression literal the parser
core reads (a term, then `=` or `:=` and a second term) with `negated` set. In a module
that imports the keyword, `not { … }` is an explicit body and `not (…)` a group, handed
to the `logic` table's `not` entry (L037-logic-ops), which also reads any `with`
modifiers and an `and`/`or` chain after it. Without the import a `{` is a set or object
term and a `(` a parenthesised term, as OPA v1.23.0 reads them, and `import
future.keywords` enables `and`/`or` after a negated literal.
