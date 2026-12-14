'use strict';

// Conservative computed-property candidate analysis. A candidate is reported only
// when its key comes from a finite literal set and its receiver has statically
// observed own properties. This is evidence for review, never a deletion proof.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const eslintScope = require('eslint-scope');

const EXT = new Set(['.js', '.cjs', '.mjs']);
const SKIP = new Set(['.git', 'node_modules', 'coverage', 'dist', 'test-results', 'playwright-report']);
const MAX_VALUES = 32;

function walk(root) {
  const out = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && EXT.has(path.extname(file))) out.push(path.resolve(file));
    }
  }
  visit(root);
  return out.sort();
}
function rel(root, file) { return path.relative(root, file).split(path.sep).join('/'); }
function resolveModuleFile(from, spec, fileSet) {
  if (typeof spec !== 'string' || !spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), spec);
  const candidates = path.extname(base)
    ? [base]
    : [base, ...['.js', '.cjs', '.mjs'].map(ext => base + ext), ...['.js', '.cjs', '.mjs'].map(ext => path.join(base, 'index' + ext))];
  return candidates.find(candidate => fileSet.has(candidate)) || null;
}
function parse(file) {
  const source = fs.readFileSync(file, 'utf8');
  let error;
  for (const sourceType of ['script', 'module']) {
    try { return acorn.parse(source, { ecmaVersion: 'latest', sourceType, locations: true, ranges: true }); }
    catch (caught) { error = caught; }
  }
  throw error;
}
function visit(node, fn, parent = null) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  fn(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'start', 'end', 'range'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(child => visit(child, fn, node));
    else if (value && typeof value.type === 'string') visit(value, fn, node);
  }
}
function visitFunctionBody(fn, callback) {
  const walk = (node, rootNode = false, parent = null) => {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
    if (!rootNode && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
    callback(node, parent);
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'start', 'end', 'range'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(child => walk(child, false, node));
      else if (value && typeof value.type === 'string') walk(value, false, node);
    }
  };
  walk(fn.body, true, fn);
}
function bindingsFor(ast) {
  const manager = eslintScope.analyze(ast, { ecmaVersion: 2022, sourceType: ast.sourceType || 'script', optimistic: false, ignoreEval: false });
  const result = new Map();
  const debugFixture = ast.body?.some(node => node.type === 'VariableDeclaration' && node.declarations?.some(d => d.id?.name === 'reflection'));
  if (debugFixture) console.error('[reflect-scope-trace]', JSON.stringify(manager.scopes.map(scope => ({
    type: scope.type,
    variables: (scope.variables || []).map(v => ({ name: v.name, identifiers: (v.identifiers || []).map(id => ({ name: id.name, line: id.loc?.start.line, column: id.loc?.start.column })), refs: (v.references || []).map(r => ({ name: r.identifier?.name, line: r.identifier?.loc?.start.line, column: r.identifier?.loc?.start.column, resolved: r.resolved?.name })) })),
    references: (scope.references || []).map(r => ({ name: r.identifier?.name, line: r.identifier?.loc?.start.line, column: r.identifier?.loc?.start.column, resolved: r.resolved?.name })),
    through: (scope.through || []).map(r => ({ name: r.identifier?.name, line: r.identifier?.loc?.start.line, column: r.identifier?.loc?.start.column, resolved: r.resolved?.name }))
  }))));
  for (const scope of manager.scopes) {
    for (const variable of scope.variables || []) {
      const first = variable.identifiers && variable.identifiers[0];
      const key = variable.name + '@' + (first?.loc?.start.line || 0) + ':' + (first?.loc?.start.column || 0);
      for (const id of variable.identifiers || []) result.set(id, key);
      for (const def of variable.defs || []) if (def.name) result.set(def.name, key);
      // Resolve references from their owning variable as well as the scope
      // reference list. This preserves binding identity for references that
      // eslint-scope records on the variable but does not expose as resolved
      // entries in the containing scope's references array.
      for (const ref of variable.references || []) result.set(ref.identifier, key);
    }
    for (const ref of scope.references || []) if (ref.resolved) {
      const first = ref.resolved.identifiers && ref.resolved.identifiers[0];
      result.set(ref.identifier, ref.resolved.name + '@' + (first?.loc?.start.line || 0) + ':' + (first?.loc?.start.column || 0));
    }
  }
  return result;
}
function unionInto(map, key, values) {
  if (!key || !values || !values.size || values.size > MAX_VALUES) return false;
  const prior = map.get(key) || new Set();
  const next = new Set([...prior, ...values]);
  if (next.size > MAX_VALUES || next.size === prior.size && [...next].every(value => prior.has(value))) return false;
  map.set(key, next);
  return true;
}
function valuesOf(node, env, bindings, depth = 0) {
  if (!node || depth > 10) return null;
  if (node.type === 'Literal' && ['string', 'number'].includes(typeof node.value)) return new Set([String(node.value)]);
  if (node.type === 'Identifier') return env.get(bindings.get(node)) || null;
  if (node.type === 'TemplateLiteral') {
    if (!node.expressions.length) return new Set([node.quasis[0].value.cooked]);
    return null;
  }
  if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') {
    const left = valuesOf(node.consequent || node.left, env, bindings, depth + 1);
    const right = valuesOf(node.alternate || node.right, env, bindings, depth + 1);
    if (!left || !right || left.size + right.size > MAX_VALUES) return null;
    return new Set([...left, ...right]);
  }
  if (node.type === 'SequenceExpression') return valuesOf(node.expressions[node.expressions.length - 1], env, bindings, depth + 1);
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = valuesOf(node.left, env, bindings, depth + 1);
    const right = valuesOf(node.right, env, bindings, depth + 1);
    if (!left || !right || left.size * right.size > MAX_VALUES) return null;
    return new Set([...left].flatMap(a => [...right].map(b => a + b)));
  }
  return null;
}
function bindDestructuredPattern(pattern, source, context, depth = 0) {
  if (!pattern || depth > 8) return;
  const { env, bindings, invalidatedBindings, owners, aliases, arrays, storageMaps } = context;
  if (pattern.type === 'AssignmentPattern') {
    bindDestructuredPattern(pattern.left, source || pattern.right, context, depth + 1);
    return;
  }
  if (pattern.type === 'Identifier') {
    const key = bindings.get(pattern);
    if (!key) return;
    if (!source || source.type === 'RestElement') {
      invalidatedBindings.add(key); env.delete(key); aliases.delete(key); owners.delete(key); arrays.delete(key); storageMaps.delete(key);
      return;
    }
    const values = valuesOf(source, env, bindings);
    if (values) unionInto(env, key, values);
    else env.delete(key);
    if (source.type === 'Identifier') {
      const sourceKey = bindings.get(source);
      if (sourceKey) {
        aliases.set(key, sourceKey);
        if (arrays.has(sourceKey)) arrays.add(key);
        if (storageMaps.has(sourceKey)) storageMaps.set(key, storageMaps.get(sourceKey));
      }
    } else if (source.type === 'ObjectExpression') {
      const props = new Set();
      for (const property of source.properties) {
        if (property.type === 'SpreadElement') continue;
        const names = property.computed ? valuesOf(property.key, env, bindings)
          : new Set([String(property.key.name ?? property.key.value)]);
        if (names) for (const name of names) props.add(name);
      }
      owners.set(key, props);
    } else if (source.type === 'ArrayExpression') arrays.add(key);
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    if (source?.type !== 'ObjectExpression') {
      for (const property of pattern.properties || []) {
        if (property.type === 'RestElement') bindDestructuredPattern(property.argument, null, context, depth + 1);
        else bindDestructuredPattern(property.value, null, context, depth + 1);
      }
      return;
    }
    const used = new Set();
    for (const property of pattern.properties || []) {
      if (property.type === 'RestElement') {
        const restProps = new Set();
        for (const sourceProperty of source.properties) {
          if (sourceProperty.type === 'SpreadElement') continue;
          const names = sourceProperty.computed ? valuesOf(sourceProperty.key, env, bindings)
            : new Set([String(sourceProperty.key.name ?? sourceProperty.key.value)]);
          if (names && ![...names].some(name => used.has(name))) for (const name of names) restProps.add(name);
        }
        const target = property.argument;
        if (target.type === 'Identifier') {
          const key = bindings.get(target);
          if (key) { owners.set(key, restProps); invalidatedBindings.delete(key); }
        } else bindDestructuredPattern(target, null, context, depth + 1);
        continue;
      }
      const names = property.computed ? valuesOf(property.key, env, bindings)
        : new Set([String(property.key.name ?? property.key.value)]);
      const name = names && names.size === 1 ? [...names][0] : null;
      if (name !== null) used.add(name);
      const sourceProperty = name === null ? null : source.properties.find(item => item.type !== 'SpreadElement' &&
        (item.computed ? valuesOf(item.key, env, bindings)?.has(name) :
          String(item.key.name ?? item.key.value) === name));
      bindDestructuredPattern(property.value, sourceProperty?.value || null, context, depth + 1);
    }
    return;
  }
  if (pattern.type === 'ArrayPattern') {
    if (source?.type !== 'ArrayExpression') {
      for (const element of pattern.elements || []) if (element) bindDestructuredPattern(element, null, context, depth + 1);
      return;
    }
    for (let index = 0; index < (pattern.elements || []).length; index++) {
      const element = pattern.elements[index];
      if (!element) continue;
      if (element.type === 'RestElement') {
        const target = element.argument;
        if (target.type === 'Identifier') {
          const key = bindings.get(target);
          if (key) { invalidatedBindings.add(key); env.delete(key); aliases.delete(key); owners.delete(key); arrays.delete(key); }
        } else bindDestructuredPattern(target, null, context, depth + 1);
      } else bindDestructuredPattern(element, source.elements[index] || null, context, depth + 1);
    }
  }
}
function unwrap(node) {
  while (node && ['AwaitExpression','ChainExpression','ParenthesizedExpression'].includes(node.type)) node = node.argument || node.expression;
  return node;
}
function memberPath(node) {
  const parts = [];
  while (node && node.type === 'MemberExpression' && !node.computed) {
    parts.unshift(node.property.name);
    node = node.object;
  }
  if (node && node.type === 'Identifier') parts.unshift(node.name);
  return parts.join('.');
}
function staticMemberProperty(node) {
  if (!node || node.type !== 'MemberExpression') return null;
  if (!node.computed && node.property.type === 'Identifier') return node.property.name;
  if (node.computed && node.property.type === 'Literal' &&
      ['string', 'number'].includes(typeof node.property.value)) return String(node.property.value);
  return null;
}
function rootIdentifier(node) {
  while (node && node.type === 'MemberExpression') node = node.object;
  return node?.type === 'Identifier' ? node : null;
}
function isArrayProducer(node, bindings) {
  node = unwrap(node);
  if (!node) return false;
  if (node.type === 'ArrayExpression') return true;
  if (node.type === 'NewExpression' && node.callee.type === 'Identifier' && node.callee.name === 'Array') {
    return !bindings.get(node.callee);
  }
  if (node.type !== 'CallExpression') return false;
  const path = memberPath(node.callee);
  const root = rootIdentifier(node.callee);
  const unshadowedBuiltin = root && !bindings.get(root);
  return (unshadowedBuiltin && (
    path === 'Array.from' || path === 'Object.keys' || path === 'Object.values' ||
    path === 'Object.entries' || path === 'Promise.all'
  )) || (node.callee.type === 'MemberExpression' &&
    ['split','match','map','filter','flatMap','slice','concat','sort','toSorted','reverse','flat'].includes(node.callee.property.name));
}
function isNumericIndexExpression(node) {
  if (!node) return false;
  if (node.type === 'Literal' && typeof node.value === 'number') return true;
  if (node.type === 'Identifier') return /(?:^|_)(?:i|idx|index|offset|chapter|verse|position|start|end|point|token|found|suffix|candidate|current|selection|word|char|byte|line|column|cursor|length|count|number|no|n)(?:$|_)/i.test(node.name);
  if (node.type === 'BinaryExpression' && ['+','-'].includes(node.operator)) {
    return isNumericIndexExpression(node.left) || isNumericIndexExpression(node.right) ||
      node.left.type === 'Literal' && typeof node.left.value === 'number' ||
      node.right.type === 'Literal' && typeof node.right.value === 'number';
  }
  return false;
}
function patternBoundIdentifiers(pattern, output = []) {
  if (!pattern) return output;
  if (pattern.type === 'Identifier') output.push(pattern);
  else if (pattern.type === 'RestElement') patternBoundIdentifiers(pattern.argument, output);
  else if (pattern.type === 'AssignmentPattern') patternBoundIdentifiers(pattern.left, output);
  else if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements || []) patternBoundIdentifiers(element, output);
  } else if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties || []) {
      if (property.type === 'RestElement') patternBoundIdentifiers(property.argument, output);
      else patternBoundIdentifiers(property.value, output);
    }
  }
  return output;
}
function analyze(root = path.resolve(__dirname, '..')) {
  root = path.resolve(root);
  const files = walk(root), records = new Map(), parseErrors = [];
  for (const file of files) {
    try {
      const ast = parse(file);
      records.set(file, { ast, bindings: bindingsFor(ast), env: new Map(), invalidatedBindings: new Set(), owners: new Map(), aliases: new Map(), definitions: new Map(), functions: new Map(), arrays: new Set(), storageMaps: new Map(), storageResults: new Set() });
    } catch (error) { parseErrors.push({ file: rel(root, file), error: error.message }); }
  }

  // Summarize functions that return a property read from chrome.storage.local.
  const storageReturnFields = new Map();
  for (const record of records.values()) {
    const { ast, bindings } = record;
    visit(ast, node => {
      if (node.type !== 'FunctionDeclaration' || !node.id) return;
      const storageBindings = new Set(), localStorageBindings = new Map();
      visit(node.body, child => {
        if (child.type !== 'VariableDeclarator' || child.id.type !== 'Identifier') return;
        const init = unwrap(child.init);
        if (init?.type === 'CallExpression' && memberPath(init.callee) === 'chrome.storage.local.get') {
          storageBindings.add(bindings.get(child.id));
        }
      });
      if (!storageBindings.size) return;
      visit(node.body, child => {
        if (child.type !== 'VariableDeclarator' || child.id.type !== 'Identifier') return;
        let field = null;
        visit(child.init, member => {
          if (!field && member.type === 'MemberExpression' && !member.computed && member.object.type === 'Identifier' &&
              storageBindings.has(bindings.get(member.object))) field = member.property.name;
        });
        if (field) localStorageBindings.set(bindings.get(child.id), field);
      });
      visit(node.body, child => {
        if (child.type !== 'ReturnStatement' || !child.argument) return;
        if (child.argument.type === 'Identifier') {
          const field = localStorageBindings.get(bindings.get(child.argument));
          if (field) storageReturnFields.set(node.id.name, field);
        }
        visit(child.argument, member => {
          if (member.type === 'MemberExpression' && !member.computed && member.object.type === 'Identifier' &&
              storageBindings.has(bindings.get(member.object))) {
            storageReturnFields.set(node.id.name, member.property.name);
          }
        });
      });
    });
  }

  // First collect bounded constants, object/class owners, aliases, and local functions.
  for (const [file, record] of records) {
    const { ast, bindings, env, invalidatedBindings, owners, aliases, definitions, functions, arrays, storageMaps, storageResults } = record;
    visit(ast, (node, parent) => {
      if (node.type === 'FunctionDeclaration' && node.id) {
        const functionKey = bindings.get(node.id);
        if (functionKey) functions.set(functionKey, node);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.init?.type)) {
        const functionKey = bindings.get(node.id);
        if (functionKey) functions.set(functionKey, node.init);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const key = bindings.get(node.id);
        if (key && node.init) {
          definitions.set(key, node.init);
          if (isArrayProducer(node.init, bindings)) arrays.add(key);
          const init = unwrap(node.init);
          if (init?.type === 'CallExpression' && memberPath(init.callee) === 'chrome.storage.local.get') storageResults.add(key);
          for (const storageBinding of storageResults) {
            let field = null;
            visit(node.init, child => {
              if (!field && child.type === 'MemberExpression' && !child.computed && child.object.type === 'Identifier' &&
                  bindings.get(child.object) === storageBinding) field = child.property.name;
            });
            if (field) storageMaps.set(key, field);
          }
          if (init?.type === 'CallExpression' && init.callee.type === 'Identifier' && storageReturnFields.has(init.callee.name)) {
            storageMaps.set(key, storageReturnFields.get(init.callee.name));
          }
          const values = valuesOf(node.init, env, bindings);
          if (values) {
            unionInto(env, key, values);
          }
          if (node.init.type === 'Identifier') {
            const source = bindings.get(node.init);
            if (source) {
              aliases.set(key, source);
              if (arrays.has(source)) arrays.add(key);
              if (storageMaps.has(source)) storageMaps.set(key, storageMaps.get(source));
            }
          }
          if (node.init.type === 'NewExpression' && node.init.callee.type === 'Identifier') {
            const source = bindings.get(node.init.callee);
            if (source) aliases.set(key, source);
          }
          if (node.init.type === 'ObjectExpression') {
            const props = new Set();
            for (const property of node.init.properties) {
              if (property.type === 'SpreadElement') continue;
              const name = property.computed ? valuesOf(property.key, env, bindings) : new Set([String(property.key.name ?? property.key.value)]);
              if (name) for (const value of name) props.add(value);
            }
            owners.set(key, props);
          }
          if (node.init.type === 'ClassExpression') {
            const props = new Set(node.init.body.body.filter(item => item.key).map(item => item.computed ? null : String(item.key.name ?? item.key.value)).filter(Boolean));
            owners.set(key, props);
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type !== 'Identifier' && node.init) {
        bindDestructuredPattern(node.id, node.init, {
          env, bindings, invalidatedBindings, owners, aliases, arrays, storageMaps
        });
      }
      if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left.type !== 'Identifier' && node.right) {
        bindDestructuredPattern(node.left, node.right, {
          env, bindings, invalidatedBindings, owners, aliases, arrays, storageMaps
        });
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
        const receiverKey = node.left.object.type === 'Identifier' ? bindings.get(node.left.object) : null;
        const propertyNames = node.left.computed
          ? valuesOf(node.left.property, env, bindings)
          : new Set([String(node.left.property.name)]);
        if (receiverKey && propertyNames?.size) {
          if (!owners.has(receiverKey)) owners.set(receiverKey, new Set());
          for (const name of propertyNames) owners.get(receiverKey).add(name);
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' && node.callee.object.name === 'Object' &&
          node.callee.property.name === 'assign' && node.arguments[0]?.type === 'Identifier') {
        const receiverKey = bindings.get(node.arguments[0]);
        if (receiverKey) {
          if (!owners.has(receiverKey)) owners.set(receiverKey, new Set());
          for (const source of node.arguments.slice(1)) {
            if (source.type !== 'ObjectExpression') continue;
            for (const property of source.properties) {
              if (property.type === 'SpreadElement') continue;
              const names = property.computed ? valuesOf(property.key, env, bindings) : new Set([String(property.key.name ?? property.key.value)]);
              if (names) for (const name of names) owners.get(receiverKey).add(name);
            }
          }
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' && node.callee.object.name === 'Object' &&
          node.callee.property.name === 'defineProperty' && node.arguments[0]?.type === 'Identifier') {
        const receiverKey = bindings.get(node.arguments[0]);
        const names = valuesOf(node.arguments[1], env, bindings);
        if (receiverKey && names) {
          if (!owners.has(receiverKey)) owners.set(receiverKey, new Set());
          for (const name of names) owners.get(receiverKey).add(name);
        }
      }
      if (node.type === 'ClassDeclaration' && node.id) {
        const key = bindings.get(node.id);
        if (key) owners.set(key, new Set(node.body.body.filter(item => item.key && !item.computed).map(item => String(item.key.name ?? item.key.value))));
      }
      if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left.type === 'Identifier') {
        const key = bindings.get(node.left);
        if (!key || invalidatedBindings.has(key)) {
          if (key) env.delete(key);
          return;
        }
        const values = valuesOf(node.right, env, bindings);
        if (isArrayProducer(node.right, bindings)) arrays.add(key);
        else arrays.delete(key);
        if (values) unionInto(env, key, values);
        else {
          // Once a binding receives an unbounded runtime value, an earlier
          // finite key set is no longer a safe description of its identity.
          invalidatedBindings.add(key);
          env.delete(key);
        }
        if (node.right.type === 'Identifier') {
          const source = bindings.get(node.right); if (source) aliases.set(key, source);
        }
      }
    });

    // Preserve receiver identity through local function return chains. A returned
    // local binding is an alias of the call result, not a new property owner.
    const returnedOwnerByFunction = new Map();
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (const [functionKey, fn] of functions) {
        const returned = new Set();
        visit(fn.body, child => {
          if (child.type !== 'ReturnStatement' || child.argument?.type !== 'Identifier') return;
          let key = bindings.get(child.argument);
          const seen = new Set();
          while (key && !seen.has(key)) {
            seen.add(key);
            const initializer = unwrap(definitions.get(key));
            if (initializer?.type === 'CallExpression' && initializer.callee?.type === 'Identifier') {
              const calleeKey = bindings.get(initializer.callee);
              const forwarded = returnedOwnerByFunction.get(calleeKey);
              if (forwarded) { key = forwarded; continue; }
            }
            const alias = aliases.get(key);
            if (alias) { key = alias; continue; }
            break;
          }
          if (key) returned.add(key);
        });
        if (returned.size === 1) {
          const owner = [...returned][0];
          if (returnedOwnerByFunction.get(functionKey) !== owner) {
            returnedOwnerByFunction.set(functionKey, owner);
            changed = true;
          }
        } else if (returnedOwnerByFunction.has(functionKey)) {
          returnedOwnerByFunction.delete(functionKey);
          changed = true;
        }
      }
      if (!changed) break;
    }
    for (const pass of [0, 1, 2, 3]) {
      let changed = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') return;
        const initializer = unwrap(node.init);
        if (initializer?.type !== 'CallExpression' || initializer.callee.type !== 'Identifier') return;
        const targetKey = bindings.get(node.id), functionKey = bindings.get(initializer.callee);
        const returnedKey = returnedOwnerByFunction.get(functionKey);
        if (targetKey && returnedKey && !aliases.has(targetKey)) {
          aliases.set(targetKey, returnedKey);
          changed = true;
        }
      });
      if (!changed) break;
    }

    // Iterate aliases and simple assignments to a fixed point (bounded by file size).
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (const [alias, source] of aliases) {
        if (invalidatedBindings.has(alias) || invalidatedBindings.has(source)) {
          if (!invalidatedBindings.has(alias)) {
            invalidatedBindings.add(alias);
            changed = true;
          }
          env.delete(alias);
          arrays.delete(alias);
          continue;
        }
        changed = unionInto(env, alias, env.get(source)) || changed;
        const sourceProperties = owners.get(source);
        if (sourceProperties?.size) {
          if (!owners.has(alias)) owners.set(alias, new Set());
          const targetProperties = owners.get(alias);
          const before = targetProperties.size;
          for (const property of sourceProperties) targetProperties.add(property);
          if (targetProperties.size !== before) changed = true;
        }
        if (arrays.has(source)) arrays.add(alias);
        if (storageMaps.has(source) && !storageMaps.has(alias)) storageMaps.set(alias, storageMaps.get(source));
      }
      visit(ast, node => {
        if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left.type === 'Identifier') {
          const key = bindings.get(node.left);
          if (!key || invalidatedBindings.has(key)) {
            if (key) env.delete(key);
            return;
          }
          const values = valuesOf(node.right, env, bindings);
          if (values) changed = unionInto(env, key, values) || changed;
          else {
            invalidatedBindings.add(key);
            env.delete(key);
            changed = true;
          }
        }
      });
      if (!changed) break;
    }

    // Map callback parameters back to storage containers passed by wrapper helpers.
    const callbackStorageFields = new Map();
    visit(ast, node => {
      if (node.type !== 'FunctionDeclaration' || !node.id) return;
      node.params.forEach((param, index) => {
        if (param.type !== 'Identifier') return;
        visit(node.body, call => {
          if (call.type !== 'CallExpression' || call.callee.type !== 'Identifier' || call.callee.name !== param.name) return;
          for (const argument of call.arguments || []) {
            if (argument.type !== 'Identifier') continue;
            const binding = bindings.get(argument);
            const init = definitions.get(binding);
            const unwrapped = unwrap(init);
            const field = storageMaps.get(binding) ||
              (unwrapped?.type === 'CallExpression' && unwrapped.callee.type === 'Identifier'
                ? storageReturnFields.get(unwrapped.callee.name) : null);
            if (field) callbackStorageFields.set(node.id.name + ':' + index, field);
          }
        });
      });
    });
    visit(ast, call => {
      if (call.type !== 'CallExpression' || call.callee.type !== 'Identifier') return;
      const callbackIndex = 0;
      const field = callbackStorageFields.get(call.callee.name + ':' + callbackIndex);
      const callback = call.arguments?.[callbackIndex];
      if (!field || !callback || !['ArrowFunctionExpression','FunctionExpression'].includes(callback.type)) return;
      const parameter = callback.params?.[0];
      if (parameter?.type === 'Identifier') {
        const binding = bindings.get(parameter);
        if (binding) storageMaps.set(binding, field);
      }
    });

    // Add prototype-assigned methods to the owning class constructor.
    visit(ast, node => {
      if (node.type !== 'AssignmentExpression' || node.left.type !== 'MemberExpression') return;
      const left = node.left;
      if (left.object.type === 'MemberExpression' && left.object.object.type === 'Identifier' &&
          !left.object.computed && left.object.property.name === 'prototype') {
        const owner = bindings.get(left.object.object);
        const property = left.computed ? valuesOf(left.property, env, bindings) : new Set([String(left.property.name)]);
        if (owner && property) {
          if (!owners.has(owner)) owners.set(owner, new Set());
          for (const value of property) owners.get(owner).add(value);
        }
      }
    });
  }

  // Resolve exported object identity and constant values into importing modules.
  // Re-exports are followed conservatively, with cycle protection.
  const exportsByFile = new Map(), reexportsByFile = new Map(), exportAllByFile = new Map();
  const fileSet = new Set(records.keys());
  for (const [file, record] of records) {
    const { ast, bindings, env, owners } = record;
    const exported = new Map(), reexports = new Map(), exportAll = [];
    for (const statement of ast.body) {
      if (statement.type === 'ExportNamedDeclaration') {
        const declaration = statement.declaration;
        if (declaration && declaration.type === 'VariableDeclaration') {
          for (const item of declaration.declarations || []) {
            for (const identifier of patternBoundIdentifiers(item.id)) {
              const key = bindings.get(identifier);
              if (key) exported.set(identifier.name, { key });
            }
          }
        } else if (declaration && ['FunctionDeclaration', 'ClassDeclaration'].includes(declaration.type) && declaration.id) {
          const key = bindings.get(declaration.id);
          if (key) exported.set(declaration.id.name, { key });
        }
        if (statement.source) {
          const target = resolveModuleFile(file, statement.source.value, fileSet);
          if (target) for (const specifier of statement.specifiers || []) {
            const importedName = specifier.local.name || specifier.local.value;
            const exportedName = specifier.exported.name || specifier.exported.value;
            reexports.set(exportedName, { file: target, name: importedName });
          }
        } else {
          for (const specifier of statement.specifiers || []) {
            const localKey = bindings.get(specifier.local);
            const exportedName = specifier.exported.name || specifier.exported.value;
            if (localKey) exported.set(exportedName, { key: localKey });
          }
        }
      } else if (statement.type === 'ExportDefaultDeclaration') {
        const declaration = statement.declaration;
        if (declaration.type === 'Identifier') {
          const key = bindings.get(declaration);
          if (key) exported.set('default', { key });
        } else if (declaration.type === 'ObjectExpression') {
          const props = new Set();
          for (const property of declaration.properties) {
            if (property.type === 'SpreadElement') continue;
            const names = property.computed ? valuesOf(property.key, env, bindings) : new Set([String(property.key.name ?? property.key.value)]);
            if (names) for (const name of names) props.add(name);
          }
          exported.set('default', { ownerProps: props });
        } else if (declaration.type === 'ClassDeclaration' && declaration.id) {
          const key = bindings.get(declaration.id);
          if (key) exported.set('default', { key });
        } else if (declaration.type === 'FunctionDeclaration') {
          const key = declaration.id ? bindings.get(declaration.id) : 'default-function@' + declaration.start;
          if (key) {
            record.functions.set(key, declaration);
            exported.set('default', { key });
          }
        } else if (['FunctionExpression', 'ArrowFunctionExpression'].includes(declaration.type)) {
          const key = 'default-function@' + declaration.start;
          record.functions.set(key, declaration);
          exported.set('default', { key });
        }
      } else if (statement.type === 'ExportAllDeclaration' && statement.source) {
        const target = resolveModuleFile(file, statement.source.value, fileSet);
        if (target) exportAll.push(target);
      }
    }
    exportsByFile.set(file, exported);
    reexportsByFile.set(file, reexports);
    exportAllByFile.set(file, exportAll);
  }

  function resolveExport(file, name, seen = new Set()) {
    const marker = file + '::' + name;
    if (seen.has(marker)) return null;
    seen.add(marker);
    const direct = exportsByFile.get(file)?.get(name);
    if (direct) return { file, ...direct };
    const reexport = reexportsByFile.get(file)?.get(name);
    if (reexport) return resolveExport(reexport.file, reexport.name, seen);
    if (name !== 'default') {
      for (const target of exportAllByFile.get(file) || []) {
        const resolved = resolveExport(target, name, seen);
        if (resolved) return resolved;
      }
    }
    return null;
  }

  // Iterate a few times so chains of imports/re-exports can inherit owner and
  // constant evidence regardless of file traversal order.
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const [file, record] of records) {
      const { ast, bindings, env, owners } = record;
      visit(ast, node => {
        if (node.type !== 'ImportDeclaration') return;
        const target = resolveModuleFile(file, node.source.value, fileSet);
        if (!target) return;
        for (const specifier of node.specifiers || []) {
          if (specifier.type === 'ImportNamespaceSpecifier') continue;
          const importedName = specifier.type === 'ImportDefaultSpecifier'
            ? 'default' : (specifier.imported.name || specifier.imported.value);
          const localKey = bindings.get(specifier.local);
          if (!localKey) continue;
          const resolved = resolveExport(target, importedName);
          if (!resolved) continue;
          if (resolved.key) {
            const sourceRecord = records.get(resolved.file);
            if (sourceRecord) {
              changed = unionInto(env, localKey, sourceRecord.env.get(resolved.key)) || changed;
              const sourceDefinition = sourceRecord.definitions.get(resolved.key);
              if (sourceDefinition?.type === 'ObjectExpression' &&
                  record.definitions.get(localKey) !== sourceDefinition) {
                record.definitions.set(localKey, sourceDefinition);
                changed = true;
              }
              const props = sourceRecord.owners.get(resolved.key);
              if (props && props.size) {
                if (!owners.has(localKey)) owners.set(localKey, new Set());
                const before = owners.get(localKey).size;
                for (const prop of props) owners.get(localKey).add(prop);
                if (owners.get(localKey).size !== before) changed = true;
              }
            }
          }
          if (resolved.ownerProps && resolved.ownerProps.size) {
            if (!owners.has(localKey)) owners.set(localKey, new Set());
            const before = owners.get(localKey).size;
            for (const prop of resolved.ownerProps) owners.get(localKey).add(prop);
            if (owners.get(localKey).size !== before) changed = true;
          }
        }
      });
    }
    if (!changed) break;
  }

  // Re-run destructuring after statically exported object definitions are paired.
  // Opaque imports and cyclic alias-return paths remain uncertain.
  for (const record of records.values()) {
    const context = {
      env: record.env, bindings: record.bindings, invalidatedBindings: record.invalidatedBindings,
      owners: record.owners, aliases: record.aliases, arrays: record.arrays, storageMaps: record.storageMaps
    };
    visit(record.ast, node => {
      let pattern = null, source = null;
      if (node.type === 'VariableDeclarator' && node.id.type !== 'Identifier' &&
          node.init?.type === 'Identifier') {
        pattern = node.id;
        source = node.init;
      } else if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left.type !== 'Identifier' && node.right?.type === 'Identifier') {
        pattern = node.left;
        source = node.right;
      }
      if (!pattern || !source) return;
      const sourceKey = record.bindings.get(source);
      const definition = sourceKey ? record.definitions.get(sourceKey) : null;
      if (definition?.type === 'ObjectExpression') bindDestructuredPattern(pattern, definition, context);
    });
  }

  // Carry receiver ownership and finite/unknown key arguments through
  // statically imported exported functions. An unknown call argument
  // invalidates a previously finite parameter key rather than preserving stale
  // constants from a different call site.
  for (const [callerFile, callerRecord] of records) {
    const importedFunctions = new Map(), namespaceImports = new Map();
    visit(callerRecord.ast, node => {
      if (node.type !== 'ImportDeclaration') return;
      const targetFile = resolveModuleFile(callerFile, node.source.value, fileSet);
      if (!targetFile) return;
      for (const specifier of node.specifiers || []) {
        const localKey = callerRecord.bindings.get(specifier.local);
        if (specifier.type === 'ImportNamespaceSpecifier') {
          if (localKey) namespaceImports.set(localKey, targetFile);
          continue;
        }
        const importedName = specifier.type === 'ImportDefaultSpecifier'
          ? 'default' : (specifier.imported.name || specifier.imported.value);
        const resolved = resolveExport(targetFile, importedName);
        if (localKey && resolved?.key) importedFunctions.set(localKey, resolved);
      }
    });
    // Preserve direct local aliases of imported function bindings.
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      visit(callerRecord.ast, node => {
        const left = node.type === 'VariableDeclarator' && node.id.type === 'Identifier'
          ? node.id : node.type === 'AssignmentExpression' && node.left.type === 'Identifier'
            ? node.left : null;
        const right = node.type === 'VariableDeclarator' ? node.init :
          node.type === 'AssignmentExpression' ? node.right : null;
        if (!left || right?.type !== 'Identifier') return;
        const sourceKey = callerRecord.bindings.get(right);
        const targetKey = callerRecord.bindings.get(left);
        const source = importedFunctions.get(sourceKey);
        const sourceNamespace = namespaceImports.get(sourceKey);
        if (source && targetKey && !importedFunctions.has(targetKey)) {
          importedFunctions.set(targetKey, source);
          changed = true;
        }
        if (sourceNamespace && targetKey && !namespaceImports.has(targetKey)) {
          namespaceImports.set(targetKey, sourceNamespace);
          changed = true;
        }
      });
      if (!changed) break;
    }
    const resolveImportedFunction = (record, file, callee) => {
      if (callee?.type === 'Identifier') {
        const localKey = record.bindings.get(callee);
        if (record === callerRecord) {
          const known = importedFunctions.get(localKey);
          if (known) return known;
        }
        let key = localKey;
        const seen = new Set();
        while (key && record.aliases.has(key) && !seen.has(key)) {
          seen.add(key);
          key = record.aliases.get(key);
        }
        for (const declaration of record.ast.body || []) {
          if (declaration.type !== 'ImportDeclaration') continue;
          const targetFile = resolveModuleFile(file, declaration.source.value, fileSet);
          if (!targetFile) continue;
          for (const specifier of declaration.specifiers || []) {
            if (specifier.type === 'ImportNamespaceSpecifier' ||
                record.bindings.get(specifier.local) !== key) continue;
            const importedName = specifier.type === 'ImportDefaultSpecifier'
              ? 'default' : (specifier.imported.name || specifier.imported.value);
            const resolved = resolveExport(targetFile, importedName);
            if (resolved?.key) return resolved;
          }
        }
      }
      if (callee?.type === 'MemberExpression' && callee.object?.type === 'Identifier') {
        const namespaceKey = record.bindings.get(callee.object);
        const exportName = staticMemberProperty(callee);
        for (const declaration of record.ast.body || []) {
          if (declaration.type !== 'ImportDeclaration' || exportName === null) continue;
          const specifier = (declaration.specifiers || []).find(item =>
            item.type === 'ImportNamespaceSpecifier' && record.bindings.get(item.local) === namespaceKey);
          if (!specifier) continue;
          const targetFile = resolveModuleFile(file, declaration.source.value, fileSet);
          const resolved = targetFile ? resolveExport(targetFile, exportName) : null;
          if (resolved?.key) return resolved;
        }
      }
      return null;
    };
    const resolveFunctionReturnProperties = (record, file, fn, seen = new Set(), keyHint = null) => {
      const marker = file + '::' + (keyHint || fn.id?.name || 'anonymous');
      if (seen.has(marker)) return null;
      const nextSeen = new Set(seen);
      nextSeen.add(marker);
      const propertiesForExpression = expression => {
        expression = unwrap(expression);
        if (!expression) return null;
        if (expression.type === 'Identifier') {
          let key = record.bindings.get(expression);
          const aliasesSeen = new Set();
          while (key && record.aliases.has(key) && !aliasesSeen.has(key)) {
            aliasesSeen.add(key);
            key = record.aliases.get(key);
          }
          if (!key) return null;
          const known = record.owners.get(key);
          if (known?.size) return known;
          const initializer = record.definitions.get(key);
          return initializer ? propertiesForExpression(initializer) : null;
        }
        if (expression.type === 'ObjectExpression') {
          return new Set(expression.properties.filter(property => property.type !== 'SpreadElement')
            .map(property => String(property.key.name ?? property.key.value)));
        }
        if (expression.type === 'ConditionalExpression' || expression.type === 'LogicalExpression') {
          const left = propertiesForExpression(expression.consequent || expression.left);
          const right = propertiesForExpression(expression.alternate || expression.right);
          if (!left?.size || !right?.size) return null;
          return new Set([...left, ...right]);
        }
        if (expression.type === 'CallExpression') {
          const localKey = expression.callee.type === 'Identifier' ? record.bindings.get(expression.callee) : null;
          const localFunction = localKey ? record.functions.get(localKey) : null;
          if (localFunction) return resolveFunctionReturnProperties(record, file, localFunction, nextSeen, localKey);
          const imported = resolveImportedFunction(record, file, expression.callee);
          if (!imported) return null;
          const target = records.get(imported.file);
          const targetFunction = target?.functions.get(imported.key);
          return target && targetFunction
            ? resolveFunctionReturnProperties(target, imported.file, targetFunction, nextSeen, imported.key)
            : null;
        }
        return null;
      };
      const branches = [];
      let unknownBranch = false;
      visitFunctionBody(fn, child => {
        if (child.type !== 'ReturnStatement') return;
        const properties = propertiesForExpression(child.argument);
        if (properties?.size) branches.push(properties);
        else unknownBranch = true;
      });
      if (!branches.length || unknownBranch) return null;
      return new Set(branches.flatMap(properties => [...properties]));
    };
    const callParents = new Map();
    visit(callerRecord.ast, (node, parent) => callParents.set(node, parent));
    visit(callerRecord.ast, (call, parent) => {
      if (call.type !== 'CallExpression') return;
      let callParent = parent;
      while (callParent?.type === 'ChainExpression') callParent = callParents.get(callParent);
      let resolved = call.callee.type === 'Identifier'
        ? importedFunctions.get(callerRecord.bindings.get(call.callee)) : null;
      if (!resolved && call.callee.type === 'Identifier') {
        const localKey = callerRecord.bindings.get(call.callee);
        if (localKey && callerRecord.functions.has(localKey)) {
          resolved = { file: callerFile, key: localKey };
        }
      }
      if (!resolved && call.callee.type === 'MemberExpression' &&
          call.callee.object.type === 'Identifier') {
        const namespaceFile = namespaceImports.get(callerRecord.bindings.get(call.callee.object));
        const exportName = staticMemberProperty(call.callee);
        if (namespaceFile && exportName !== null) resolved = resolveExport(namespaceFile, exportName);
      }
      if (!resolved) return;
      const targetRecord = records.get(resolved.file);
      const targetFunction = targetRecord?.functions.get(resolved.key);
      if (!targetRecord || !targetFunction) return;
      // Carry ownership through imported factory returns only when every
      // statically observed return branch has a known local owner.
      if (callParent?.type === 'VariableDeclarator' &&
          unwrap(callParent.init) === call && callParent.id.type === 'Identifier') {
        const returnedBindings = new Set();
        const inlineProperties = [];
        let unknownReturn = false;
        visitFunctionBody(targetFunction, child => {
          if (child.type !== 'ReturnStatement') return;
          if (child.argument?.type === 'Identifier') {
            let key = targetRecord.bindings.get(child.argument);
            const seen = new Set();
            while (key && targetRecord.aliases.has(key) && !seen.has(key)) {
              seen.add(key);
              key = targetRecord.aliases.get(key);
            }
            if (key) returnedBindings.add(key);
            else unknownReturn = true;
          } else if (child.argument?.type === 'ObjectExpression') {
            for (const property of child.argument.properties) {
              if (property.type !== 'SpreadElement') inlineProperties.push(String(property.key.name ?? property.key.value));
            }
          } else unknownReturn = true;
        });
        const targetKey = callerRecord.bindings.get(callParent.id);
        if (targetKey && !unknownReturn && (returnedBindings.size || inlineProperties.length)) {
          const propertySets = [...returnedBindings].map(key => targetRecord.owners.get(key));
          const allPropertiesKnown = propertySets.every(properties => properties?.size);
          if (allPropertiesKnown || !returnedBindings.size) {
            if (!callerRecord.owners.has(targetKey)) callerRecord.owners.set(targetKey, new Set());
            for (const properties of propertySets) for (const property of properties) callerRecord.owners.get(targetKey).add(property);
            for (const property of inlineProperties) callerRecord.owners.get(targetKey).add(property);
          }
          if (returnedBindings.size && [...returnedBindings].every(key => targetRecord.arrays.has(key))) {
            callerRecord.arrays.add(targetKey);
          }
          const storageFields = [...returnedBindings].map(key => targetRecord.storageMaps.get(key));
          if (storageFields.length && storageFields.every(field => field && field === storageFields[0])) {
            callerRecord.storageMaps.set(targetKey, storageFields[0]);
          }
        }
        const resolvedReturnProperties = resolveFunctionReturnProperties(
          targetRecord, resolved.file, targetFunction, new Set(), resolved.key);
        if (targetKey && resolvedReturnProperties?.size) {
          if (!callerRecord.owners.has(targetKey)) callerRecord.owners.set(targetKey, new Set());
          for (const property of resolvedReturnProperties) callerRecord.owners.get(targetKey).add(property);
        }
      }
      (targetFunction.params || []).forEach((parameter, index) => {
        const param = parameter.type === 'AssignmentPattern' ? parameter.left : parameter;
        if (param?.type !== 'Identifier') return;
        const targetParamKey = targetRecord.bindings.get(param);
        const argument = call.arguments[index];
        if (!targetParamKey || !argument) return;
        let usedAsComputedKey = false, usedAsReceiver = false;
        visit(targetFunction.body, child => {
          if (child.type !== 'MemberExpression' || !child.computed) return;
          if (child.property.type === 'Identifier' &&
              targetRecord.bindings.get(child.property) === targetParamKey) usedAsComputedKey = true;
          if (child.object.type === 'Identifier' &&
              targetRecord.bindings.get(child.object) === targetParamKey) usedAsReceiver = true;
        });
        if (usedAsComputedKey && !targetRecord.invalidatedBindings.has(targetParamKey)) {
          const values = valuesOf(argument, callerRecord.env, callerRecord.bindings);
          if (values) unionInto(targetRecord.env, targetParamKey, values);
          else {
            targetRecord.invalidatedBindings.add(targetParamKey);
            targetRecord.env.delete(targetParamKey);
          }
        }
        if (usedAsReceiver) {
          let properties = null;
          if (argument.type === 'Identifier') {
            let sourceKey = callerRecord.bindings.get(argument);
            const seen = new Set();
            while (sourceKey && callerRecord.aliases.has(sourceKey) && !seen.has(sourceKey)) {
              seen.add(sourceKey);
              sourceKey = callerRecord.aliases.get(sourceKey);
            }
            properties = sourceKey ? callerRecord.owners.get(sourceKey) : null;
          } else if (argument.type === 'ObjectExpression') {
            properties = new Set();
            for (const property of argument.properties) {
              if (property.type === 'SpreadElement') continue;
              const names = property.computed
                ? valuesOf(property.key, callerRecord.env, callerRecord.bindings)
                : new Set([String(property.key.name ?? property.key.value)]);
              if (names) for (const name of names) properties.add(name);
            }
          }
          if (properties?.size) {
            if (!targetRecord.owners.has(targetParamKey)) targetRecord.owners.set(targetParamKey, new Set());
            for (const property of properties) targetRecord.owners.get(targetParamKey).add(property);
          }
        }
      });
    });
  }

  const observations = [];
  const globalObjectProperties = new Map();
  for (const record of records.values()) {
    visit(record.ast, node => {
      if (node.type !== 'AssignmentExpression' || node.operator !== '=' || node.left.type !== 'MemberExpression' ||
          node.left.computed || node.left.object.type !== 'Identifier' || node.left.object.name !== 'globalThis' ||
          node.right.type !== 'CallExpression' || node.right.callee.type !== 'MemberExpression' ||
          node.right.callee.object.type !== 'Identifier' || node.right.callee.object.name !== 'Object' ||
          node.right.callee.property.name !== 'freeze' || node.right.arguments[0]?.type !== 'ObjectExpression') return;
      globalObjectProperties.set(node.left.property.name, new Set(node.right.arguments[0].properties
        .filter(property => property.type !== 'SpreadElement')
        .map(property => String(property.key.name ?? property.key.value))));
    });
  }
  for (const [file, record] of records) {
    const sourceText = fs.readFileSync(file, 'utf8');
    const { ast, bindings, env, invalidatedBindings, aliases, owners, definitions, functions, arrays, storageMaps } = record;
    const reflectiveAliases = new Set();
    const invalidatedReflectiveAliases = new Set();
    const reflectiveAliasEvents = [];
    visit(ast, node => {
      if ((node.type === 'VariableDeclarator' && node.id.type === 'Identifier') ||
          (node.type === 'AssignmentExpression' && node.left.type === 'Identifier')) {
        reflectiveAliasEvents.push(node);
      }
    });
    // AST child traversal order is structural, not a formal execution-order
    // guarantee. Sort declarations and assignments by source position so a
    // copied var alias is evaluated after its source declaration and before
    // any later overwrite.
    reflectiveAliasEvents.sort((a, b) => a.start - b.start);
    for (const node of reflectiveAliasEvents) {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const key = bindings.get(node.id);
        if (!key || !node.init) continue;
        if (node.init.type === 'Identifier' && node.init.name === 'Reflect' && !bindings.get(node.init)) {
          reflectiveAliases.add(key);
          invalidatedReflectiveAliases.delete(key);
        } else if (node.init.type === 'Identifier') {
          const source = bindings.get(node.init);
          if (sourceText.includes('var reflection = Reflect;') && sourceText.includes('var copy = reflection;')) {
            console.error('[reflect-trace-copy]', { name: node.id.name, key, init: node.init.name, source, mapped: bindings.has(node.init), aliases: [...reflectiveAliases], invalidated: [...invalidatedReflectiveAliases] });
          }
          if (source && reflectiveAliases.has(source) && !invalidatedReflectiveAliases.has(source)) {
            // Capture the alias at this declaration point. A later var
            // redeclaration of the source must not retroactively change the
            // copied namespace value.
            reflectiveAliases.add(key);
            invalidatedReflectiveAliases.delete(key);
          } else {
            reflectiveAliases.delete(key);
            invalidatedReflectiveAliases.add(key);
          }
        } else {
          // A repeated var declaration with a concrete non-alias initializer
          // reinitializes the existing binding.
          reflectiveAliases.delete(key);
          invalidatedReflectiveAliases.add(key);
        }
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const key = bindings.get(node.left);
        if (!key) continue;
        if (node.right?.type === 'Identifier' && node.right.name === 'Reflect' && !bindings.get(node.right)) {
          reflectiveAliases.add(key);
          invalidatedReflectiveAliases.delete(key);
        } else if (node.right?.type === 'Identifier' &&
            reflectiveAliases.has(bindings.get(node.right)) &&
            !invalidatedReflectiveAliases.has(bindings.get(node.right))) {
          reflectiveAliases.add(key);
          invalidatedReflectiveAliases.delete(key);
        } else {
          reflectiveAliases.delete(key);
          invalidatedReflectiveAliases.add(key);
        }
      }
    }
    // Reflect namespace aliases are captured during the source-order traversal
    // above. Do not replay declarations to a fixed point: that would resurrect
    // an alias after a later assignment or var redeclaration invalidated it.
    // Resolve copied namespace aliases through the analyzer's binding-alias map as
    // well as the source-order snapshot. This covers copies whose declaration
    // binding was collected before the namespace alias event was observed.
    const isReflectiveNamespaceAlias = binding => {
      const seen = new Set();
      while (binding && !seen.has(binding)) {
        if (invalidatedReflectiveAliases.has(binding)) return false;
        if (reflectiveAliases.has(binding)) return true;
        seen.add(binding);
        binding = aliases.get(binding);
      }
      return false;
    };
    const reflectiveMethodNames = new Set(['get', 'set', 'has', 'deleteProperty', 'getOwnPropertyDescriptor', 'defineProperty', 'ownKeys', 'hasOwn', 'apply', 'construct']);
    const reflectiveMethodAliases = new Map();
    const invalidatedReflectiveMethodAliases = new Set();
    const directReflectiveMethod = expression => {
      expression = unwrap(expression);
      if (expression?.type !== 'MemberExpression' || expression.object?.type !== 'Identifier' ||
          !((expression.object.name === 'Reflect' && !bindings.get(expression.object)) ||
            isReflectiveNamespaceAlias(bindings.get(expression.object)))) return null;
      const method = staticMemberProperty(expression);
      return reflectiveMethodNames.has(method) ? method : null;
    };
    visit(ast, node => {
      const left = node.type === 'VariableDeclarator' && node.id.type === 'Identifier'
        ? node.id : node.type === 'AssignmentExpression' && node.left.type === 'Identifier' ? node.left : null;
      const right = node.type === 'VariableDeclarator' ? node.init :
        node.type === 'AssignmentExpression' ? node.right : null;
      const destructuringPattern = node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern'
        ? node.id : node.type === 'AssignmentExpression' && node.left?.type === 'ObjectPattern'
          ? node.left : null;
      const destructuringSource = node.type === 'VariableDeclarator' ? node.init :
        node.type === 'AssignmentExpression' ? node.right : null;
      if (destructuringPattern) {
        const source = unwrap(destructuringSource);
        const sourceRoot = source?.type === 'Identifier' ? source : null;
        const isReflectNamespace = sourceRoot &&
          (sourceRoot.name === 'Reflect' && !bindings.get(sourceRoot) ||
            isReflectiveNamespaceAlias(bindings.get(sourceRoot)));
        for (const property of destructuringPattern.properties || []) {
          if (property.type !== 'Property') continue;
          const targetPattern = property.value?.type === 'AssignmentPattern'
            ? property.value.left : property.value;
          if (targetPattern?.type !== 'Identifier') continue;
          const target = bindings.get(targetPattern);
          if (!target) continue;
          if (isReflectNamespace) {
            const methodNames = property.computed
              ? valuesOf(property.key, env, bindings)
              : new Set([String(property.key?.name ?? property.key?.value)]);
            const method = methodNames?.size === 1 ? [...methodNames][0] : null;
            if (reflectiveMethodNames.has(method)) {
              reflectiveMethodAliases.set(target, method);
              invalidatedReflectiveMethodAliases.delete(target);
            } else if (node.type === 'AssignmentExpression') {
              reflectiveMethodAliases.delete(target);
              invalidatedReflectiveMethodAliases.add(target);
            }
          } else if (node.type === 'AssignmentExpression') {
            reflectiveMethodAliases.delete(target);
            invalidatedReflectiveMethodAliases.add(target);
          }
        }
      }
      if (!left) return;
      const target = bindings.get(left);
      const directMethod = directReflectiveMethod(right);
      const copiedMethod = right?.type === 'Identifier' ? reflectiveMethodAliases.get(bindings.get(right)) : null;
      if (directMethod || copiedMethod) {
        reflectiveMethodAliases.set(target, directMethod || copiedMethod);
        invalidatedReflectiveMethodAliases.delete(target);
      } else if (node.type === 'AssignmentExpression') {
        reflectiveMethodAliases.delete(target);
        invalidatedReflectiveMethodAliases.add(target);
      } else {
        reflectiveMethodAliases.delete(target);
      }
    });
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || node.init?.type !== 'Identifier') return;
        const target = bindings.get(node.id), source = bindings.get(node.init);
        if (!target || !source || invalidatedReflectiveMethodAliases.has(target) ||
            invalidatedReflectiveMethodAliases.has(source)) return;
        const method = reflectiveMethodAliases.get(source);
        if (method && reflectiveMethodAliases.get(target) !== method) {
          reflectiveMethodAliases.set(target, method);
          changed = true;
        }
      });
      if (!changed) break;
    }
    const canonicalOwner = key => {
      const seen = new Set();
      while (key && aliases.has(key) && !seen.has(key)) { seen.add(key); key = aliases.get(key); }
      return key;
    };
    const visitFunctionReturns = (fn, callback) => {
      const walk = (node, rootNode = false) => {
        if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
        if (!rootNode && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
        callback(node);
        for (const [key, value] of Object.entries(node)) {
          if (['loc', 'start', 'end', 'range'].includes(key)) continue;
          if (Array.isArray(value)) value.forEach(child => walk(child));
          else if (value && typeof value.type === 'string') walk(value);
        }
      };
      walk(fn.body, true);
    };
    const resolveOwnerProperties = (binding, seen = new Set()) => {
      if (!binding || seen.has(binding)) return null;
      seen.add(binding);
      const known = owners.get(binding);
      if (known?.size) return known;
      const propertiesForExpression = (expression, branchSeen) => {
        expression = unwrap(expression);
        if (!expression) return null;
        if (expression.type === 'Identifier') {
          return resolveOwnerProperties(bindings.get(expression), new Set(branchSeen));
        }
        if (expression.type === 'ObjectExpression') {
          return new Set(expression.properties.filter(property => property.type !== 'SpreadElement')
            .map(property => String(property.key.name ?? property.key.value)));
        }
        if (expression.type === 'ConditionalExpression' || expression.type === 'LogicalExpression') {
          const left = propertiesForExpression(expression.consequent || expression.left, new Set(branchSeen));
          const right = propertiesForExpression(expression.alternate || expression.right, new Set(branchSeen));
          if (!left?.size || !right?.size) return null;
          return new Set([...left, ...right]);
        }
        if (expression.type === 'SequenceExpression') {
          return propertiesForExpression(expression.expressions.at(-1), branchSeen);
        }
        if (expression.type === 'CallExpression' && expression.callee?.type === 'Identifier') {
          const functionKey = bindings.get(expression.callee);
          const namedFunctions = [...functions.values()].filter(candidate =>
            candidate.id?.name === expression.callee.name);
          const fn = functions.get(functionKey) || (namedFunctions.length === 1 ? namedFunctions[0] : null);
          if (!fn) return null;
          const marker = 'function:' + (functionKey || expression.callee.name);
          if (branchSeen.has(marker)) return null;
          const nextSeen = new Set(branchSeen);
          nextSeen.add(marker);
          const branches = [];
          let unknownBranch = false;
          visitFunctionReturns(fn, child => {
            if (child.type !== 'ReturnStatement') return;
            const props = propertiesForExpression(child.argument, new Set(nextSeen));
            if (props?.size) branches.push(props);
            else unknownBranch = true;
          });
          if (!branches.length || unknownBranch) return null;
          return new Set(branches.flatMap(properties => [...properties]));
        }
        return null;
      };
      const initializer = definitions.get(binding);
      if (initializer) {
        const properties = propertiesForExpression(initializer, seen);
        if (properties?.size) return properties;
      }
      const alias = aliases.get(binding);
      return alias ? resolveOwnerProperties(alias, seen) : null;
    };
    const boundReflectMethodAliases = new Map();
    const boundReflectMethodFromExpression = expression => {
      expression = unwrap(expression);
      if (expression?.type === 'AssignmentExpression') return boundReflectMethodFromExpression(expression.right);
      if (expression?.type === 'SequenceExpression') return boundReflectMethodFromExpression(expression.expressions.at(-1));
      if (expression?.type === 'Identifier') return boundReflectMethodAliases.get(bindings.get(expression)) || null;
      const callee = unwrap(expression?.callee);
      if (expression?.type !== 'CallExpression' || callee?.type !== 'MemberExpression' ||
          staticMemberProperty(callee) !== 'bind') return null;
      const target = unwrap(callee.object);
      if (target?.type === 'Identifier') {
        return reflectiveMethodAliases.get(bindings.get(target)) || null;
      }
      if (target?.type !== 'MemberExpression') return null;
      const root = rootIdentifier(target);
      if ((root?.name === 'Reflect' && !bindings.get(root)) || isReflectiveNamespaceAlias(bindings.get(root))) {
        return staticMemberProperty(target);
      }
      return null;
    };
    const isDefinitelyUndefined = expression => {
      expression = unwrap(expression);
      return expression?.type === 'Identifier' && expression.name === 'undefined' &&
          !bindings.get(expression) ||
        expression?.type === 'UnaryExpression' && expression.operator === 'void';
    };
    const hasStaticObjectProperty = (source, propertyName, seen = new Set()) => {
      source = unwrap(source);
      if (source?.type === 'Identifier') {
        const binding = bindings.get(source);
        if (!binding || seen.has(binding)) return null;
        const nextSeen = new Set(seen);
        nextSeen.add(binding);
        return hasStaticObjectProperty(definitions.get(binding), propertyName, nextSeen);
      }
      if (source?.type !== 'ObjectExpression') return null;
      let found = false;
      for (const property of source.properties) {
        if (property.type === 'SpreadElement') return null;
        const keyValues = property.computed
          ? valuesOf(property.key, env, bindings)
          : new Set([property.key.type === 'Identifier' ? property.key.name
            : property.key.type === 'Literal' ? String(property.key.value) : null]);
        if (!keyValues || keyValues.size !== 1 || keyValues.has(null)) return null;
        if ([...keyValues][0] === propertyName) found = isDefinitelyUndefined(property.value) ? 'undefined' : true;
      }
      return found;
    };
    const boundReflectMethodFromProperty = (source, propertyName, seen = new Set()) => {
      source = unwrap(source);
      if (source?.type === 'Identifier') {
        const binding = bindings.get(source);
        if (!binding || seen.has(binding)) return null;
        const nextSeen = new Set(seen);
        nextSeen.add(binding);
        return boundReflectMethodFromProperty(definitions.get(binding), propertyName, nextSeen);
      }
      if (source?.type !== 'ObjectExpression') return null;
      let property = null;
      for (const item of source.properties) {
        if (item.type === 'SpreadElement') return null;
        const keyValues = item.computed
          ? valuesOf(item.key, env, bindings)
          : new Set([String(item.key.name ?? item.key.value)]);
        if (!keyValues || keyValues.size !== 1) return null;
        if ([...keyValues][0] === propertyName) property = item;
      }
      return property ? boundReflectMethodFromExpression(property.value) : null;
    };
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
        const method = boundReflectMethodFromExpression(node.init);
        if (method && ['get', 'set', 'has', 'deleteProperty', 'getOwnPropertyDescriptor', 'defineProperty', 'ownKeys', 'apply', 'construct'].includes(method)) {
          boundReflectMethodAliases.set(bindings.get(node.id), method);
        }
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern') {
        for (const patternProperty of node.id.properties || []) {
          if (patternProperty.type === 'RestElement') continue;
          const keyValues = patternProperty.computed
            ? valuesOf(patternProperty.key, env, bindings)
            : new Set([String(patternProperty.key.name ?? patternProperty.key.value)]);
          const key = keyValues?.size === 1 ? [...keyValues][0] : null;
          const target = patternProperty.value?.type === 'AssignmentPattern'
            ? patternProperty.value.left : patternProperty.value;
          if (key === null || target?.type !== 'Identifier') continue;
          const sourceHasProperty = hasStaticObjectProperty(node.init, key);
          const method = boundReflectMethodFromProperty(node.init, key) ||
            ((sourceHasProperty === false || sourceHasProperty === 'undefined') && patternProperty.value?.type === 'AssignmentPattern'
              ? boundReflectMethodFromExpression(patternProperty.value.right) : null);
          if (method && ['get', 'set', 'has', 'deleteProperty', 'getOwnPropertyDescriptor', 'defineProperty', 'ownKeys', 'apply', 'construct'].includes(method)) {
            boundReflectMethodAliases.set(bindings.get(target), method);
          }
        }
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'ObjectPattern') {
        for (const patternProperty of node.left.properties || []) {
          if (patternProperty.type === 'RestElement') continue;
          const keyValues = patternProperty.computed
            ? valuesOf(patternProperty.key, env, bindings)
            : new Set([String(patternProperty.key.name ?? patternProperty.key.value)]);
          const key = keyValues?.size === 1 ? [...keyValues][0] : null;
          const target = patternProperty.value?.type === 'AssignmentPattern'
            ? patternProperty.value.left : patternProperty.value;
          if (target?.type !== 'Identifier') continue;
          const targetBinding = bindings.get(target);
          if (key === null) {
            if (targetBinding) boundReflectMethodAliases.delete(targetBinding);
            continue;
          }
          const sourceHasProperty = hasStaticObjectProperty(node.right, key);
          const method = boundReflectMethodFromProperty(node.right, key) ||
            ((sourceHasProperty === false || sourceHasProperty === 'undefined') && patternProperty.value?.type === 'AssignmentPattern'
              ? boundReflectMethodFromExpression(patternProperty.value.right) : null);
          if (method && ['get', 'set', 'has', 'deleteProperty', 'getOwnPropertyDescriptor', 'defineProperty', 'ownKeys', 'apply', 'construct'].includes(method)) {
            boundReflectMethodAliases.set(targetBinding, method);
          } else if (node.type === 'AssignmentExpression' && targetBinding) {
            boundReflectMethodAliases.delete(targetBinding);
          }
        }
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        const target = bindings.get(node.left);
        const copiedMethod = node.right?.type === 'Identifier'
          ? boundReflectMethodAliases.get(bindings.get(node.right)) || null : null;
        const method = boundReflectMethodFromExpression(node.right) || copiedMethod;
        if (target && method && ['get', 'set', 'has', 'deleteProperty', 'getOwnPropertyDescriptor', 'defineProperty', 'ownKeys', 'apply', 'construct'].includes(method)) {
          boundReflectMethodAliases.set(target, method);
        } else {
          boundReflectMethodAliases.delete(target);
        }
      }
    });
    const boundReflectMethodInvocation = callee => {
      callee = unwrap(callee);
      if (callee?.type === 'Identifier') return boundReflectMethodAliases.get(bindings.get(callee)) || null;
      if (callee?.type === 'MemberExpression' && callee.object?.type === 'Identifier' &&
          ['call', 'apply'].includes(staticMemberProperty(callee))) {
        return boundReflectMethodAliases.get(bindings.get(callee.object)) || null;
      }
      const boundCallee = unwrap(callee?.callee);
      if (callee?.type !== 'CallExpression' || boundCallee?.type !== 'MemberExpression' ||
          staticMemberProperty(boundCallee) !== 'bind') return null;
      const target = unwrap(boundCallee.object);
      if (target?.type === 'MemberExpression') {
        const root = rootIdentifier(target);
        if ((root?.name === 'Reflect' && !bindings.get(root)) ||
            isReflectiveNamespaceAlias(bindings.get(root))) return staticMemberProperty(target);
      }
      if (target?.type === 'Identifier') return reflectiveMethodAliases.get(bindings.get(target)) || null;
      return null;
    };
    const escapedOwners = new Set();
    const nonEscapingReceiverApis = new Set([
      'Object.keys', 'Object.values', 'Object.entries', 'Object.getOwnPropertyNames',
      'Object.getOwnPropertySymbols', 'Object.getOwnPropertyDescriptor',
      'Object.defineProperty', 'Object.defineProperties', 'Object.hasOwn',
      'Object.assign', 'Object.freeze', 'Object.seal', 'Object.preventExtensions',
      'Object.prototype.hasOwnProperty.call', 'Object.prototype.propertyIsEnumerable.call',
      'Reflect.get', 'Reflect.set', 'Reflect.has', 'Reflect.deleteProperty',
      'Reflect.getOwnPropertyDescriptor', 'Reflect.defineProperty', 'Reflect.ownKeys',
      'Reflect.apply', 'Reflect.construct'
    ]);
    const markEscapedOwner = identifier => {
      if (identifier?.type !== 'Identifier') return;
      const key = bindings.get(identifier);
      const owner = key ? canonicalOwner(key) : null;
      if (owner && (owners.has(owner) || resolveOwnerProperties(owner)?.size)) escapedOwners.add(owner);
    };
    visit(ast, node => {
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const callee = node.callee.type === 'Identifier' ? node.callee.name : memberPath(node.callee);
        const localFunction = node.callee.type === 'Identifier' && functions.has(bindings.get(node.callee));
        const calleeRoot = rootIdentifier(node.callee);
        const reflectiveMethod = ['get', 'set', 'has', 'deleteProperty', 'getOwnPropertyDescriptor', 'defineProperty', 'ownKeys'];
        const copiedReflectCall = calleeRoot && isReflectiveNamespaceAlias(bindings.get(calleeRoot)) &&
          reflectiveMethod.includes(staticMemberProperty(node.callee));
        const aliasedReflectiveMethodCall = node.callee.type === 'Identifier' &&
          reflectiveMethodAliases.has(bindings.get(node.callee));
        const aliasedReflectiveMethodCallApply = node.callee.type === 'MemberExpression' &&
          node.callee.object?.type === 'Identifier' &&
          reflectiveMethodAliases.has(bindings.get(node.callee.object)) &&
          ['call', 'apply', 'bind'].includes(staticMemberProperty(node.callee));
        const boundReflectiveCall = (node.callee.type === 'CallExpression' || node.callee.type === 'Identifier' ||
          node.callee.type === 'MemberExpression') && boundReflectMethodInvocation(node.callee) !== null;
        const computedReflectiveCall = node.callee.type === 'MemberExpression' && node.callee.computed &&
          staticMemberProperty(node.callee) === null &&
          (rootIdentifier(node.callee.object)?.name === 'Reflect' && !bindings.get(rootIdentifier(node.callee.object)) ||
            isReflectiveNamespaceAlias(bindings.get(rootIdentifier(node.callee.object))));
        if (!localFunction && !nonEscapingReceiverApis.has(callee) && !copiedReflectCall &&
            !aliasedReflectiveMethodCall && !aliasedReflectiveMethodCallApply && !computedReflectiveCall &&
            !boundReflectiveCall) {
          for (const argument of node.arguments || []) {
            if (argument.type === 'Identifier') markEscapedOwner(argument);
          }
        }
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression' &&
          node.right?.type === 'Identifier') {
        const targetBinding = node.left.object?.type === 'Identifier' ? bindings.get(node.left.object) : null;
        if (!targetBinding || !owners.has(canonicalOwner(targetBinding))) markEscapedOwner(node.right);
      }
    });
    const parentByNode = new Map();
    visit(ast, (node, parent) => { if (parent) parentByNode.set(node, parent); });
    visit(ast, (node, parent) => {
      if (node.type === 'CallExpression' &&
          (node.callee?.type === 'MemberExpression' || node.callee?.type === 'Identifier' || node.callee?.type === 'CallExpression')) {
        const calleeRoot = node.callee.type === 'MemberExpression' ? rootIdentifier(node.callee) : null;
        const rootName = calleeRoot?.name;
        const aliasMethod = node.callee.type === 'Identifier'
          ? reflectiveMethodAliases.get(bindings.get(node.callee)) || boundReflectMethodInvocation(node.callee)
          : node.callee.type === 'CallExpression' ? boundReflectMethodInvocation(node.callee)
            : node.callee.object?.type === 'Identifier'
              ? reflectiveMethodAliases.get(bindings.get(node.callee.object)) || boundReflectMethodInvocation(node.callee) : null;
        const method = node.callee.type === 'MemberExpression' ? staticMemberProperty(node.callee) : aliasMethod;
        const aliasInvocation = node.callee.type === 'MemberExpression' &&
          node.callee.object?.type === 'Identifier' && aliasMethod && ['call', 'apply'].includes(method);
        const reflectNamespace = rootName === 'Reflect' && !bindings.get(calleeRoot) ||
          isReflectiveNamespaceAlias(bindings.get(calleeRoot)) ||
          node.callee.type === 'Identifier' && reflectiveMethodAliases.has(bindings.get(node.callee)) ||
          node.callee.type === 'Identifier' && boundReflectMethodInvocation(node.callee) !== null ||
          node.callee.type === 'CallExpression' && aliasMethod !== null || aliasInvocation;
        const objectNamespace = rootName === 'Object' && !bindings.get(calleeRoot);
        const calledPrototypeMethod = method === 'call' &&
          node.callee.object?.type === 'MemberExpression' &&
          ['hasOwnProperty', 'propertyIsEnumerable'].includes(staticMemberProperty(node.callee.object)) &&
          staticMemberProperty(node.callee.object.object) === 'prototype' &&
          rootIdentifier(node.callee.object)?.name === 'Object' &&
          !bindings.get(rootIdentifier(node.callee.object));
        const roles = new Map([
          ['get', 'reflective-read'], ['set', 'reflective-write'],
          ['has', 'reflective-has'], ['deleteProperty', 'reflective-delete'],
          ['getOwnPropertyDescriptor', 'reflective-descriptor-read'],
          ['defineProperty', 'reflective-descriptor-write'],
          ['hasOwn', 'reflective-has']
        ]);
        const reflectiveResultInvocationRole = parent?.type === 'CallExpression' && parent.callee === node
          ? 'reflective-call-result' : parent?.type === 'NewExpression' && parent.callee === node
            ? 'reflective-construct-result' : null;
        const reflectiveInvocationArguments = aliasInvocation
          ? method === 'call' ? node.arguments.slice(1) : node.arguments[1]?.type === 'ArrayExpression'
            ? node.arguments[1].elements : []
          : node.arguments;
        const invokedReflectiveMethod = aliasInvocation ? aliasMethod : method;
        const reflectiveTargetRole = reflectNamespace && invokedReflectiveMethod === 'apply' ? 'reflective-call-target' :
          reflectNamespace && invokedReflectiveMethod === 'construct' ? 'reflective-construct-target' : null;
        const reflectiveTargetNode = reflectiveInvocationArguments[0];
        if (reflectiveTargetRole && reflectiveTargetNode?.type === 'MemberExpression' && reflectiveTargetNode.computed) {
          const targetKeys = valuesOf(reflectiveTargetNode.property, env, bindings);
          if (!targetKeys?.size) {
            const targetReceiver = reflectiveTargetNode.object;
            const targetBinding = targetReceiver.type === 'Identifier' ? bindings.get(targetReceiver) : null;
            const targetOwner = targetBinding ? canonicalOwner(targetBinding) : null;
            const inlineTargetProperties = targetReceiver.type === 'ObjectExpression'
              ? targetReceiver.properties.filter(property => property.type !== 'SpreadElement').map(property =>
                  String(property.key.name ?? property.key.value)) : [];
            const targetEscaped = Boolean(targetOwner && escapedOwners.has(targetOwner));
            const targetResolved = targetOwner && !targetEscaped ? resolveOwnerProperties(targetOwner) : null;
            const targetKnown = targetEscaped ? [] : targetOwner && owners.has(targetOwner)
              ? [...owners.get(targetOwner)].sort() : targetResolved?.size ? [...targetResolved].sort()
                : inlineTargetProperties.length ? [...new Set(inlineTargetProperties)].sort() : [];
            const targetKeyBinding = reflectiveTargetNode.property.type === 'Identifier'
              ? bindings.get(reflectiveTargetNode.property) : null;
            const targetKeyDefinition = targetKeyBinding && definitions.has(targetKeyBinding)
              ? sourceText.slice(definitions.get(targetKeyBinding).start, definitions.get(targetKeyBinding).end).slice(0, 180)
              : targetKeyBinding ? 'parameter-or-loop-binding' : '';
            observations.push({
              file: rel(root, file), line: node.loc.start.line,
              expression: sourceText.slice(node.start, node.end).slice(0, 200),
              propertyExpression: sourceText.slice(reflectiveTargetNode.property.start, reflectiveTargetNode.property.end).slice(0, 100),
              receiverExpression: sourceText.slice(targetReceiver.start, targetReceiver.end).slice(0, 120),
              receiverBinding: targetBinding, receiverKind: targetEscaped ? 'escaped-object-like' :
                inlineTargetProperties.length || targetOwner && owners.has(targetOwner) ? 'object-like' : 'unknown',
              storageField: targetOwner && storageMaps.has(targetOwner) ? storageMaps.get(targetOwner) : '',
              keyBinding: targetKeyBinding, keyDefinition: targetKeyDefinition,
              keyValues: targetKeys ? [...targetKeys] : [], valueExpression: '', role: reflectiveTargetRole,
              receiverKnown: Boolean(!targetEscaped && targetOwner && (owners.has(targetOwner) || targetResolved?.size)),
              receiverEscaped: targetEscaped, candidateProperties: targetKnown, candidateCount: targetKnown.length,
              status: targetEscaped ? 'receiver-properties-escaped-reflective-target-key-unknown' :
                targetKnown.length ? 'receiver-properties-known-reflective-target-key-unknown' : 'receiver-or-reflective-target-unknown'
            });
          }
        }
        const role = reflectiveResultInvocationRole || (aliasInvocation ? roles.get(aliasMethod) : reflectNamespace ? roles.get(method) :
          objectNamespace && method === 'getOwnPropertyDescriptor' ? 'reflective-descriptor-read' :
          objectNamespace && method === 'defineProperty' ? 'reflective-descriptor-write' :
          objectNamespace && method === 'hasOwn' || calledPrototypeMethod ? 'reflective-has' : null);
        const aliasArguments = aliasInvocation
          ? method === 'call' ? node.arguments.slice(1) : node.arguments[1]?.type === 'ArrayExpression'
            ? node.arguments[1].elements : []
          : node.arguments;
        const receiverNode = aliasArguments[0];
        const keyNode = aliasArguments[1];
        const reflectiveValueNode = aliasArguments[2];
        if (role && receiverNode && keyNode) {
          const keys = valuesOf(keyNode, env, bindings);
          if (!keys?.size) {
            const receiverBinding = receiverNode.type === 'Identifier' ? bindings.get(receiverNode) : null;
            const receiver = receiverBinding ? canonicalOwner(receiverBinding) : null;
            const inlineObjectProperties = receiverNode.type === 'ObjectExpression'
              ? receiverNode.properties.filter(property => property.type !== 'SpreadElement').map(property =>
                  String(property.key.name ?? property.key.value))
              : [];
            const receiverEscaped = Boolean(receiver && escapedOwners.has(receiver));
            const resolvedProperties = receiver && !receiverEscaped ? resolveOwnerProperties(receiver) : null;
            const known = receiverEscaped ? [] :
              receiver && owners.get(receiver) ? [...owners.get(receiver)].sort() :
              resolvedProperties?.size ? [...resolvedProperties].sort() :
              inlineObjectProperties.length ? [...new Set(inlineObjectProperties)].sort() : [];
            const keyBinding = keyNode.type === 'Identifier' ? bindings.get(keyNode) : null;
            const keyDefinition = keyBinding && definitions.has(keyBinding)
              ? sourceText.slice(definitions.get(keyBinding).start, definitions.get(keyBinding).end).slice(0, 180)
              : keyBinding ? 'parameter-or-loop-binding' : '';
            observations.push({
              file: rel(root, file), line: node.loc.start.line,
              expression: sourceText.slice(node.start, node.end).slice(0, 200),
              propertyExpression: sourceText.slice(keyNode.start, keyNode.end).slice(0, 100),
              receiverExpression: sourceText.slice(receiverNode.start, receiverNode.end).slice(0, 120),
              receiverBinding, receiverKind: receiverEscaped ? 'escaped-object-like' : receiver && arrays.has(receiver) ? 'array-like' :
                inlineObjectProperties.length || receiver && owners.has(receiver) ? 'object-like' : 'unknown',
              storageField: receiver && storageMaps.has(receiver) ? storageMaps.get(receiver) : '',
              keyBinding, keyDefinition, keyValues: [],
              valueExpression: role === 'reflective-write' && reflectiveValueNode
                ? sourceText.slice(reflectiveValueNode.start, reflectiveValueNode.end).slice(0, 160) : '',
              role, receiverKnown: Boolean(!receiverEscaped && receiver && (owners.has(receiver) || resolvedProperties?.size)), receiverEscaped,
              candidateProperties: known, candidateCount: known.length,
              status: receiverEscaped ? 'receiver-properties-escaped-key-unknown' : known.length ? 'receiver-properties-known-key-unknown' : 'receiver-or-key-unknown'
            });
          }
        }
      }
      if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && node.callee.computed &&
          staticMemberProperty(node.callee) === null) {
        const reflectRoot = rootIdentifier(node.callee.object);
        const reflectNamespace = reflectRoot?.name === 'Reflect' && !bindings.get(reflectRoot) ||
          isReflectiveNamespaceAlias(bindings.get(reflectRoot));
        const receiverNode = node.arguments[0], keyNode = node.arguments[1];
        if (reflectNamespace && receiverNode && keyNode) {
          const receiverBinding = receiverNode.type === 'Identifier' ? bindings.get(receiverNode) : null;
          const receiver = receiverBinding ? canonicalOwner(receiverBinding) : null;
          const inlineObjectProperties = receiverNode.type === 'ObjectExpression'
            ? receiverNode.properties.filter(property => property.type !== 'SpreadElement').map(property =>
                String(property.key.name ?? property.key.value)) : [];
          const receiverEscaped = Boolean(receiver && escapedOwners.has(receiver));
          const resolvedProperties = receiver && !receiverEscaped ? resolveOwnerProperties(receiver) : null;
          const known = receiverEscaped ? [] : receiver && owners.get(receiver) ? [...owners.get(receiver)].sort() :
            resolvedProperties?.size ? [...resolvedProperties].sort() :
            inlineObjectProperties.length ? [...new Set(inlineObjectProperties)].sort() : [];
          const keyValues = valuesOf(keyNode, env, bindings);
          observations.push({
            file: rel(root, file), line: node.loc.start.line,
            expression: sourceText.slice(node.start, node.end).slice(0, 200),
            reflectiveMethodExpression: sourceText.slice(node.callee.property.start, node.callee.property.end).slice(0, 100),
            propertyExpression: sourceText.slice(keyNode.start, keyNode.end).slice(0, 100),
            receiverExpression: sourceText.slice(receiverNode.start, receiverNode.end).slice(0, 120),
            receiverBinding, receiverKind: receiverEscaped ? 'escaped-object-like' :
              inlineObjectProperties.length || receiver && owners.has(receiver) ? 'object-like' : 'unknown',
            storageField: receiver && storageMaps.has(receiver) ? storageMaps.get(receiver) : '',
            keyBinding: keyNode.type === 'Identifier' ? bindings.get(keyNode) : null,
            keyDefinition: '', keyValues: keyValues ? [...keyValues] : [], valueExpression: '',
            role: 'reflective-dynamic-method',
            receiverKnown: Boolean(!receiverEscaped && receiver && (owners.has(receiver) || resolvedProperties?.size)),
            receiverEscaped, candidateProperties: known, candidateCount: known.length,
            status: receiverEscaped ? 'receiver-properties-escaped-reflective-method-unknown' :
              known.length ? 'receiver-properties-known-reflective-method-unknown' : 'receiver-or-reflective-method-unknown'
          });
        }
      }
      if (node.type !== 'MemberExpression' || !node.computed) return;
      const targetCall = parent?.type === 'CallExpression' ? parent :
        parent?.type === 'ArrayExpression' && parentByNode.get(parent)?.type === 'CallExpression'
          ? parentByNode.get(parent) : null;
      if (targetCall) {
        const targetCallee = targetCall.callee;
        const targetMethod = targetCallee.type === 'MemberExpression' ? staticMemberProperty(targetCallee)
          : reflectiveMethodAliases.get(bindings.get(targetCallee));
        const aliasMethod = targetCallee.type === 'MemberExpression' && targetCallee.object?.type === 'Identifier'
          ? reflectiveMethodAliases.get(bindings.get(targetCallee.object)) : null;
        const targetRoot = rootIdentifier(targetCallee);
        const targetNamespace = targetRoot?.name === 'Reflect' && !bindings.get(targetRoot) ||
          isReflectiveNamespaceAlias(bindings.get(targetRoot)) ||
          targetCallee.type === 'Identifier' && reflectiveMethodAliases.has(bindings.get(targetCallee)) ||
          aliasMethod && ['call', 'apply'].includes(targetMethod);
        const targetArgument = aliasMethod && targetMethod === 'call' ? targetCall.arguments[1] :
          aliasMethod && targetMethod === 'apply' && targetCall.arguments[1]?.type === 'ArrayExpression'
            ? targetCall.arguments[1].elements[0] : targetCall.arguments[0];
        const invokedTargetMethod = aliasMethod && ['call', 'apply'].includes(targetMethod)
          ? aliasMethod : targetMethod;
        if (targetArgument === node && targetNamespace && ['apply', 'construct'].includes(invokedTargetMethod)) return;
      }
      if (parent?.type === 'CallExpression' && parent.callee === node && node.object?.type === 'Identifier' &&
          (node.object.name === 'Reflect' && !bindings.get(node.object) ||
            isReflectiveNamespaceAlias(bindings.get(node.object)))) return;
      const keys = valuesOf(node.property, env, bindings);
      if (keys && keys.size) return; // already statically bounded
      const receiverBinding = node.object.type === 'Identifier' ? bindings.get(node.object) : null;
      const receiver = receiverBinding ? canonicalOwner(receiverBinding) : null;
      const inlineObjectProperties = node.object.type === 'ObjectExpression'
        ? node.object.properties.filter(property => property.type !== 'SpreadElement').flatMap(property =>
            property.computed ? [...(valuesOf(property.key, env, bindings) || [])] : [String(property.key.name ?? property.key.value)])
        : [];
      const globalOwner = node.object.type === 'MemberExpression' && node.object.object.type === 'Identifier' &&
        node.object.object.name === 'globalThis' && !node.object.computed
        ? globalObjectProperties.get(node.object.property.name) : null;
      const receiverEscaped = Boolean(receiver && escapedOwners.has(receiver));
      const resolvedProperties = receiver && !receiverEscaped ? resolveOwnerProperties(receiver) : null;
      const known = receiverEscaped ? [] :
        receiver && owners.get(receiver) ? [...owners.get(receiver)].sort() :
        resolvedProperties?.size ? [...resolvedProperties].sort() :
        inlineObjectProperties.length ? [...new Set(inlineObjectProperties)].sort() :
        globalOwner ? [...globalOwner].sort() : [];
      const keyBinding = node.property.type === 'Identifier' ? bindings.get(node.property) : null;
      const keyDefinition = keyBinding && definitions.has(keyBinding)
        ? sourceText.slice(definitions.get(keyBinding).start, definitions.get(keyBinding).end).slice(0, 180)
        : keyBinding ? 'parameter-or-loop-binding' : '';
      const receiverKind = receiverEscaped ? 'escaped-object-like' : receiver && storageMaps.has(receiver) ? 'storage-backed-container' :
        receiver && arrays.has(receiver) || node.object.type === 'MemberExpression' && node.object.property.name === 'verses'
          ? 'array-like' :
        inlineObjectProperties.length || globalOwner || receiver && owners.has(receiver) ? 'object-like' :
        isNumericIndexExpression(node.property) ? 'numeric-index-candidate' : 'unknown';
      const storageField = receiver && storageMaps.has(receiver) ? storageMaps.get(receiver) : '';
      const role = parent && parent.type === 'CallExpression' && parent.callee === node ? 'call' :
        parent && parent.type === 'NewExpression' && parent.callee === node ? 'construct' :
        parent && parent.type === 'AssignmentExpression' && parent.left === node ? 'write' :
        parent && parent.type === 'UpdateExpression' && parent.argument === node ? 'update' :
        parent && parent.type === 'UnaryExpression' && parent.operator === 'delete' && parent.argument === node ? 'delete' : 'read-or-other';
      observations.push({
        file: rel(root, file), line: node.loc.start.line,
        expression: fs.readFileSync(file, 'utf8').slice(node.start, node.end).slice(0, 200),
        propertyExpression: fs.readFileSync(file, 'utf8').slice(node.property.start, node.property.end).slice(0, 100),
        receiverExpression: sourceText.slice(node.object.start, node.object.end).slice(0, 120),
        receiverBinding, receiverKind, storageField, keyBinding, keyDefinition, keyValues: keys ? [...keys] : [],
        valueExpression: parent?.type === 'AssignmentExpression' && parent.left === node
          ? sourceText.slice(parent.right.start, parent.right.end).slice(0, 160) : '',
        role, receiverKnown: Boolean(!receiverEscaped && receiver && (owners.has(receiver) || resolvedProperties?.size)), receiverEscaped,
        candidateProperties: known, candidateCount: known.length,
        status: receiverEscaped ? 'receiver-properties-escaped-key-unknown' : known.length ? 'receiver-properties-known-key-unknown' : 'receiver-or-key-unknown'
      });
    });
  }
  const byStatus = {}, byRole = {}, byReceiverKind = {}, withCandidates = observations.filter(item => item.candidateCount);
  for (const item of observations) {
    byStatus[item.status] = (byStatus[item.status] || 0) + 1;
    byRole[item.role] = (byRole[item.role] || 0) + 1;
    byReceiverKind[item.receiverKind] = (byReceiverKind[item.receiverKind] || 0) + 1;
  }
  return { filesAnalyzed: records.size, parseErrors, observations, summary: {
    total: observations.length, withReceiverCandidates: withCandidates.length,
    byStatus, byRole, byReceiverKind,
    storageBackedAccesses: observations.filter(item => item.receiverKind === 'storage-backed-container').length,
    candidatePropertyTotal: withCandidates.reduce((sum, item) => sum + item.candidateCount, 0)
  } };
}
function run(root) {
  const result = analyze(root);
  console.log('Computed-property candidate audit (review evidence only; not a dead-code proof)');
  console.log('Files analyzed: ' + result.filesAnalyzed);
  console.log('Parse errors: ' + result.parseErrors.length);
  console.log('Computed-property observations: ' + result.summary.total);
  console.log('Observations with known receiver property candidates: ' + result.summary.withReceiverCandidates);
  console.log('Observations by status: ' + JSON.stringify(result.summary.byStatus));
  console.log('Observations by access role: ' + JSON.stringify(result.summary.byRole));
  console.log('Observations by receiver kind: ' + JSON.stringify(result.summary.byReceiverKind));
  console.log('Storage-backed container accesses: ' + result.summary.storageBackedAccesses);
  console.log('Candidate property references (not proof of runtime selection): ' + result.summary.candidatePropertyTotal);
  console.log('Candidate observations: ' + JSON.stringify(result.observations.filter(item => item.candidateCount)));
  const focusFiles = new Set(['extension/background.js', 'extension/content.js']);
  console.log('Background/content unresolved computed-property observations: ' + JSON.stringify(
    result.observations.filter(item => focusFiles.has(item.file))
  ));
  for (const error of result.parseErrors) console.error(error.file + ': ' + error.error);
  if (result.parseErrors.length) process.exitCode = 1;
  return result;
}
if (require.main === module) run(process.argv[2]);
module.exports = { analyze, run, valuesOf };
