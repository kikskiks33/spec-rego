// L019-virtual-docs: undefined refs over a package (see virtual-docs.js).

import { afterStages, onStageError } from '../../core/compile.js';
import { CODES, regoError } from '../../core/errors.js';
import { nodeAt } from '../../core/rule-tree.js';
import { isString } from '../../core/value.js';
import { domainTypes, fixedType } from './fixed-types.js';

// Undefined refs over a package. A package's keys are strings, so OPA's type checker refuses a
// segment it knows is no string over a node that holds rules below it: a composite segment
// (`data.a[[1]]`) at the root or one step down, and a variable the body has already fixed to a
// non-string (`k := 1; data.a.b[k]`, `some k in [1]; data.test[k]`, a call or ref segment of
// known non-string type, `data.test[count([1])]`) at any depth. `k in [1]` against a package
// ref binding `k` is instead the match error, either way round. A ground non-string segment deeper than one
// step (`data.a.b[1]`) it allows, as a place that is simply undefined; the modules stage refuses
// that one too, so that refusal is reviewed and let through. A variable a package ref binds is a
// string, so fixing it to a non-string later in the body is OPA's match error.
function holdsRules(node) {
  return node.rules !== null || [...node.children.values()].some(holdsRules);
}

const isPackage = (node) => node !== undefined && node.rules === null
  && node.children.size > 0 && holdsRules(node)
  && [...node.children.values()].every((child) => isString(child.key));

// The tree node the ground string segments before index `i` name, or undefined.
function nodeBefore(tree, path, i) {
  const keys = [];
  for (let j = 0; j < i; j += 1) {
    if (path[j].kind !== 'Scalar' || !isString(path[j].value)) return undefined;
    keys.push(path[j].value);
  }
  return nodeAt(tree, keys);
}

const COMPOSITE = new Set(['ArrayTerm', 'ObjectTerm', 'SetTerm']);
const LITERALS = new Set(['Expr', 'Every', 'Some', 'SomeIn', 'And', 'Or', 'Not', 'With']);

// A term as OPA writes it in an undefined-ref message.
function termText(term) {
  if (term.kind === 'Scalar') return isString(term.value) ? JSON.stringify(term.value) : term.text;
  if (term.kind === 'Var') return term.text ?? term.name;
  if (term.kind === 'ArrayTerm') return `[${term.items.map(termText).join(', ')}]`;
  if (term.kind === 'SetTerm') {
    return term.text?.startsWith('set(') ? term.text : `{${term.items.map(termText).join(', ')}}`;
  }
  if (term.kind === 'ObjectTerm') {
    return `{${term.entries.map(([k, v]) => `${termText(k)}: ${termText(v)}`).join(', ')}}`;
  }
  if (term.kind === 'Call') return `${term.fn.text}(${term.args.map(termText).join(', ')})`;
  if (term.kind === 'Ref') return refTextOf(term);
  return term.text ?? '';
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function refTextOf(ref) {
  let text = 'data';
  for (const seg of ref.path) {
    const named = seg.kind === 'Scalar' && isString(seg.value) && NAME.test(seg.value);
    text += named ? `.${seg.value}` : `[${termText(seg)}]`;
  }
  return text;
}

const isDataRef = (value) => value.kind === 'Ref'
  && value.head?.kind === 'Var' && value.head.name === 'data';

// Whether a segment over a package is one OPA's type checker refuses: a composite at the
// root or one step down, or a call/ref of known non-string type at any depth.
function segmentRefused(seg, i, env, tree) {
  const composite = COMPOSITE.has(seg.kind)
    || (seg.kind === 'Call' && seg.fn?.head?.name === 'set');
  if (i <= 1 && composite) return true;
  return (seg.kind === 'Call' || seg.kind === 'Ref') && fixedType(seg, env, tree) === 'other';
}

function checkRef(ref, tree, env, bound, allowFunction) {
  const ground = ref.path.length > 0
    && ref.path.every((seg) => seg.kind === 'Scalar' && isString(seg.value));
  if (ground && !allowFunction
    && nodeBefore(tree, ref.path, ref.path.length)?.rules?.kind === 'function') {
    throw regoError(CODES.type, `function ${refTextOf(ref)} used as reference, not called`);
  }
  for (let i = 0; i < ref.path.length; i += 1) {
    const seg = ref.path[i];
    if (!isPackage(nodeBefore(tree, ref.path, i))) continue;
    if (segmentRefused(seg, i, env, tree)) {
      throw regoError(CODES.type, `undefined ref: ${refTextOf(ref)}`);
    }
    if (seg.kind !== 'Var') continue;
    if (env.get(seg.name) === 'other') {
      throw regoError(CODES.type, `undefined ref: ${refTextOf(ref)}`);
    }
    if (!env.has(seg.name)) bound.add(seg.name);
  }
}

// The [variable, term] pairs an assign/eq literal fixes, destructuring arrays included.
function fixedPairs(term) {
  if (term?.kind !== 'Call' || term.args?.length !== 2) return [];
  const name = term.fn?.head?.name;
  if (name !== 'assign' && name !== 'eq') return [];
  const [left, right] = term.args;
  const pairs = [[left, right], [right, left]];
  if (left.kind === 'ArrayTerm' && right.kind === 'ArrayTerm') {
    left.items.forEach((item, i) => { if (right.items[i]) pairs.push([item, right.items[i]]); });
    right.items.forEach((item, i) => { if (left.items[i]) pairs.push([item, left.items[i]]); });
  }
  return pairs;
}

function applyPairs(pairs, env, ownBound, tree) {
  for (const [varTerm, valueTerm] of pairs) {
    if (varTerm.kind !== 'Var') continue;
    const type = fixedType(valueTerm, env, tree);
    if (type === null) continue;
    if (type === 'other' && ownBound?.has(varTerm.name) && !env.has(varTerm.name)) {
      throw regoError(CODES.type, 'match error');
    }
    if (!env.has(varTerm.name)) env.set(varTerm.name, type);
  }
}

// A rule's or comprehension's value/key/term, checked under the types its body fixes.
function checkWithBody(value, ctx) {
  const bodyEnv = new Map(ctx.env);
  for (const literal of value.body) {
    applyPairs(fixedPairs(literal?.term), bodyEnv, null, ctx.tree);
    applySomeIn(literal, bodyEnv, ctx.tree);
  }
  for (const field of ['value', 'key', 'term']) {
    if (value[field]) checkValue(value[field], { ...ctx, env: bodyEnv });
  }
  checkValue(value.body, ctx);
}

function checkEntries(value, ctx) {
  for (const [key, item] of Object.entries(value)) {
    if (key === 'tree' || key === 'target' || key === 'imports') continue;
    if (value.kind === 'Call' && key === 'fn') continue;
    checkValue(item, { ...ctx, allowFunction: ctx.allowFunction || key === 'with' });
  }
}

// Every data ref under `value`, checked with the variable types ctx.env fixes; ctx.bound
// collects the variables a package ref binds (strings) for the body's match-error check.
function checkValue(value, ctx) {
  if (value === null || typeof value !== 'object' || ctx.seen.has(value)) return;
  ctx.seen.add(value);
  if (Array.isArray(value)) {
    const isBody = value.length > 0 && value.every((v) => LITERALS.has(v?.kind));
    if (isBody) checkBody(value, { ...ctx, env: new Map(ctx.env), bound: new Set() });
    else for (const item of value) checkValue(item, ctx);
    return;
  }
  if (isDataRef(value)) checkRef(value, ctx.tree, ctx.env, ctx.bound, ctx.allowFunction);
  const hasBody = Array.isArray(value.body)
    && ('value' in value || 'key' in value || 'term' in value);
  if (hasBody) checkWithBody(value, ctx);
  else checkEntries(value, ctx);
}

// A `some k, v in <collection>` literal fixes its variables to the collection's key and
// value types for the rest of the body.
function applySomeIn(literal, env, tree) {
  if (literal?.kind !== 'SomeIn') return;
  const types = domainTypes(literal.domain, env, tree);
  for (const [term, type] of [[literal.key, types.key], [literal.value, types.value]]) {
    if (term?.kind === 'Var' && type !== null && !env.has(term.name)) env.set(term.name, type);
  }
}

// The variables a body's own data refs bind as package keys, nested bodies left out.
function packageBoundVars(body, tree) {
  const bound = new Set();
  const walk = (value, seen) => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value.body) && ('value' in value || 'key' in value || 'term' in value)) return;
    if (isDataRef(value)) {
      value.path.forEach((seg, i) => {
        if (seg.kind === 'Var' && isPackage(nodeBefore(tree, value.path, i))) bound.add(seg.name);
      });
    }
    for (const [key, item] of Object.entries(value)) {
      if (key !== 'tree' && key !== 'target' && !(value.kind === 'Call' && key === 'fn')) walk(item, seen);
    }
  };
  for (const literal of body) walk(literal, new Set());
  return bound;
}

// One body, literal by literal: refs are checked against the types fixed so far, and an
// assign/eq fixing a package-bound variable to a non-string is the match error, as is
// `k in <non-strings>` for a variable a package ref in the body binds.
function checkBody(body, ctx) {
  const bound = packageBoundVars(body, ctx.tree);
  for (const literal of body) {
    const term = literal?.term;
    if (term?.kind === 'Call' && term.fn?.head?.name === 'internal.member_2'
      && term.args[0]?.kind === 'Var' && bound.has(term.args[0].name)
      && domainTypes(term.args[1], ctx.env, ctx.tree).value === 'other') {
      throw regoError(CODES.type, 'match error');
    }
  }
  const ownBound = new Set();
  for (const literal of body) {
    checkValue(literal, { ...ctx, bound: ownBound });
    applyPairs(fixedPairs(literal?.term), ctx.env, ownBound, ctx.tree);
    applySomeIn(literal, ctx.env, ctx.tree);
  }
}

afterStages((program) => {
  const ctx = {
    tree: program.tree, env: new Map(), bound: new Set(), seen: new Set(), allowFunction: false,
  };
  checkValue(program.modules, ctx);
  checkValue(program.query, ctx);
});

// Every data ref under `value`, for the review below.
function collectRefs(value, seen, out) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (isDataRef(value)) out.push(value);
  for (const [key, item] of Object.entries(value)) {
    if (key === 'tree' || key === 'target' || key === 'imports') continue;
    if (value.kind === 'Call' && key === 'fn') continue;
    collectRefs(item, seen, out);
  }
}

const groundFunction = (tree, ref) => ref.path.length > 0
  && ref.path.every((seg) => seg.kind === 'Scalar' && isString(seg.value))
  && nodeBefore(tree, ref.path, ref.path.length)?.rules?.kind === 'function';

// The modules stage refuses a ground non-string segment over any package node; OPA allows it
// below the first step, so a refusal that is only that is let through.
onStageError((_stage, error, program) => {
  const errors = error?.errors;
  if (!Array.isArray(errors) || errors.length === 0) return false;
  const refs = [];
  collectRefs(program.query, new Set(), refs);
  collectRefs(program.modules, new Set(), refs);
  if (errors.some((e) => e.code === CODES.type && e.message.includes('invalid argument'))) {
    const fnRef = refs.find((ref) => groundFunction(program.tree, ref));
    if (fnRef !== undefined) {
      throw regoError(CODES.type, `function ${refTextOf(fnRef)} used as reference, not called`);
    }
  }
  const allowed = new Set();
  for (const ref of refs) {
    const segAt = (i) => ref.path[i];
    const badAt = (i) => segAt(i).kind === 'Scalar' && !isString(segAt(i).value)
      && isPackage(nodeBefore(program.tree, ref.path, i));
    const bad = ref.path.some((seg, i) => i >= 2 && badAt(i));
    const early = ref.path.some((seg, i) => i <= 1 && badAt(i));
    if (bad && !early) allowed.add(`undefined ref: ${ref.text}`);
  }
  return errors.every((e) => e.code === CODES.type && allowed.has(e.message));
});
