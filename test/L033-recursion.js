// L033-recursion: rules and functions that depend on themselves (DESIGN.md "Compile stages").

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (modules, query = 'data.test.p = x', extra = {}) => rego({ modules, query, ...extra });
const recursive = (modules, message, query, extra) => assert.throws(
  () => run(modules, query, extra),
  (err) => err.code === 'rego_recursion_error' && err.message === message,
);

test('a cycle through functions names every rule set on the chain', () => {
  recursive(
    ['package test\np := f(1)\nf(x) := g(x)\ng(x) := data.test.p'],
    'rule data.test.p is recursive: data.test.p -> data.test.f -> data.test.g -> data.test.p',
  );
  recursive(
    ['package test\nf(x) := g(x)\ng(x) := h(x)\nh(x) := f(x)\np := f(1)'],
    'rule data.test.f is recursive: data.test.f -> data.test.g -> data.test.h -> data.test.f',
  );
});

test('an unused cycle is still reported, however long', () => {
  recursive(
    ['package test\np := 1\nq := r\nr := s\ns := q'],
    'rule data.test.q is recursive: data.test.q -> data.test.r -> data.test.s -> data.test.q',
  );
});

test('object and ref heads are named with their head variables', () => {
  recursive(
    ['package test\np[x] := data.test.p[x]'],
    'rule data.test.p[x] is recursive: data.test.p[x] -> data.test.p[x]',
  );
  recursive(
    ['package test\np[x].q[y] := data.test.p[x].q[y]'],
    'rule data.test.p[x].q[y] is recursive: data.test.p[x].q[y] -> data.test.p[x].q[y]',
  );
  recursive(
    ['package test\np[input.k] := data.test.p'],
    'rule data.test.p[__local0__] is recursive: data.test.p[__local0__] -> data.test.p[__local0__]',
  );
});

test('a variable segment makes a may-be edge, explained', () => {
  recursive(
    ['package test\np := data.test[x]'],
    'rule data.test.p may be recursive: data.test.p -> data.test.p (data.test[x] refers to data.test.p if x is "p")',
  );
});

test('no cycle, no error', () => {
  assert.equal(
    run(['package test\np := q\nq := 1']),
    '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]',
  );
});
