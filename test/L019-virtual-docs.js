// L019-virtual-docs: a package as an object, variables in refs over the rule tree, dynamic dispatch.
// Expected outcomes are OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const nested = ['package a.b\np := 1\nq := 2\n', 'package a.c\nr := 3\n'];
const flat = ['package test\np := 1\nq := 2\ns contains 3\no[k] := v if { k := "x"; v := 5 }\nundef := 9 if { false }\n'];

test('a ref that stops above rules is the package as an object', () => {
  assert.equal(rego({ modules: nested, query: 'data.a' }),
    '[{"expressions":[{"text":"data.a","value":{"b":{"p":1,"q":2},"c":{"r":3}}}]}]');
  assert.equal(rego({ modules: nested, query: 'data' }),
    '[{"expressions":[{"text":"data","value":{"a":{"b":{"p":1,"q":2},"c":{"r":3}}}}]}]');
  // An undefined rule contributes nothing; a set and an object rule contribute their whole values.
  assert.equal(rego({ modules: flat, query: 'data.test' }),
    '[{"expressions":[{"text":"data.test","value":{"o":{"x":5},"p":1,"q":2,"s":[3]}}]}]');
});

test('an empty package, and one whose rules are undefined, stand as {}', () => {
  assert.equal(rego({ modules: ['package a.b\n'], query: 'data' }),
    '[{"expressions":[{"text":"data","value":{"a":{"b":{}}}}]}]');
  assert.equal(rego({ modules: ['package a.b\np := 1 if { false }\n'], query: 'data.a' }),
    '[{"expressions":[{"text":"data.a","value":{"b":{}}}]}]');
  assert.equal(rego({ modules: ['package test\nf(x) := x\np := 1\n'], query: 'data.test' }),
    '[{"expressions":[{"text":"data.test","value":{"p":1}}]}]');
});

test('a variable over a nested package ranges over its children', () => {
  assert.equal(rego({ modules: nested, query: 'data[x]' }),
    '[{"bindings":{"x":"a"},"expressions":[{"text":"data[x]","value":{"b":{"p":1,"q":2},"c":{"r":3}}}]}]');
  assert.equal(rego({ modules: nested, query: 'data.a[x]' }),
    '[{"bindings":{"x":"b"},"expressions":[{"text":"data.a[x]","value":{"p":1,"q":2}}]},'
    + '{"bindings":{"x":"c"},"expressions":[{"text":"data.a[x]","value":{"r":3}}]}]');
  assert.equal(rego({ modules: nested, query: 'data.a[x][y]' }),
    '[{"bindings":{"x":"b","y":"p"},"expressions":[{"text":"data.a[x][y]","value":1}]},'
    + '{"bindings":{"x":"b","y":"q"},"expressions":[{"text":"data.a[x][y]","value":2}]},'
    + '{"bindings":{"x":"c","y":"r"},"expressions":[{"text":"data.a[x][y]","value":3}]}]');
  assert.equal(rego({ modules: ['package test\np.q := 1\np.r := 2\n'], query: 'data.test[x]' }),
    '[{"bindings":{"x":"p"},"expressions":[{"text":"data.test[x]","value":{"q":1,"r":2}}]}]');
});

test('dynamic dispatch: the rest of the ref reads each child alone', () => {
  assert.equal(rego({ modules: nested, query: 'data.a[x].p' }),
    '[{"bindings":{"x":"b"},"expressions":[{"text":"data.a[x].p","value":1}]}]');
  // A conflicting sibling rule raises nothing when the ref names another rule of the child...
  const conflict = ['package a.b\np := 1\np := 2\nq := 3\n', 'package a.c\nq := 4\n'];
  assert.equal(rego({ modules: conflict, query: 'data.a[x].q' }),
    '[{"bindings":{"x":"b"},"expressions":[{"text":"data.a[x].q","value":3}]},'
    + '{"bindings":{"x":"c"},"expressions":[{"text":"data.a[x].q","value":4}]}]');
  // ...but reading the child whole raises the conflict.
  assert.throws(() => rego({ modules: conflict, query: 'data.a[x]' }),
    (err) => err.name === 'RegoError' && err.code === 'eval_conflict_error');
  // The dispatched variable may be named again later in the ref.
  assert.equal(rego({ modules: ['package test\np.q := 1\n'], query: 'data.test[x][x]' }), '[]');
  assert.equal(rego({ modules: nested, query: 'data.a[x] = data.a[x]' }),
    '[{"bindings":{"x":"b"},"expressions":[{"text":"data.a[x] = data.a[x]","value":true}]},'
    + '{"bindings":{"x":"c"},"expressions":[{"text":"data.a[x] = data.a[x]","value":true}]}]');
});

test('dispatch inside a rule body, and through a computed segment', () => {
  const modules = ['package a.b\np := 1\n', 'package test\nq := data.a[x]\n'];
  assert.equal(rego({ modules, query: 'data.test.q' }),
    '[{"expressions":[{"text":"data.test.q","value":{"p":1}}]}]');
  assert.equal(rego({ modules: nested, query: 'data[input.k][x]', input: '{"k":"a"}' }),
    '[{"bindings":{"x":"b"},"expressions":[{"text":"data[input.k][x]","value":{"p":1,"q":2}}]},'
    + '{"bindings":{"x":"c"},"expressions":[{"text":"data[input.k][x]","value":{"r":3}}]}]');
  const lib = ['package lib\na := 1\nb := 2\n', 'package test\np := data.lib[input.k]\n'];
  assert.equal(rego({ modules: lib, query: 'data.test.p', input: '{"k":"b"}' }),
    '[{"expressions":[{"text":"data.test.p","value":2}]}]');
});

test('an empty base document still leaves the variable to the rules', () => {
  assert.equal(rego({ modules: flat, query: 'data[x]', data: '{}' }),
    '[{"bindings":{"x":"test"},"expressions":[{"text":"data[x]","value":{"o":{"x":5},"p":1,"q":2,"s":[3]}}]}]');
  assert.equal(rego({ modules: flat, query: 'data.test[x]', data: '{"test":{}}' }),
    '[{"bindings":{"x":"o"},"expressions":[{"text":"data.test[x]","value":{"x":5}}]},'
    + '{"bindings":{"x":"p"},"expressions":[{"text":"data.test[x]","value":1}]},'
    + '{"bindings":{"x":"q"},"expressions":[{"text":"data.test[x]","value":2}]},'
    + '{"bindings":{"x":"s"},"expressions":[{"text":"data.test[x]","value":[3]}]}]');
});

test('undefined places stay undefined', () => {
  assert.equal(rego({ modules: nested, query: 'data.a.nope' }), '[]');
  assert.equal(rego({ modules: nested, query: 'data.nope[x]' }), '[]');
  assert.equal(rego({ modules: flat, query: 'data.test.undef' }), '[]');
  assert.equal(rego({ modules: flat, query: 'k := "nope"; data.test[k]' }), '[]');
});

test('a segment a package cannot hold is an undefined ref', () => {
  const typeError = (message) => (err) => err.name === 'RegoError'
    && err.code === 'rego_type_error' && err.message === message;
  assert.throws(() => rego({ modules: nested, query: 'data.a[[1]]' }),
    typeError('undefined ref: data.a[[1]]'));
  assert.throws(() => rego({ modules: nested, query: 'data[[x]] = y' }),
    typeError('undefined ref: data[[x]]'));
  assert.throws(() => rego({ modules: nested, query: 'k := 1; data.a.b[k]' }),
    typeError('undefined ref: data.a.b[k]'));
  assert.throws(() => rego({ modules: nested, query: 'data.a[x] = y; x = 1' }),
    typeError('match error'));
  // A ground non-string segment below the first step is simply undefined, not an error.
  assert.equal(rego({ modules: nested, query: 'data.a.b[1]' }), '[]');
  // A suffix naming a function of a dispatched child reads nothing.
  const withFn = ['package a.b\np := 1\nf(x) := x\n', 'package a.c\np := 2\n'];
  assert.equal(rego({ modules: withFn, query: 'data.a[x].f' }), '[]');
  assert.throws(() => rego({ modules: withFn, query: 'count(data.a.b.f)' }),
    typeError('function data.a.b.f used as reference, not called'));
});
