// L007-complete: Complete rules: `p := v`, `p = v`, `p if {…}`, `p := v if …`, ground multi-key heads,
// several definitions, the conflict error (DESIGN.md "Leaves"). Expected outcomes are OPA v1.23.0's, checked
// against the `opa:1.23.0` binary case by case; the default and else rows below keep the seed's behaviour
// (L008-default and L017-else own the rest of those).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (modules, query, extra = {}) => rego({ modules, query, ...extra });

function conflict(modules, query, message, extra = {}) {
  assert.throws(() => run(modules, query, extra), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'eval_conflict_error', message]);
    return true;
  });
}

function recursion(modules, query, message) {
  assert.throws(() => run(modules, query), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'rego_recursion_error', message]);
    return true;
  });
}

test('the plain forms: :=, =, and a bare if', () => {
  assert.equal(run(['package t\np := 1'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":1}]}]');
  assert.equal(run(['package t\np = 1'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":1}]}]');
  assert.equal(run(['package t\np if { true }'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":true}]}]');
  assert.equal(run(['package t\np if { false }'], 'data.t.p'), '[]');
  assert.equal(run(['package t\np := 5 if { input.x == 1 }'], 'data.t.p', { input: '{"x": 1}' }), '[{"expressions":[{"text":"data.t.p","value":5}]}]');
  assert.equal(run(['package t\np := 5 if { input.x == 1 }'], 'data.t.p', { input: '{"x": 2}' }), '[]');
  assert.equal(run(['package t\np = 5 if { input.x == 1 }'], 'data.t.p', { input: '{"x": 1}' }), '[{"expressions":[{"text":"data.t.p","value":5}]}]');
});

test('= takes a composite or a call as its value, like := does', () => {
  assert.equal(run(['package t\np = [1, 2]'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":[1,2]}]}]');
  assert.equal(run(['package t\np = {"a": 1}'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":{"a":1}}]}]');
  assert.equal(run(['package t\np = {1, 2}'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":[1,2]}]}]');
  assert.equal(run(['package t\np = count([1, 2])'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":2}]}]');
  assert.equal(run(['package t\np = 1 + 2'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":3}]}]');
  assert.equal(run(['package t\np = x if { x := 4 }'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":4}]}]');
  assert.equal(run(['package t\np = input.x'], 'data.t.p', { input: '{"x": 9}' }), '[{"expressions":[{"text":"data.t.p","value":9}]}]');
});

test('ground multi-key heads, at any depth', () => {
  assert.equal(run(['package t\np.q := 7'], 'data.t.p.q'), '[{"expressions":[{"text":"data.t.p.q","value":7}]}]');
  assert.equal(run(['package t\np.q.r := 7'], 'data.t.p.q.r'), '[{"expressions":[{"text":"data.t.p.q.r","value":7}]}]');
  assert.equal(run(['package t\np.q.r.s := 7'], 'data.t.p.q.r.s'), '[{"expressions":[{"text":"data.t.p.q.r.s","value":7}]}]');
  assert.equal(run(['package t\np.q.r = [1, 2]'], 'data.t.p.q.r'), '[{"expressions":[{"text":"data.t.p.q.r","value":[1,2]}]}]');
  assert.equal(run(['package t\np.q := input.x'], 'data.t.p.q', { input: '{"x": 3}' }), '[{"expressions":[{"text":"data.t.p.q","value":3}]}]');
});

test('a package read whole is the extent of its multi-key heads', () => {
  assert.equal(run(['package t\np.q := 7\np.r := 8'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":{"q":7,"r":8}}]}]');
  assert.equal(
    run(['package t\np.q.r := 7\np.q.s := 8\np.z := 9'], 'data.t.p'),
    '[{"expressions":[{"text":"data.t.p","value":{"q":{"r":7,"s":8},"z":9}}]}]',
  );
  assert.equal(run(['package t\np := 1\nq := 2'], 'data.t'), '[{"expressions":[{"text":"data.t","value":{"p":1,"q":2}}]}]');
});

test('several definitions agree, or only one holds', () => {
  const two = 'package t\np := 1 if { input.x == 1 }\np := 1 if { input.x == 2 }';
  assert.equal(run([two], 'data.t.p', { input: '{"x": 2}' }), '[{"expressions":[{"text":"data.t.p","value":1}]}]');
  const diff = 'package t\np := 1 if { input.x == 1 }\np := 2 if { input.x == 2 }';
  assert.equal(run([diff], 'data.t.p', { input: '{"x": 1}' }), '[{"expressions":[{"text":"data.t.p","value":1}]}]');
  assert.equal(run(['package t\np.q.r := 1\np.q.r := 1'], 'data.t.p.q.r'), '[{"expressions":[{"text":"data.t.p.q.r","value":1}]}]');
  assert.equal(run(['package t\np := input.a[_]'], 'data.t.p', { input: '{"a": [1, 1]}' }), '[{"expressions":[{"text":"data.t.p","value":1}]}]');
});

test('two values for one rule is the conflict error, naming each value and its rule', () => {
  conflict(['package t\np := 1\np := 2'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3');
  conflict(
    ['package t\np := 1 if { input.x == 1 }\np := 2 if { input.y == 2 }'],
    'data.t.p',
    'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3',
    { input: '{"x": 1, "y": 2}' },
  );
  conflict(['package t\np := 1\np = 2'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3');
  conflict(['package t\np := "a"\np := "b"'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  "a" at module-0.rego:2\n  "b" at module-0.rego:3');
  conflict(['package t\np := {"a": 1}\np := {"a": 2}'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  {"a": 1} at module-0.rego:2\n  {"a": 2} at module-0.rego:3');
  conflict(['package t\np := 1\np := 1\np := 2\np := 3'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:4\n  3 at module-0.rego:5');
  conflict(['package t\np := input.a[_]'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:2', { input: '{"a": [1, 2]}' });
  conflict(['package t\np.q.r := input.a[i]'], 'data.t.p', 'rule data.t.p.q.r produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:2', { input: '{"a": [1, 2]}' });
  conflict(['package t\np := 2', 'package t\np := 1'], 'data.t.p', 'rule data.t.p produced conflicting values:\n  2 at module-0.rego:2\n  1 at module-1.rego:2');
});

test('modules are taken in file-name order, and the conflict list stops at ten lines', () => {
  const eleven = Array.from({ length: 11 }, (_, i) => `package t\np := ${i + 1}`);
  conflict(
    eleven,
    'data.t.p',
    'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-1.rego:2\n  11 at module-10.rego:2\n  3 at module-2.rego:2\n  4 at module-3.rego:2\n  5 at module-4.rego:2\n  6 at module-5.rego:2\n  7 at module-6.rego:2\n  8 at module-7.rego:2\n  9 at module-8.rego:2\n  ...',
  );
  const ten = Array.from({ length: 10 }, (_, i) => `package t\np := ${i + 1}`);
  conflict(
    ten,
    'data.t.p',
    'rule data.t.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-1.rego:2\n  3 at module-2.rego:2\n  4 at module-3.rego:2\n  5 at module-4.rego:2\n  6 at module-5.rego:2\n  7 at module-6.rego:2\n  8 at module-7.rego:2\n  9 at module-8.rego:2\n  10 at module-9.rego:2',
  );
});

test('a rule reads another rule, in a chain, and a rule is undefined when its value is', () => {
  assert.equal(run(['package t\np := data.t.q + 1\nq := 3'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":4}]}]');
  assert.equal(run(['package t\np := data.t.q\nq := data.t.r\nr := 42'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":42}]}]');
  assert.equal(run(['package t\np := data.t.q.r\nq.r := 6'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":6}]}]');
  assert.equal(run(['package t\np := 1 if { false }'], 'data.t.p'), '[]');
  assert.equal(run(['package t\np := input.zzz'], 'data.t.p'), '[]');
  assert.equal(run(['package t\np := 5 if { input.x == 1 }'], 'data.t.p'), '[]');
});

test('a builtin error in a rule leaves it undefined', () => {
  // The operands are `any`-typed, so no compile-time type error fires: the error is the evaluation's. A strict
  // query's first such error is the builtin-table path's (L015-compare, L038-arith): the simple builtins still
  // answer undefined there, so this leaf asserts the non-strict side only.
  assert.equal(run(['package t\np := input.x + input.y'], 'data.t.p', { input: '{"x": 1, "y": "a"}' }), '[]');
  assert.equal(run(['package t\np := 9 if { z := input.x + input.y }'], 'data.t.p', { input: '{"x": 1, "y": "a"}' }), '[]');
  assert.equal(run(['package t\np := count(input.x)'], 'data.t.p', { input: '{"x": 1}' }), '[]');
});

test('base data and rules under one path, and rules over two packages', () => {
  assert.equal(run(['package t\np.q := 7'], 'data.t.p', { data: '{"t": {"p": {"z": 0}}}' }), '[{"expressions":[{"text":"data.t.p","value":{"q":7,"z":0}}]}]');
  assert.equal(run(['package t\np := 7'], 'data.t', { data: '{"t": {"q": 0}}' }), '[{"expressions":[{"text":"data.t","value":{"p":7,"q":0}}]}]');
  assert.equal(run(['package a\np := 1', 'package b\nq := 2'], 'data'), '[{"expressions":[{"text":"data","value":{"a":{"p":1},"b":{"q":2}}}]}]');
});

test('a rule that reads itself is the recursion error, from its earliest-defined rule', () => {
  recursion(['package t\np := data.t.p'], 'data.t.p', 'rule data.t.p is recursive: data.t.p -> data.t.p');
  recursion(['package t\np := data.t.q\nq := data.t.p'], 'data.t.p', 'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.p');
  recursion(['package t\np := data.t.q\nq := data.t.p'], 'data.t.q', 'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.p');
  recursion(
    ['package t\np := data.t.q\nq := data.t.r\nr := data.t.p'],
    'data.t.q',
    'rule data.t.p is recursive: data.t.p -> data.t.q -> data.t.r -> data.t.p',
  );
  recursion(['package t\nq := data.t.p', 'package t\np := data.t.q'], 'data.t.p', 'rule data.t.q is recursive: data.t.q -> data.t.p -> data.t.q');
});

test('values keep their exact text and sets their order', () => {
  assert.equal(run(['package t\np := 1.50\nq = 1e2'], 'data.t'), '[{"expressions":[{"text":"data.t","value":{"p":1.50,"q":1e2}}]}]');
  assert.equal(run(['package t\np := {3, 1, 2}'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":[1,2,3]}]}]');
  assert.equal(run(['package t\np := {"a": {"b": [1, 2, {"c": true}]}}'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":{"a":{"b":[1,2,{"c":true}]}}}]}]');
  assert.equal(run(['package t\np := 5'], 'data.t.p > 3'), '[{"expressions":[{"text":"data.t.p > 3","value":true}]}]');
  assert.equal(run(['package t\np := 5'], 'x := data.t.p; x'), '[{"bindings":{"x":5},"expressions":[{"text":"x := data.t.p","value":true},{"text":"x","value":5}]}]');
});

test('the seed behaviour this leaf keeps: a default, one else step, and with', () => {
  assert.equal(run(['package t\ndefault p := 99\np := 1 if { false }'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":99}]}]');
  assert.equal(run(['package t\np := 1 if { false } else := 2'], 'data.t.p'), '[{"expressions":[{"text":"data.t.p","value":2}]}]');
  assert.equal(run(['package t\np := 1 if { false } else := 2 if { false }'], 'data.t.p'), '[]');
  assert.equal(run(['package t\np := input.x'], 'data.t.p with input as {"x": 7}'), '[{"expressions":[{"text":"data.t.p with input as {\\"x\\": 7}","value":7}]}]');
  assert.equal(run(['package t\np.q := input.x'], 'data.t.p.q with input as {"x": 8}'), '[{"expressions":[{"text":"data.t.p.q with input as {\\"x\\": 8}","value":8}]}]');
});
