// L021-not: negation `not expr`, undefined as true (DESIGN.md "Leaves"). Expected outcomes
// are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (modules, input) => JSON.parse(rego({
  modules, query: 'data.t.p = x', ...(input === undefined ? {} : { input }),
})).map((row) => row.bindings?.x);

test('undefined and false hold, a value does not', () => {
  const mod = ['package t\np if { not input.a }'];
  assert.deepEqual(run(mod, '{}'), [true]);
  assert.deepEqual(run(mod, '{"a":false}'), [true]);
  assert.deepEqual(run(mod, '{"a":1}'), []);
  assert.deepEqual(run(mod, '{"a":0}'), []);
  assert.deepEqual(run(['package t\np if { not false }']), [true]);
  assert.deepEqual(run(['package t\np if { not true }']), []);
  assert.deepEqual(run(['package t\np if { not data.t.q }\nq if { false }'], undefined), [true]);
});

test('calls and unification inside the negation', () => {
  assert.deepEqual(run(['package t\np if { not true = false }']), [true]);
  assert.deepEqual(run(['package t\np if { not true = true }']), []);
  assert.deepEqual(run(['package t\np if { not count([1, 2]) == 3 }']), [true]);
  assert.deepEqual(run(['package t\np if { not 1 in [2] }']), [true]);
  assert.deepEqual(run(['package t\np if { not 1 in [1] }']), []);
  assert.deepEqual(run(['package t\np if { x := 3; not x in [1, 2] }']), [true]);
});

test('an undefined part holds the negation, imported keyword or not', () => {
  const plain = ['package t\np if { not input.a == input.b }'];
  assert.deepEqual(run(plain, '{}'), [true]);
  assert.deepEqual(run(plain, '{"a":1,"b":1}'), []);
  const imported = ['package t\nimport future.keywords.not\np if { not input.a == input.b }'];
  assert.deepEqual(run(imported, '{}'), [true]);
  assert.deepEqual(run(imported, '{"a":1,"b":1}'), []);
  const rearranged = ['package t\nimport future.keywords.not\np := a if { not a = f(1); a = f(2) }\nf(x) := x'];
  assert.deepEqual(run(rearranged), [2]);
});

test('explicit body and group under the keyword import', () => {
  const body = ['package t\nimport future.keywords\np if { not { input.a; input.b } }'];
  assert.deepEqual(run(body, '{"a":1}'), [true]);
  assert.deepEqual(run(body, '{"a":1,"b":2}'), []);
  const group = ['package t\nimport future.keywords\np if { not (input.a or input.b) }'];
  assert.deepEqual(run(group, '{}'), [true]);
  assert.deepEqual(run(group, '{"b":1}'), []);
  const v2 = ['package t\nimport rego.v2\np if { not { input.a; input.b } }'];
  assert.deepEqual(run(v2, '{"a":1}'), [true]);
});

test('without the import a brace is a set term, and a body is a parse error', () => {
  assert.deepEqual(run(['package t\np if { not {1, 2} == {1, 2} }']), []);
  assert.throws(
    () => run(['package t\np if { not { input.a; input.b } }'], '{"a":1}'),
    (err) => err.name === 'RegoError' && err.code === 'rego_parse_error',
  );
});

test('with modifiers and and/or after a negated literal', () => {
  const withMod = ['package t\np if { not input.a with input as {} }'];
  assert.deepEqual(run(withMod, '{"a":1}'), [true]);
  const chain = ['package t\nimport future.keywords\np if { not input.a and input.b }'];
  assert.deepEqual(run(chain, '{"b":1}'), [true]);
  assert.deepEqual(run(chain, '{"a":1,"b":1}'), []);
});

test('membership operands are taken out of the negation', () => {
  // OPA evaluates the operands of `in` outside the negation, so an undefined
  // operand leaves the whole literal undefined instead of making it hold.
  assert.deepEqual(run(['package t\np if { not 1 in input.a }'], '{}'), []);
  assert.deepEqual(run(['package t\np if { not 1 in input.a }'], '{"a":[2]}'), [true]);
  assert.deepEqual(run(['package t\np if { not 1 in input.a }'], '{"a":[1]}'), []);
  assert.deepEqual(run(['package t\np if { x := 1; not x in input.a }'], '{}'), []);
  assert.deepEqual(run(['package t\np if { not input.a in [1, 2] }'], '{}'), []);
  assert.deepEqual(run(['package t\np if { not input.a in [1, 2] }'], '{"a":3}'), [true]);
});

test('assign inside a negation is a compile error', () => {
  assert.throws(
    () => run(['package t\np if { not x := 1 }']),
    (err) => err.name === 'RegoError' && err.code === 'rego_compile_error'
      && err.message === 'cannot assign vars inside negated expression',
  );
});
