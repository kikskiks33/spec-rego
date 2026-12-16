# L022-some: `some x, y`

The literal declares its variables local to the body; it holds in every env and binds nothing
itself. When `in` follows, the literal is `some … in` (L024-some-in's node): the value, and the
key when two terms stand before `in`, are patterns, so `some {"foo": x} in xs` destructures each
element.

A `some` in the query is no expression of the result — OPA's capture rewrite leaves it out — so
the compiled query drops it when another literal stands beside it. A local named `input` or
`data` shadows the root document in its body: a bare mention of the name there reads the
variable, and such a rule holds no recursion for mentioning it. An equality whose variable
stands in a ref index on the other side (`foo == input.foos[foo]`) iterates that variable over
the ref's keys, as OPA's safety rewrite makes it a unification.
