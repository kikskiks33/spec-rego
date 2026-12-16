// L022-some: `some x, y`: declared locals and their scope (DESIGN.md "The AST").

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (modules, query, extra = {}) => rego({ modules, query, ...extra });

test('a declared local iterates an equality over a ref index', () => {
  const modules = ['package test\np := foo if { some foo; foo == input.foos[foo] }'];
  assert.equal(
    run(modules, 'data.test.p = x', { input: '{"foos":[2,1,0]}' }),
    '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]',
  );
});

test('a some in the query is no expression of the result', () => {
  assert.equal(
    run([], 'some x; x = 1'),
    '[{"bindings":{"x":1},"expressions":[{"text":"x = 1","value":true}]}]',
  );
});

test('a local named input or data shadows the root document', () => {
  assert.equal(
    run(['package test\np := x if { some input; input = 1; x = input }'], 'data.test.p = x'),
    '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]',
  );
  assert.equal(
    run(['package test\np := x if { some data; data = 1; x = data }'], 'data.test.p = x'),
    '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]',
  );
});

test('some … in reads a pattern value', () => {
  assert.equal(
    run(['package test\np := x if { some {"foo": x} in [{"foo": 100}] }'], 'data.test.p = x'),
    '[{"bindings":{"x":100},"expressions":[{"text":"data.test.p = x","value":true}]}]',
  );
});
