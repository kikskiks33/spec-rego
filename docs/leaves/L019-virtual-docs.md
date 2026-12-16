# L019-virtual-docs: Virtual documents

A ref that stops above rules reads the package as an object: the extent of a rule-tree node that holds no
rules is the object of its children's documents. A child holding rules contributes that rule set's value —
complete, partial set and partial object alike — a function contributes nothing, and neither does a rule set
that is undefined; a child that is itself a package contributes its own extent, so an empty package, and a
package whose rules below it are all undefined, still stand as `{}`.

A variable in a ref over the rule tree ranges over the node's children in key order, and the rest of the ref
then reads each child by the ground ref that names it (dynamic dispatch): `data.a[x].q` answers from each
child's `q` alone, so a conflicting sibling rule of `q` raises nothing there, while `data.a[x]` reading the
child whole does raise it. The variable is bound before the rest of the ref runs, so a later segment may name
it again, and a computed segment before it (`data[input.k][x]`) is evaluated first. An empty base document
at the node (`data: {}`) still leaves the variable to the rules; base data with keys of its own merged under
a package is L020-base-virtual's.

Registered as the `extent` hook, and evaluated by intercept in front of the evaluation core where its walk
over a flat package cannot go: a child that is itself a package, or an empty base object at the node.

A package's keys are strings, so a segment the type checker knows is no string over a package is
an undefined ref: a composite segment at the root or one step down (`data.a[[1]]`), a variable
already fixed to a non-string (`k := 1; data.a.b[k]`, `some k in [1]; data.test[k]`,
`k := [1, 2][_]`), and a call or ref segment of known non-string type (`data.test[count([1])]`,
`data.test[data.test.p]` where `p` is a number). A variable a package ref binds is a string,
so fixing it to a non-string later in the body is a match error, as is `k in [1]` against such
a ref either way round. A ground non-string segment deeper than one step (`data.a.b[1]`) is
simply undefined. A dispatched suffix naming a function of the child (`data.a[x].f`) reads
nothing, as functions are no document, and a function read as a reference
(`data.test.f == data.test.f`) is OPA's only error there.
