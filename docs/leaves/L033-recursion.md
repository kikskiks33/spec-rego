# L033-recursion: Recursion

The `recursion` compile stage builds the graph of rule sets. A rule set depends on every rule set
a data ref in its rules may read — a ref that stops above a set, extends past it, or names it with
a variable or computed segment, the last two making a may-be edge — and on every function its
rules call. The first rule set in file-name order that reaches itself is reported:
`rule data.test.p is recursive: data.test.p -> data.test.f -> data.test.p`, or `may be recursive`
with the explanation of the may-be edge (`data.test[x] refers to data.test.p if x is "p"`).

Rule sets are named as OPA names them, head variables and all: an object rule is
`data.test.p[x]`, a ref head `data.test.p[x].q`, a computed head segment the local OPA's head
rewrite gives it (`data.test.p[__local0__]`). A cycle is reported whether or not the query reads
it, and however long it is.

The modules stage's short-cycle check and the safety stage's fallback run before this stage and
name a cycle by the bare path, dropping functions from the chain, so a review of their errors
re-answers with this stage's reading; the message that leaves the compiler is OPA's.
