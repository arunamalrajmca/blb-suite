'use strict';

/**
 * Conservative runtime-flow inventory for JavaScript reachability audits.
 *
 * This analyzer does not claim that a property/function is dead. It inventories
 * runtime mechanisms that can carry references beyond ordinary static calls,
 * and marks their source locations as reachability uncertainty. The existing
 * lexical, owner-aware, module, and interprocedural analyzers remain the source
 * of candidate findings; this pass prevents those candidates from being
 * over-interpreted where runtime dispatch is involved.
 */
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const eslintScope = require('eslint-scope');

const EXCLUDED = new Set(['.git', 'node_modules', 'coverage', 'test-results', 'playwright-report', 'dist']);
const EXTENSIONS = new Set(['.js', '.cjs', '.mjs']);
const CATEGORIES = [
  'callbacks', 'closures', 'object-wrapping', 'container-storage', 'mutation',
  'asynchronous-scheduling', 'indirect-methods', 'reflection', 'proxies',
  'prototype-mutation', 'custom-runtime-dispatch'
];
const phaseProfilesByResult = new WeakMap();
const auditPhaseProfilesByResult = new WeakMap();

function walkFiles(root) {
  const files = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (EXCLUDED.has(entry.name)) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) files.push(absolute);
    }
  }
  visit(root);
  return files.sort();
}

function parse(source, filename) {
  let lastError;
  for (const sourceType of ['script', 'module']) {
    try {
      return acorn.parse(source, {
        ecmaVersion: 'latest', sourceType, locations: true, ranges: true,
        allowHashBang: true
      });
    } catch (error) { lastError = error; }
  }
  lastError.message = filename + ': ' + lastError.message;
  throw lastError;
}

let activeVisitProfile = null;

// Subphase timings are inclusive and can overlap; use them to rank operations, not as additive totals.
function startTraversalMetric() {
  const current = activeVisitProfile?.current;
  if (!current?.phaseName) return null;
  return { current, file: current.file, started: process.hrtime.bigint() };
}

function finishTraversalMetric(name, token, sourceNode = null) {
  if (!token) return;
  const durationMs = Number(process.hrtime.bigint() - token.started) / 1e6;
  const metric = token.current.metrics[name] || {
    calls: 0, durationMs: 0, maxDurationMs: 0, maxFile: null, maxLine: null
  };
  metric.calls++;
  metric.durationMs += durationMs;
  if (durationMs > metric.maxDurationMs) {
    metric.maxDurationMs = durationMs;
    metric.maxFile = token.file;
    metric.maxLine = sourceNode?.loc?.start?.line ?? null;
  }
  token.current.metrics[name] = metric;
}

function visit(node, callback, parent = null, ancestors = []) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const profileRoot = parent === null && ancestors.length === 0 ? activeVisitProfile : null;
  const phaseName = profileRoot?.nextTraversalLabel || null;
  if (phaseName) {
    profileRoot.nextTraversalLabel = null;
    const stack = new Error().stack?.split('\n') || [];
    const previousTraversal = profileRoot.current;
    const traversal = {
      caller: stack[2]?.trim() || 'unknown',
      phaseName,
      file: profileRoot.file,
      durationMs: 0,
      metrics: Object.create(null)
    };
    profileRoot.astTraversals.push(traversal);
    profileRoot.current = traversal;
    const traversalStarted = process.hrtime.bigint();
    // Keep exception-safe profile restoration at the single labelled root,
    // not in a try/finally on every AST node.
    try {
      callback(node, parent, ancestors);
      ancestors.push(node);
      for (const key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
        const value = node[key];
        if (Array.isArray(value)) {
          for (const child of value) visit(child, callback, node, ancestors);
        } else if (value && typeof value.type === 'string') visit(value, callback, node, ancestors);
      }
      ancestors.pop();
    } finally {
      traversal.durationMs = Number(process.hrtime.bigint() - traversalStarted) / 1e6;
      profileRoot.current = previousTraversal;
    }
    return;
  }

  // Reuse one depth-first ancestor stack instead of allocating a new array
  // for every AST node. Callers that retain ancestry must snapshot it.
  callback(node, parent, ancestors);
  ancestors.push(node);
  for (const key in node) {
    if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) visit(child, callback, node, ancestors);
    } else if (value && typeof value.type === 'string') visit(value, callback, node, ancestors);
  }
  ancestors.pop();
}

function propertyName(member) {
  if (!member || member.type !== 'MemberExpression') return null;
  if (!member.computed && member.property.type === 'Identifier') return member.property.name;
  if (member.computed && member.property.type === 'Literal' &&
      (typeof member.property.value === 'string' || typeof member.property.value === 'number')) {
    return String(member.property.value);
  }
  return null;
}

function calleeName(callee) {
  if (!callee) return null;
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression') return propertyName(callee);
  return null;
}

function isFunction(node) {
  return !!node && [
    'FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'
  ].includes(node.type);
}

function location(root, file, node, category, kind, detail) {
  return {
    category, kind,
    file: path.relative(root, file).split(path.sep).join('/'),
    line: node && node.loc ? node.loc.start.line : null,
    column: node && node.loc ? node.loc.start.column + 1 : null,
    detail: detail || null
  };
}

function analyzeFileWithTraversalProfile(root, file, parsedAst = null, parsedScopeManager = null) {
  // The unified analyzer already parsed every source file. Reuse that exact AST
  // instead of rereading and reparsing it for the runtime-flow subpass.
  const ast = parsedAst || parse(fs.readFileSync(file, 'utf8'), file);
  const sourceType = ast.sourceType || 'script';
  const manager = parsedScopeManager || eslintScope.analyze(ast, {
    ecmaVersion: 2022, sourceType, optimistic: false,
    ignoreEval: false, impliedStrict: false
  });
  const variableForNode = new Map();
  for (const scope of manager.scopes) {
    for (const variable of scope.variables || []) {
      for (const id of variable.identifiers || []) variableForNode.set(id, variable);
      for (const def of variable.defs || []) {
        if (def.name) variableForNode.set(def.name, variable);
      }
    }
    for (const reference of scope.references || []) {
      if (reference.resolved) variableForNode.set(reference.identifier, reference.resolved);
    }
  }

  const declaredNames = new Set();
  const collectBindingNames = pattern => {
    if (!pattern) return;
    if (pattern.type === 'Identifier') declaredNames.add(pattern.name);
    else if (pattern.type === 'RestElement') collectBindingNames(pattern.argument);
    else if (pattern.type === 'AssignmentPattern') collectBindingNames(pattern.left);
    else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(collectBindingNames);
    else if (pattern.type === 'ObjectPattern') {
      for (const property of pattern.properties || []) {
        collectBindingNames(property.type === 'RestElement' ? property.argument : property.value);
      }
    }
  };
  visit(ast, node => {
    if (node.type === 'VariableDeclarator') collectBindingNames(node.id);
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration' ||
        (node.type === 'FunctionExpression' && node.id)) collectBindingNames(node.id);
    if (isFunction(node)) (node.params || []).forEach(collectBindingNames);
    if (node.type === 'CatchClause') collectBindingNames(node.param);
    if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers || []) collectBindingNames(specifier.local);
    }
  });

  const findings = [];
  const flowEdges = [];
  const phaseProfile = {
    propertyReadResolutionMs: 0, containerReadResolutionMs: 0,
    propertyCallbackResolutionMs: 0, propertyReadCandidates: 0,
    containerReadCandidates: 0, propertyReadEdges: 0, containerReadEdges: 0
  };
  const bindingId = node => {
    const variable = node && variableForNode.get(node);
    if (!variable) {
      return node && node.type === 'Identifier'
        ? 'unresolved:' + node.name + '@' + (node.loc ? node.loc.start.line : 0)
        : null;
    }
    const definition = variable.identifiers && variable.identifiers[0];
    return variable.name + '@' + (definition && definition.loc ? definition.loc.start.line : 0);
  };
  const isUnshadowedGlobalIdentifier = (node, name) =>
    node?.type === 'Identifier' && node.name === name && !declaredNames.has(name);
  const addEdge = (from, to, kind, node, detail) => {
    if (!from || !to) return;
    flowEdges.push({
      from, to, kind,
      file: path.relative(root, file).split(path.sep).join('/'),
      line: node && node.loc ? node.loc.start.line : null,
      detail: detail || null
    });
  };
  const add = (category, kind, node, detail) => findings.push(location(root, file, node, category, kind, detail));
  const containerWrites = [];
  const containerReads = [];
  const factoryCallbackBindings = new Map();
  const callbackAliases = [];
  const arrayInitialLengths = new Map();
  const containerCopies = [];
  const iteratorSources = new Map();
  const iteratorNextRequests = [];
  const asyncIteratorInstanceSources = new Map();
  const asyncIteratorNextRequests = [];
  const callbackIterationRequests = [];
  const mapContainers = new Set();
  const setContainers = new Set();
  const mapKeyWrites = [];
  const mapKeyIteratorReads = [];
  const propertyWrites = [];
  const propertyReads = [];
  const propertyCopies = [];
  const descriptorRequests = [];
  const descriptorCollectionRequests = [];
  const propertyValueCollectionRequests = [];
  const entryCollectionSources = new Map();
  const fromEntriesRequests = [];
  const objectAliasParents = new Map();
  // Populated after property writes are collected; alias unions must merge its
  // buckets so indexed reads preserve the former dynamic canonicalization.
  let propertyWritesByObjectForContainers = null;
  const canonicalObject = identity => {
    if (!identity) return identity;
    let current = identity;
    while (objectAliasParents.has(current) && objectAliasParents.get(current) !== current) {
      current = objectAliasParents.get(current);
    }
    let next = identity;
    while (objectAliasParents.has(next) && objectAliasParents.get(next) !== current) {
      const parent = objectAliasParents.get(next);
      objectAliasParents.set(next, current);
      next = parent;
    }
    return current;
  };
  const linkObjectAlias = (left, right) => {
    if (!left || !right) return;
    const a = canonicalObject(left), b = canonicalObject(right);
    if (a !== b) {
      objectAliasParents.set(a, b);
      if (propertyWritesByObjectForContainers) {
        const sourceWrites = propertyWritesByObjectForContainers.get(a);
        if (sourceWrites) {
          if (!propertyWritesByObjectForContainers.has(b)) propertyWritesByObjectForContainers.set(b, []);
          propertyWritesByObjectForContainers.get(b).push(...sourceWrites);
          propertyWritesByObjectForContainers.delete(a);
        }
      }
    }
  };
  const propertySlot = (object, property) => object + '::property::' + property;
  const propertyKey = (property, computed = false) => {
    if (!property) return null;
    if (!computed && property.type === 'Identifier') return property.name;
    if (computed && property.type === 'Literal' &&
        ['string', 'number'].includes(typeof property.value)) return String(property.value);
    return null;
  };
  const memberReference = node => {
    if (!node || node.type !== 'MemberExpression') return null;
    const parts = [];
    let current = node, dynamic = false;
    while (current && current.type === 'MemberExpression') {
      const key = propertyKey(current.property, current.computed);
      if (key === null) dynamic = true;
      else parts.unshift(key);
      current = current.object;
    }
    if (!current || current.type !== 'Identifier') return null;
    return {object:bindingId(current),name:current.name,property:dynamic ? null : parts.join('.')};
  };
  const addObjectPropertySlots = (value, object, prefix = [], depth = 0) => {
    if (!value || depth > 10) return;
    if (value.type === 'ObjectExpression') {
      for (const property of value.properties) {
        if (property.type === 'SpreadElement') {
          if (property.argument.type === 'Identifier') {
            propertyCopies.push({
              target: object, source: bindingId(property.argument), prefix: prefix.join('.')
            });
            addEdge(bindingId(property.argument), object, 'object-spread-copy', property, 'spread source');
          } else {
            const key = prefix.join('.');
            if (key) {
              const slot = propertySlot(object, key);
              const before = flowEdges.length;
              addContainedReferences(property.argument, slot, 'property-store-spread', property);
              for (let edgeIndex = before; edgeIndex < flowEdges.length; edgeIndex++) {
                const edge = flowEdges[edgeIndex];
                propertyWrites.push({object, property:key, stored:edge.from});
              }
            }
          }
          continue;
        }
        if (property.type !== 'Property') continue;
        const key = propertyKey(property.key, property.computed);
        if (key === null) continue;
        const fullPath = [...prefix, key];
        const slot = propertySlot(object, fullPath.join('.'));
        const before = flowEdges.length;
        addContainedReferences(property.value, slot, 'property-store', property);
        const propertyPath = fullPath.join('.');
        for (let edgeIndex = before; edgeIndex < flowEdges.length; edgeIndex++) {
          const edge = flowEdges[edgeIndex];
          propertyWrites.push({object, property:propertyPath, stored:edge.from});
        }
        if (property.value.type === 'ObjectExpression' || property.value.type === 'ArrayExpression') {
          addObjectPropertySlots(property.value, object, fullPath, depth + 1);
        }
      }
    } else if (value.type === 'ArrayExpression') {
      value.elements.forEach((element, index) => {
        if (!element) return;
        const fullPath = [...prefix, String(index)];
        const slot = propertySlot(object, fullPath.join('.'));
        const before = flowEdges.length;
        addContainedReferences(element, slot, 'property-store', value);
        const propertyPath = fullPath.join('.');
        for (let edgeIndex = before; edgeIndex < flowEdges.length; edgeIndex++) {
          const edge = flowEdges[edgeIndex];
          propertyWrites.push({object, property:propertyPath, stored:edge.from});
        }
        if (element.type === 'ObjectExpression' || element.type === 'ArrayExpression') {
          addObjectPropertySlots(element, object, fullPath, depth + 1);
        }
      });
    }
  };
  const addDestructuredPropertyReads = (pattern, object, prefix = [], depth = 0) => {
    if (!pattern || depth > 10) return;
    const addTarget = (target, property, node) => {
      if (!target) return;
      if (target.type === 'AssignmentPattern') return addTarget(target.left, property, node);
      if (target.type === 'RestElement') {
        const variable = target.argument.type === 'Identifier' ? bindingId(target.argument) : null;
        propertyReads.push({object,property:null,assigned:variable,node:node||target});
        return;
      }
      if (target.type === 'Identifier') {
        propertyReads.push({object,property,assigned:bindingId(target),node:node||target});
        return;
      }
      if (target.type === 'ObjectPattern') return addDestructuredPropertyReads(target, object, property.split('.'), depth + 1);
      if (target.type === 'ArrayPattern') {
        target.elements.forEach((element,index)=>{
          if(element)addTarget(element,[property,String(index)].filter(Boolean).join('.'),node||element);
        });
      }
    };
    if (pattern.type === 'ObjectPattern') {
      for (const property of pattern.properties) {
        if (property.type === 'RestElement') {
          addTarget(property, prefix.join('.'), property);
          continue;
        }
        const key = propertyKey(property.key, property.computed);
        const fullPath = key === null ? prefix : [...prefix,key];
        addTarget(property.value, fullPath.join('.'), property);
      }
    } else if (pattern.type === 'ArrayPattern') {
      pattern.elements.forEach((element,index)=>{
        if(element)addTarget(element,[...prefix,String(index)].join('.'),element);
      });
    }
  };
  const literalKey = node => node && node.type === 'Literal' &&
    ['string', 'number'].includes(typeof node.value) ? String(node.value) : null;
  // Follow only value-bearing syntax. Function bodies are deliberately opaque:
  // their lexical captures are inventoried separately and must not be mistaken
  // for values eagerly stored in the wrapper.
  // Factory return expansion is context-insensitive: each function's explicit
  // return expressions are already considered together. Prevent recursive and
  // mutually recursive factories from re-expanding the same function on the
  // active call path; sibling call sites still receive their own expansion.
  const activeContainedFactoryExpansions = new Set();
  const addContainedReferences = (value, destination, kind, origin, depth = 0) => {
    if (!value || depth > 12) return;
    if (value.type === 'Identifier') {
      const fn = functionVariables.get(variableForNode.get(value));
      if (fn) addEdge('function@' + fn.loc.start.line, destination, kind + '-callback', origin || value, value.name);
      else addEdge(bindingId(value), destination, kind, origin || value, value.name);
      return;
    }
    if (isFunction(value)) {
      addEdge('function@' + value.loc.start.line, destination, kind + '-callback', origin || value, 'stored function value');
      return;
    }
    if (value.type === 'ObjectExpression') {
      for (const property of value.properties) {
        if (property.type === 'SpreadElement') addContainedReferences(property.argument, destination, kind + '-spread', origin || property, depth + 1);
        else if (property.type === 'Property') addContainedReferences(property.value, destination, kind, origin || property, depth + 1);
      }
      return;
    }
    if (value.type === 'ArrayExpression') {
      for (const element of value.elements) addContainedReferences(element, destination, kind, origin || value, depth + 1);
      return;
    }
    if (value.type === 'SequenceExpression') {
      for (const expression of value.expressions) addContainedReferences(expression, destination, kind, origin || value, depth + 1);
      return;
    }
    if (value.type === 'ConditionalExpression') {
      addContainedReferences(value.consequent, destination, kind, origin || value, depth + 1);
      addContainedReferences(value.alternate, destination, kind, origin || value, depth + 1);
      return;
    }
    if (value.type === 'LogicalExpression') {
      addContainedReferences(value.left, destination, kind, origin || value, depth + 1);
      addContainedReferences(value.right, destination, kind, origin || value, depth + 1);
      return;
    }
    if (value.type === 'MemberExpression' && value.object.type === 'Identifier') {
      addEdge(bindingId(value.object), destination, kind + '-member-value', origin || value, propertyName(value) || 'computed member');
      return;
    }
    // Preserve values hidden behind expression wrappers. Await/yield do not
    // change the identity of the value they carry.
    if (['AwaitExpression', 'YieldExpression', 'ChainExpression', 'SpreadElement'].includes(value.type)) {
      addContainedReferences(value.argument || value.expression, destination, kind, origin || value, depth + 1);
      return;
    }
    // Promise.resolve/reject and Object.freeze/seal/preventExtensions are
    // transparent value wrappers for reachability purposes.
    if (value.type === 'CallExpression' && value.callee.type === 'MemberExpression' &&
        value.callee.object.type === 'Identifier') {
      const owner = value.callee.object.name;
      const method = propertyName(value.callee);
      if ((isUnshadowedGlobalIdentifier(value.callee.object, 'Promise') && ['resolve', 'reject'].includes(method)) ||
          (isUnshadowedGlobalIdentifier(value.callee.object, 'Object') && ['freeze', 'seal', 'preventExtensions'].includes(method))) {
        for (const argument of value.arguments) {
          addContainedReferences(argument, destination, kind + '-transparent-call', origin || value, depth + 1);
        }
        return;
      }
    }
    // A factory call nested inside an object/array/container wrapper can
    // return the callback or aggregate being retained. Follow its explicit
    // return expressions, while the depth bound prevents recursive factories
    // from causing unbounded analysis.
    if (value.type === 'CallExpression') {
      const called = resolveCalledFunction(value);
      if (called && !activeContainedFactoryExpansions.has(called)) {
        activeContainedFactoryExpansions.add(called);
        try {
          for (const returned of returnedValues(called)) {
            addContainedReferences(returned, destination, kind + '-factory-return', origin || value, depth + 1);
          }
        } finally {
          activeContainedFactoryExpansions.delete(called);
        }
      }
      return;
    }
  };
  const prototypeSource = node => {
    if (!node) return null;
    if (node.type === 'Identifier') return bindingId(node);
    if (node.type === 'ObjectExpression' || node.type === 'ArrayExpression') {
      const synthetic = 'prototype-literal@' + node.loc.start.line;
      addContainedReferences(node, synthetic, 'prototype-wrap', node);
      addObjectPropertySlots(node, synthetic);
      return synthetic;
    }
    return null;
  };
  const classContext = ancestors => {
    let methodIndex = -1, method = null, classNode = null;
    for (let index = ancestors.length - 1; index >= 0; index--) {
      const candidate = ancestors[index];
      if (methodIndex < 0 && candidate.type === 'MethodDefinition') {
        methodIndex = index; method = candidate;
      }
      if (candidate.type === 'ClassDeclaration' || candidate.type === 'ClassExpression') {
        classNode = candidate; break;
      }
    }
    if (!method || !classNode) return null;
    const nestedFunctions = ancestors.slice(methodIndex + 1).filter(fn => isFunction(fn) && fn !== method.value);
    if (nestedFunctions.some(fn => fn.type !== 'ArrowFunctionExpression')) return null;
    const declaration = [...ancestors].reverse().find(node =>
      node.type === 'VariableDeclarator' && node.id.type === 'Identifier');
    const name = classNode.id?.name || declaration?.id.name;
    if (!name) return null;
    return method.static ? 'class-static@' + name : 'class-instance@' + name;
  };
  const returnedValuesCache = new WeakMap();
  const returnedValues = fn => {
    if (!fn || typeof fn !== 'object') return [];
    if (returnedValuesCache.has(fn)) return returnedValuesCache.get(fn);
    if (fn.body && fn.body.type !== 'BlockStatement') {
      const values = [fn.body];
      returnedValuesCache.set(fn, values);
      return values;
    }
    const returned = [];
    const scan = (node, isRoot = false) => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      if (!isRoot && isFunction(node)) return;
      if (node.type === 'ReturnStatement' && node.argument) returned.push(node.argument);
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'range', 'start', 'end'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(child => scan(child));
        else if (value && typeof value.type === 'string') scan(value);
      }
    };
    scan(fn.body, true);
    returnedValuesCache.set(fn, returned);
    return returned;
  };
  const functionNodes = [];
  const functionVariables = new Map();
  const functionDeclarationsByName = new Map();
  const classDeclarationsByName = new Map();
  visit(ast, (node, parent) => {
    if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && (node.id || parent?.type === 'VariableDeclarator')) {
      const declaration = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier' ? parent : null;
      const className = node.id?.name || declaration?.id.name;
      if (!className) return;
      if (!classDeclarationsByName.has(className)) classDeclarationsByName.set(className, []);
      classDeclarationsByName.get(className).push(node);
    }
    if (isFunction(node)) {
      functionNodes.push(node);
      if (node.type === 'FunctionDeclaration' && node.id) {
        const variable = variableForNode.get(node.id);
        if (variable) functionVariables.set(variable, node);
        if (!functionDeclarationsByName.has(node.id.name)) functionDeclarationsByName.set(node.id.name, []);
        functionDeclarationsByName.get(node.id.name).push(node);
      }
      if (parent && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') {
        const variable = variableForNode.get(parent.id);
        if (variable) functionVariables.set(variable, node);
      }
      if (parent && parent.type === 'AssignmentExpression' && parent.left.type === 'Identifier') {
        const variable = variableForNode.get(parent.left);
        if (variable) functionVariables.set(variable, node);
      }
    }
  });

  const objectMethodFunctions = new Map();
  visit(ast, (node, parent, ancestors) => {
    if (node.type !== 'Property' || !isFunction(node.value)) return;
    const objectExpression = ancestors[ancestors.length - 1];
    const declaration = ancestors[ancestors.length - 2];
    if (objectExpression?.type !== 'ObjectExpression' ||
        declaration?.type !== 'VariableDeclarator' ||
        declaration.init !== objectExpression || declaration.id.type !== 'Identifier') return;
    const property = propertyKey(node.key, node.computed);
    if (property === null) return;
    const key = bindingId(declaration.id) + '::' + property;
    if (!objectMethodFunctions.has(key)) objectMethodFunctions.set(key, []);
    objectMethodFunctions.get(key).push(node.value);
  });
  const parentByNode = new WeakMap();
  visit(ast, (node, parent) => parentByNode.set(node, parent));
  const ancestorsByNode = new WeakMap();
  const ancestorsForNode = node => {
    if (ancestorsByNode.has(node)) return ancestorsByNode.get(node);
    const ancestors = [];
    for (let current = parentByNode.get(node); current; current = parentByNode.get(current)) {
      ancestors.push(current);
    }
    ancestors.reverse();
    ancestorsByNode.set(node, ancestors);
    return ancestors;
  };
  const classMethodFunctions = new Map();
  const classStaticBindings = new Map();
  const classInstanceSources = new Map();
  const classParentSources = new Map();
  visit(ast, (node, parent, ancestors) => {
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      const declaration = [...ancestors].reverse().find(item =>
        item.type === 'VariableDeclarator' && item.id.type === 'Identifier');
      const className = node.id?.name || declaration?.id.name;
      if (!className) return;
      const staticIdentity = 'class-static@' + className;
      if (node.superClass?.type === 'Identifier') {
        classParentSources.set('class-instance@' + className, 'class-instance@' + node.superClass.name);
        classParentSources.set(staticIdentity, 'class-static@' + node.superClass.name);
      }
      if (node.id) classStaticBindings.set(bindingId(node.id), staticIdentity);
      if (declaration?.id) classStaticBindings.set(bindingId(declaration.id), staticIdentity);
      for (const element of node.body.body) {
        if (element.type !== 'MethodDefinition') continue;
        const property = propertyKey(element.key, element.computed);
        if (property === null) continue;
        const identity = element.static ? staticIdentity : 'class-instance@' + className;
        const key = identity + '::' + property;
        if (!classMethodFunctions.has(key)) classMethodFunctions.set(key, []);
        classMethodFunctions.get(key).push(element.value);
      }
    }
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
        node.init?.type === 'NewExpression' && node.init.callee.type === 'Identifier') {
      classInstanceSources.set(bindingId(node.id), 'class-instance@' + node.init.callee.name);
    }
  });
  // Preserve class-instance identity through simple local aliases.
  let aliasesChanged = true;
  while (aliasesChanged) {
    aliasesChanged = false;
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
          node.init?.type !== 'Identifier') return;
      const source = classInstanceSources.get(bindingId(node.init));
      const target = bindingId(node.id);
      if (source && !classInstanceSources.has(target)) {
        classInstanceSources.set(target, source);
        aliasesChanged = true;
      }
    });
  }

  const resolveFunctionValue = expression => {
    if (!expression) return null;
    if (expression.type === 'Identifier') {
      const variable = variableForNode.get(expression);
      const named = functionDeclarationsByName.get(expression.name) || [];
      return (variable && functionVariables.get(variable)) ||
        (named.length === 1 ? named[0] : null);
    }
    if (expression.type !== 'MemberExpression') return null;
    const property = propertyKey(expression.property, expression.computed);
    if (property === null) return null;
    const receiverNode = expression.object;
    if (receiverNode.type === 'Identifier') {
      const receiver = bindingId(receiverNode);
      const methods = objectMethodFunctions.get(receiver + '::' + property) || [];
      if (methods.length === 1) return methods[0];
    }
    const ancestors = ancestorsForNode(expression);
    let classIdentity = null;
    if (receiverNode.type === 'Identifier') {
      const receiver = bindingId(receiverNode);
      classIdentity = classInstanceSources.get(receiver) || classStaticBindings.get(receiver) || null;
    } else if (receiverNode.type === 'ThisExpression') {
      classIdentity = classContext(ancestors);
    } else if (receiverNode.type === 'Super') {
      const current = classContext(ancestors);
      classIdentity = current ? classParentSources.get(current) || null : null;
    }
    const seen = new Set();
    while (classIdentity && !seen.has(classIdentity)) {
      seen.add(classIdentity);
      const methods = classMethodFunctions.get(classIdentity + '::' + property) || [];
      if (methods.length === 1) return methods[0];
      classIdentity = classParentSources.get(classIdentity) || null;
    }
    return null;
  };
  const resolveCalledFunction = call => {
    if (!call || call.type !== 'CallExpression') return null;
    if (call.callee.type === 'Identifier') {
      const variable = variableForNode.get(call.callee);
      const named = functionDeclarationsByName.get(call.callee.name) || [];
      return (variable && functionVariables.get(variable)) ||
        (named.length === 1 ? named[0] : null);
    }
    if (call.callee.type === 'MemberExpression') {
      const property = propertyKey(call.callee.property, call.callee.computed);
      if (property === null) return null;
      const receiverNode = call.callee.object;
      if (receiverNode.type === 'Identifier' && receiverNode.name === 'Reflect' &&
          property === 'apply') return resolveFunctionValue(call.arguments[0]);
      if (property === 'call' || property === 'apply') {
        return resolveFunctionValue(receiverNode);
      }
      if (receiverNode.type === 'Identifier') {
        const receiver = bindingId(receiverNode);
        const methods = objectMethodFunctions.get(receiver + '::' + property) || [];
        if (methods.length === 1) return methods[0];
      }
      const ancestors = ancestorsForNode(call);
      let classIdentity = null;
      if (receiverNode.type === 'Identifier') {
        const receiver = bindingId(receiverNode);
        classIdentity = classInstanceSources.get(receiver) || classStaticBindings.get(receiver) || null;
      } else if (receiverNode.type === 'ThisExpression') {
        classIdentity = classContext(ancestors);
      } else if (receiverNode.type === 'Super') {
        const current = classContext(ancestors);
        classIdentity = current ? classParentSources.get(current) || null : null;
      }
      const seen = new Set();
      while (classIdentity && !seen.has(classIdentity)) {
        seen.add(classIdentity);
        const classMethods = classMethodFunctions.get(classIdentity + '::' + property) || [];
        if (classMethods.length === 1) return classMethods[0];
        classIdentity = classParentSources.get(classIdentity) || null;
      }
      return null;
    }
    return null;
  };
  const resolveFunctionReference = reference => {
    if (!reference || reference.type !== 'Identifier') return null;
    const variable = variableForNode.get(reference);
    const direct = variable && functionVariables.get(variable);
    if (direct) return direct;
    const named = functionDeclarationsByName.get(reference.name) || [];
    return named.length === 1 ? named[0] : null;
  };

  // Async generators and custom async-iterator objects expose yielded values
  // as the elements consumed by Array.fromAsync. Keep this deliberately
  // syntactic and conservative: nested functions are not part of the iterator.
  const asyncIterableSources = new Map();
  const yieldedValues = (fn, seen = new Set()) => {
    if (!fn || !fn.generator || seen.has(fn)) return [];
    seen.add(fn);
    const values = [];
    const scan = (node, root = false) => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
      if (!root && isFunction(node)) return;
      if (node.type === 'YieldExpression' && node.argument) {
        if (node.delegate) {
          const asyncIterables = resolveAsyncIterableExpressions(node.argument);
          if (!asyncIterables.length) values.push(node.argument);
          for (const asyncIterable of asyncIterables) {
            if (asyncIterable.collection) {
              const initialValues = asyncIterable.collection.arguments[0];
              if (initialValues) values.push(initialValues);
            } else if (asyncIterable.array) {
              for (const element of asyncIterable.array.elements) {
                if (element) values.push(element.type === 'SpreadElement' ? element.argument : element);
              }
            } else if (asyncIterable.generator) {
              values.push(...yieldedValues(asyncIterable.generator, seen));
            } else if (asyncIterable.classNode) {
              const methods = classAsyncIteratorMethods(asyncIterable.classNode) ||
                classSyncIteratorMethods(asyncIterable.classNode);
              if (methods?.iterator?.generator) {
                values.push(...yieldedValues(methods.iterator, seen));
              } else if (methods?.next) {
                values.push(...asyncIteratorStepValues(methods.next));
              }
            } else if (asyncIterable.iterator?.generator) {
              values.push(...yieldedValues(asyncIterable.iterator, seen));
            } else if (asyncIterable.iterator) {
              values.push(...asyncIteratorResultValues(asyncIterable.iterator));
              if (asyncIterable.iteratorObject &&
                  returnedValues(asyncIterable.iterator).some(returned => returned.type === 'ThisExpression')) {
                const nextMethod = asyncIterable.iteratorObject.properties.find(property =>
                  property.type === 'Property' && propertyKey(property.key, property.computed) === 'next' &&
                  isFunction(property.value))?.value;
                if (nextMethod) values.push(...asyncIteratorStepValues(nextMethod));
              }
            }
          }
        } else values.push(node.argument);
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'range', 'start', 'end'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(child => scan(child));
        else if (value && typeof value.type === 'string') scan(value);
      }
    };
    scan(fn.body, true);
    return values;
  };
  const asyncIteratorMethod = objectExpression => {
    if (!objectExpression || objectExpression.type !== 'ObjectExpression') return null;
    for (const property of objectExpression.properties) {
      if (property.type !== 'Property' || !isFunction(property.value) ||
          !property.computed || property.key.type !== 'MemberExpression' ||
          property.key.object.type !== 'Identifier' || property.key.object.name !== 'Symbol' ||
          property.key.property.type !== 'Identifier' || property.key.property.name !== 'asyncIterator') continue;
      return property.value;
    }
    return null;
  };
  const syncIteratorMethod = objectExpression => {
    if (!objectExpression || objectExpression.type !== 'ObjectExpression') return null;
    for (const property of objectExpression.properties) {
      if (property.type !== 'Property' || !isFunction(property.value) ||
          !property.computed || property.key.type !== 'MemberExpression' ||
          property.key.object.type !== 'Identifier' || property.key.object.name !== 'Symbol' ||
          property.key.property.type !== 'Identifier' || property.key.property.name !== 'iterator') continue;
      return property.value;
    }
    return null;
  };
  const resolveAsyncIterableExpressionsUncached = (expression, seen = new Set()) => {
    if (!expression) return [];
    if (expression.type === 'AwaitExpression') {
      return resolveAsyncIterableExpressions(expression.argument, seen);
    }
    if (expression.type === 'ChainExpression') {
      return resolveAsyncIterableExpressions(expression.expression, seen);
    }
    if (expression.type === 'AssignmentExpression') {
      return resolveAsyncIterableExpressions(expression.right, seen);
    }
    if (expression.type === 'ConditionalExpression') {
      return [
        ...resolveAsyncIterableExpressions(expression.consequent, new Set(seen)),
        ...resolveAsyncIterableExpressions(expression.alternate, new Set(seen))
      ];
    }
    if (expression.type === 'LogicalExpression') {
      return [
        ...resolveAsyncIterableExpressions(expression.left, new Set(seen)),
        ...resolveAsyncIterableExpressions(expression.right, new Set(seen))
      ];
    }
    if (expression.type === 'SequenceExpression') {
      return resolveAsyncIterableExpressions(expression.expressions.at(-1), seen);
    }
    if (expression.type === 'ArrayExpression') {
      return [{array:expression, iteratorKind:'sync'}];
    }
    if (expression.type === 'ObjectExpression') {
      const asyncIterator = asyncIteratorMethod(expression);
      if (asyncIterator) return [{iterator:asyncIterator, iteratorObject:expression, iteratorKind:'async'}];
      const syncIterator = syncIteratorMethod(expression);
      return syncIterator ? [{iterator:syncIterator, iteratorObject:expression, iteratorKind:'sync'}] : [];
    }
    if (expression.type === 'NewExpression') {
      const classNode = classForInstanceExpression(expression);
      if (classNode) return [{classNode}];
      if (expression.callee.type === 'Identifier' && ['Map', 'Set'].includes(expression.callee.name)) {
        return [{collection:expression, collectionKind:expression.callee.name, iteratorKind:'sync'}];
      }
      return [];
    }
    if (expression.type === 'Identifier') {
      const variable = variableForNode.get(expression);
      if (!variable || seen.has(variable)) return [];
      const nextSeen = new Set(seen);
      nextSeen.add(variable);
      const definitions = (variable.defs || []).filter(def =>
        def.type === 'Variable' && def.node?.type === 'VariableDeclarator' && def.node.init);
      if (definitions.length === 1) {
        return resolveAsyncIterableExpressions(definitions[0].node.init, nextSeen);
      }
      return [];
    }
    if (expression.type === 'CallExpression') {
      if (expression.callee.type === 'MemberExpression' &&
          expression.callee.object.type === 'Identifier' &&
          isUnshadowedGlobalIdentifier(expression.callee.object, 'Promise') &&
          propertyName(expression.callee) === 'resolve') {
        return resolveAsyncIterableExpressions(expression.arguments[0], seen);
      }
      const called = resolveCalledFunction(expression);
      if (called?.generator) return [{generator:called, iteratorKind:called.async ? 'async' : 'sync'}];
      if (!called || seen.has(called)) return [];
      const nextSeen = new Set(seen);
      nextSeen.add(called);
      return returnedValues(called).flatMap(returned =>
        resolveAsyncIterableExpressions(returned, nextSeen));
    }
    return [];
  };
  const iterableExpressionCache = new WeakMap();
  const resolveAsyncIterableExpressions = (expression, seen = new Set()) => {
    if (!expression) return [];
    if (seen.size) return resolveAsyncIterableExpressionsUncached(expression, seen);
    if (iterableExpressionCache.has(expression)) return iterableExpressionCache.get(expression);
    const resolved = resolveAsyncIterableExpressionsUncached(expression, new Set());
    iterableExpressionCache.set(expression, resolved);
    return resolved;
  };
  const resolveObjectExpression = expression => {
    if (expression?.type === 'AwaitExpression') return resolveObjectExpression(expression.argument);
    if (expression?.type === 'CallExpression' && expression.callee.type === 'MemberExpression' &&
        isUnshadowedGlobalIdentifier(expression.callee.object, 'Promise') &&
        propertyName(expression.callee) === 'resolve') {
      return resolveObjectExpression(expression.arguments[0]);
    }
    if (expression?.type === 'ObjectExpression') return expression;
    if (expression?.type !== 'Identifier') return null;
    const variable = variableForNode.get(expression);
    const definition = variable?.defs?.find(def => def.type === 'Variable' &&
      def.node?.type === 'VariableDeclarator');
    return definition ? resolveObjectExpression(definition.node.init) : null;
  };
  const classForInstanceExpression = expression => {
    if (expression?.type === 'AwaitExpression') return classForInstanceExpression(expression.argument);
    if (expression?.type === 'NewExpression' && expression.callee.type === 'Identifier') {
      const matches = classDeclarationsByName.get(expression.callee.name) || [];
      return matches.length === 1 ? matches[0] : null;
    }
    if (expression?.type === 'NewExpression' && expression.callee.type === 'ClassExpression') {
      return expression.callee;
    }
    if (expression?.type === 'Identifier') {
      const variable = variableForNode.get(expression);
      const definition = variable?.defs?.find(def => def.type === 'Variable' &&
        def.node?.type === 'VariableDeclarator');
      return definition ? classForInstanceExpression(definition.node.init) : null;
    }
    return null;
  };
  const classIteratorMethods = (classNode, symbolName) => {
    if (!classNode) return null;
    const methods = {iterator:null,next:null,return:null,throw:null};
    const seenClasses = new Set();
    let currentClass = classNode;
    while (currentClass && !seenClasses.has(currentClass)) {
      seenClasses.add(currentClass);
      for (const element of currentClass.body?.body || []) {
        if (element.type !== 'MethodDefinition') continue;
        let key = propertyKey(element.key, element.computed);
        if (element.computed && element.key?.type === 'MemberExpression' &&
            element.key.object.type === 'Identifier' && element.key.object.name === 'Symbol' &&
            element.key.property.type === 'Identifier' && element.key.property.name === symbolName) {
          key = 'Symbol.' + symbolName;
        }
        if (key === 'Symbol.' + symbolName) methods.iterator = element.value;
        else if (['next','return','throw'].includes(key) && !methods[key]) methods[key] = element.value;
      }
      const parentName = currentClass.superClass?.type === 'Identifier' ? currentClass.superClass.name : null;
      const parents = parentName ? classDeclarationsByName.get(parentName) || [] : [];
      currentClass = parents.length === 1 ? parents[0] : null;
    }
    return methods.iterator ? methods : null;
  };
  const classAsyncIteratorMethods = classNode => classIteratorMethods(classNode, 'asyncIterator');
  const classSyncIteratorMethods = classNode => classIteratorMethods(classNode, 'iterator');
  const registerClassAsyncIterator = (classNode, source, origin) => {
    const methods = classAsyncIteratorMethods(classNode);
    if (!methods) return false;
    for (const method of Object.values(methods)) {
      if (method) addEdge('function@' + method.loc.start.line, source,
        'async-iterator-protocol-callback', origin, 'class async iterator protocol method');
    }
    if (methods.iterator?.generator) {
      registerAsyncIteratorValues(methods.iterator, source, origin);
    } else if (methods.next) {
      registerAsyncIteratorValues(methods.next, source, origin, true);
    }
    return true;
  };
  const registerClassSyncIterator = (classNode, source, origin) => {
    const methods = classSyncIteratorMethods(classNode);
    if (!methods) return false;
    for (const method of Object.values(methods)) {
      if (method) addEdge('function@' + method.loc.start.line, source,
        'sync-iterator-protocol-callback', origin, 'class sync iterator protocol method');
    }
    if (methods.iterator?.generator) {
      registerAsyncIteratorValues(methods.iterator, source, origin);
    } else if (methods.next) {
      registerAsyncIteratorValues(methods.next, source, origin, true);
    }
    return true;
  };
  const asyncIteratorStepValues = nextMethod => {
    const values = [];
    for (const step of returnedValues(nextMethod)) {
      const stepObject = resolveObjectExpression(step);
      if (!stepObject) continue;
      for (const resultProperty of stepObject.properties) {
        if (resultProperty.type === 'Property' &&
            propertyKey(resultProperty.key, resultProperty.computed) === 'value') {
          values.push(resultProperty.value);
        }
      }
    }
    return values;
  };
  const asyncIteratorResultValues = iteratorMethod => {
    const values = [];
    for (const returned of returnedValues(iteratorMethod)) {
      const iteratorObject = resolveObjectExpression(returned);
      if (!iteratorObject) continue;
      for (const property of iteratorObject.properties) {
        if (property.type === 'Property' && propertyKey(property.key, property.computed) === 'next' &&
            isFunction(property.value)) values.push(...asyncIteratorStepValues(property.value));
      }
    }
    return values;
  };
  const registerAsyncIteratorValues = (fn, source, origin, directNextMethod = false, iteratorObject = null) => {
    const values = fn?.generator ? yieldedValues(fn) :
      directNextMethod ? asyncIteratorStepValues(fn) : asyncIteratorResultValues(fn);
    if (!fn?.generator && !directNextMethod && iteratorObject &&
        returnedValues(fn).some(returned => returned.type === 'ThisExpression')) {
      const nextMethod = iteratorObject.properties.find(property =>
        property.type === 'Property' && propertyKey(property.key, property.computed) === 'next' &&
        isFunction(property.value))?.value;
      if (nextMethod) values.push(...asyncIteratorStepValues(nextMethod));
    }
    if (!fn?.generator) {
      for (const returned of returnedValues(fn)) {
        const iteratorObject = resolveObjectExpression(returned);
        if (iteratorObject) {
          addContainedReferences(iteratorObject, source, 'async-iterator-protocol', origin);
          addObjectPropertySlots(iteratorObject, source);
        }
      }
    }
    for (const value of values) {
      let stored = null, objectValue = false;
      if (value.type === 'Identifier') {
        const storedFunction = functionVariables.get(variableForNode.get(value));
        stored = storedFunction ? 'function@' + storedFunction.loc.start.line : bindingId(value);
        if (storedFunction) addEdge('function@' + storedFunction.loc.start.line, stored,
          'function-variable-identity', origin, 'async iterator yielded function');
        else objectValue = true;
      } else if (isFunction(value)) {
        stored = 'function@' + value.loc.start.line;
      } else {
        stored = 'async-yield-value@' + value.loc.start.line + ':' + value.loc.start.column;
        addContainedReferences(value, stored, 'async-generator-yield', origin);
        if (['ObjectExpression', 'ArrayExpression'].includes(value.type)) addObjectPropertySlots(value, stored);
        objectValue = true;
      }
      if (!stored) continue;
      addEdge(stored, source, 'async-generator-yield', origin, 'yielded value');
      containerWrites.push({container:source,key:null,stored,node:origin,objectValue});
    }
  };

  // Lexical captures are function-to-outer-binding edges even when the function
  // is registered or invoked later by a runtime outside this source file.
  for (const scope of manager.scopes) {
    if (scope.type !== 'function') continue;
    for (const reference of scope.references || []) {
      if (!reference.resolved || reference.resolved.scope === scope) continue;
      const captured = reference.resolved.identifiers && reference.resolved.identifiers[0];
      const capturedId = captured ? bindingId(captured) : reference.resolved.name;
      const closureId = 'closure@' + (scope.block && scope.block.loc ? scope.block.loc.start.line : 0);
      add('closures', 'captured-outer-binding', scope.block || ast,
        reference.resolved.name + ' captured by nested function');
      addEdge(capturedId, closureId, 'closure-capture', scope.block || ast, reference.resolved.name);
    }
  }

  const callbackSchedulers = new Set([
    'setTimeout', 'setInterval', 'queueMicrotask',
    'then', 'catch', 'finally', 'addEventListener', 'removeListener',
    'addListener', 'on', 'once', 'subscribe', 'observe', 'watch',
    'requestAnimationFrame', 'requestIdleCallback', 'addEventListener', 'addListener', 'subscribe', 'observe', 'watch'
  ]);
  const asyncSchedulers = new Set([
    'setTimeout', 'setInterval', 'queueMicrotask',
    'then', 'catch', 'finally', 'requestAnimationFrame',
    'requestIdleCallback', 'postMessage', 'sendMessage'
  ]);
  const isNativeTaskSchedulerCall = node => {
    if (node?.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression' ||
        propertyName(node.callee) !== 'postTask') return false;
    const receiver = node.callee.object;
    if (receiver?.type === 'Identifier' && receiver.name === 'scheduler') {
      return !declaredNames.has('scheduler');
    }
    if (receiver?.type === 'MemberExpression' && propertyName(receiver) === 'scheduler' &&
        receiver.object?.type === 'Identifier' &&
        ['globalThis', 'window', 'self'].includes(receiver.object.name)) {
      return !declaredNames.has(receiver.object.name);
    }
    return false;
  };
  const isNativeSetImmediateCall = node =>
    node?.type === 'CallExpression' && node.callee?.type === 'Identifier' &&
    node.callee.name === 'setImmediate' && !declaredNames.has('setImmediate');
  const isNativeProcessNextTickCall = node => {
    if (node?.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression' ||
        propertyName(node.callee) !== 'nextTick') return false;
    const receiver = node.callee.object;
    if (receiver?.type === 'Identifier' && receiver.name === 'process') {
      return !declaredNames.has('process');
    }
    if (receiver?.type === 'MemberExpression' && propertyName(receiver) === 'process' &&
        receiver.object?.type === 'Identifier' && receiver.object.name === 'globalThis') {
      return !declaredNames.has(receiver.object.name);
    }
    return false;
  };
  const reflectiveMethods = new Set([
    'get', 'set', 'has', 'ownKeys', 'getOwnPropertyDescriptor',
    'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getOwnPropertySymbols',
    'keys', 'values', 'entries', 'assign', 'defineProperty', 'defineProperties',
    'preventExtensions', 'seal', 'freeze'
  ]);
  const dispatchMethods = new Set([
    'emit', 'dispatch', 'dispatchEvent', 'sendMessage', 'postMessage',
    'notify', 'publish', 'invoke', 'execute', 'callHandler', 'handleEvent'
  ]);
  const containerMethods = new Set(['set', 'add', 'put', 'push', 'unshift', 'splice', 'fill']);
  const containerReadMethods = new Set(['get', 'pop', 'shift', 'at', 'find', 'findLast', 'splice']);
  const containerCopyMethods = new Set(['slice', 'filter', 'toReversed', 'toSorted', 'toSpliced']);
  const callbackIterationMethods = new Set(['map', 'flatMap', 'filter', 'find', 'findLast', 'findIndex', 'findLastIndex', 'forEach', 'some', 'every', 'reduce', 'reduceRight', 'sort', 'toSorted']);
  const weakRefSources = new Map();
  const finalizationRegistryCallbacks = new Map();

  if (activeVisitProfile) activeVisitProfile.nextTraversalLabel = 'async-iterable-source-registration';
  visit(ast, (node, parent, ancestors) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      const assigned = bindingId(node.id);
      if (node.init?.type === 'CallExpression' && node.init.callee.type === 'MemberExpression' &&
          node.init.callee.computed && node.init.callee.property.type === 'MemberExpression' &&
          node.init.callee.property.object.type === 'Identifier' && node.init.callee.property.object.name === 'Symbol' &&
          node.init.callee.property.property.type === 'Identifier' && node.init.callee.property.property.name === 'asyncIterator' &&
          node.init.callee.object.type === 'Identifier') {
        const source = asyncIterableSources.get(bindingId(node.init.callee.object));
        if (source) asyncIteratorInstanceSources.set(assigned, source);
      }
      if (node.init?.type === 'Identifier') {
        const iterableSource = asyncIterableSources.get(bindingId(node.init));
        if (iterableSource) asyncIterableSources.set(assigned, iterableSource);
        const iteratorSource = asyncIteratorInstanceSources.get(bindingId(node.init));
        if (iteratorSource) asyncIteratorInstanceSources.set(assigned, iteratorSource);
      }
      const iteratorClass = classForInstanceExpression(node.init);
      const classIterator = iteratorClass && classAsyncIteratorMethods(iteratorClass);
      if (classIterator) {
        const returnsThis = returnedValues(classIterator.iterator).some(value => value.type === 'ThisExpression');
        if (returnsThis) {
          // The class itself is the iterator (Symbol.asyncIterator returns this).
          // The iterable registration below owns its yielded values; retain only
          // the iterator-instance alias needed for explicit next() calls.
          asyncIteratorInstanceSources.set(assigned, assigned);
        }
      }
      const asyncIterables = resolveAsyncIterableExpressions(node.init);
      if (asyncIterables.length) {
        const source = assigned || ('iterable-source@' + node.init.loc.start.line + ':' + node.init.loc.start.column);
        asyncIterableSources.set(assigned, source);
        for (const asyncIterable of asyncIterables) {
          if (asyncIterable.collection) {
            if (asyncIterable.collectionKind === 'Map') mapContainers.add(assigned);
            else if (asyncIterable.collectionKind === 'Set') setContainers.add(assigned);
            if (asyncIterable.collection.arguments[0]) {
              addContainedReferences(asyncIterable.collection.arguments[0], source, 'iterable-collection-source', node.init);
              addObjectPropertySlots(asyncIterable.collection.arguments[0], source);
            }
          } else if (asyncIterable.array) {
            const containedStarted = startTraversalMetric();
            addContainedReferences(asyncIterable.array, source, 'array-from-source', node.init);
            finishTraversalMetric('addContainedReferences(array)', containedStarted, asyncIterable.array);
            const slotsStarted = startTraversalMetric();
            addObjectPropertySlots(asyncIterable.array, source);
            finishTraversalMetric('addObjectPropertySlots(array)', slotsStarted, asyncIterable.array);
          } else if (asyncIterable.generator) {
            registerAsyncIteratorValues(asyncIterable.generator, source, node.init);
          } else if (asyncIterable.classNode) {
            if (!registerClassAsyncIterator(asyncIterable.classNode, source, node.init)) {
              registerClassSyncIterator(asyncIterable.classNode, source, node.init);
            }
          } else {
            registerAsyncIteratorValues(asyncIterable.iterator, source, node.init, false, asyncIterable.iteratorObject);
          }
        }
      }
    }
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
        node.init?.type === 'Identifier') {
      const source = weakRefSources.get(bindingId(node.init));
      if (source) weakRefSources.set(bindingId(node.id), source);
    }
    if (node.type === 'NewExpression' && node.callee.type === 'Identifier' &&
        node.callee.name === 'WeakRef' && node.arguments[0]) {
      const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
        ? bindingId(parent.id) : null;
      if (assigned) {
        weakRefSources.set(assigned, node.arguments[0]);
        addContainedReferences(node.arguments[0], assigned, 'weakref-store', node);
      }
    }
    if (node.type === 'NewExpression' && node.callee.type === 'Identifier' &&
        node.callee.name === 'FinalizationRegistry' && node.arguments[0]) {
      const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
        ? bindingId(parent.id) : null;
      if (assigned) {
        const callback = isFunction(node.arguments[0]) ? node.arguments[0] :
          node.arguments[0].type === 'Identifier' ? resolveFunctionValue(node.arguments[0]) : null;
        if (callback) finalizationRegistryCallbacks.set(assigned, callback);
        addContainedReferences(node.arguments[0], assigned, 'finalization-registry-callback', node);
      }
    }
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      const declaration = [...ancestors].reverse().find(item =>
        item.type === 'VariableDeclarator' && item.id.type === 'Identifier');
      const className = node.id?.name || declaration?.id.name;
      if (className) {
        const staticIdentity = 'class-static@' + className;
        if (node.id) linkObjectAlias(bindingId(node.id), staticIdentity);
        if (node.superClass?.type === 'Identifier') {
          propertyCopies.push({target:'class-instance@' + className,source:'class-instance@' + node.superClass.name,prefix:''});
          propertyCopies.push({target:staticIdentity,source:'class-static@' + node.superClass.name,prefix:''});
        }
        for (const element of node.body.body) {
          const identity = element.static ? staticIdentity : 'class-instance@' + className;
          if (element.type === 'MethodDefinition') {
            const property = propertyKey(element.key, element.computed);
            const stored = 'function@' + element.value.loc.start.line;
            propertyWrites.push({object:identity,property,stored});
            addEdge(stored, propertySlot(identity, property === null ? '[dynamic]' : property),
              'class-method-store', element, className + '.' + (property || '[computed]'));
          } else if (element.type === 'PropertyDefinition' && element.value) {
            const property = propertyKey(element.key, element.computed);
            const slot = propertySlot(identity, property === null ? '[dynamic]' : property);
            const before = flowEdges.length;
            addContainedReferences(element.value, slot, 'class-field-store', element);
            for (const edge of flowEdges.slice(before)) propertyWrites.push({object:identity,property,stored:edge.from});
          }
        }
      }
    }

    if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      const name = calleeName(node.callee);
      const receiver = node.callee && node.callee.type === 'MemberExpression'
        ? node.callee.object : null;
      const receiverName = receiver && receiver.type === 'Identifier' ? receiver.name : null;
      if (node.type === 'NewExpression' && node.callee.type === 'Identifier' &&
          parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') {
        const target = bindingId(parent.id), source = 'class-instance@' + node.callee.name;
        propertyCopies.push({target,source,prefix:''});
        addEdge(source,target,'class-instance-construction',node,node.callee.name);
      }

      // Callback values are treated as first-class reachability edges, not as
      // ordinary arguments whose target must be synchronously called.
      for (let index = 0; index < node.arguments.length; index++) {
        const argument = node.arguments[index];
        if (isFunction(argument)) {
          const scheduler = callbackSchedulers.has(name) || isNativeTaskSchedulerCall(node) || isNativeSetImmediateCall(node) || isNativeProcessNextTickCall(node) || name === 'addListener' ||
            (name === 'addEventListener' && index === 1);
          if (scheduler) {
            add('callbacks', 'callback-registration', argument,
              (name || 'call') + ' argument[' + index + ']');
            addEdge('function@' + argument.loc.start.line,
              'scheduler@' + node.loc.start.line, 'callback-registration', argument, name || 'call');
          }
        }
        if (argument.type === 'Identifier' && functionVariables.has(variableForNode.get(argument))) {
          if (callbackSchedulers.has(name) || isNativeTaskSchedulerCall(node) || isNativeSetImmediateCall(node) || isNativeProcessNextTickCall(node)) {
            add('callbacks', 'function-reference-registration',
              argument, (name || 'call') + ' argument[' + index + ']');
            addEdge(bindingId(argument), 'scheduler@' + node.loc.start.line,
              'callback-reference', argument, name || 'call');
          }
        }
      }

      if (asyncSchedulers.has(name) || isNativeTaskSchedulerCall(node) || isNativeSetImmediateCall(node) || isNativeProcessNextTickCall(node)) add('asynchronous-scheduling', 'scheduler-call', node,
        (receiverName ? receiverName + '.' : '') + name);

      if (node.type === 'NewExpression' && name === 'Proxy') {
        add('proxies', 'proxy-construction', node, 'Proxy target and handler can mediate property access');
        const assigned = parent && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        for (const argument of node.arguments.slice(0, 2)) {
          if (argument.type === 'Identifier') addEdge(bindingId(argument), assigned,
            'proxy-target-or-handler', node, argument.name);
        }
      }

      if (node.type === 'CallExpression' && name === 'Proxy') {
        add('proxies', 'proxy-factory-call', node, 'Proxy invoked without new');
      }

      if (node.type === 'CallExpression' && name === 'setPrototypeOf') {
        if (receiverName === 'Object' || receiverName === 'Reflect') {
          add('prototype-mutation', 'prototype-set', node, receiverName + '.setPrototypeOf');
          const target = node.arguments[0]?.type === 'Identifier' ? bindingId(node.arguments[0]) : null;
          const source = prototypeSource(node.arguments[1]);
          if (target && source) {
            addEdge(source, target, 'prototype-inheritance', node, receiverName + '.setPrototypeOf');
            propertyCopies.push({target,source,prefix:''});
          }
        }
      }
      if (node.type === 'CallExpression' && name === 'create' && receiverName === 'Object') {
        add('prototype-mutation', 'prototype-derived-object', node, 'Object.create prototype inheritance');
        const target = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        const source = prototypeSource(node.arguments[0]);
        if (target && source) {
          addEdge(source, target, 'prototype-derived-property-source', node, 'Object.create');
          propertyCopies.push({target,source,prefix:''});
        }
      }
      if (node.type === 'CallExpression' && name === 'getPrototypeOf' &&
          (receiverName === 'Object' || receiverName === 'Reflect')) {
        add('prototype-mutation', 'prototype-inspection', node, receiverName + '.getPrototypeOf');
      }

      if (node.type === 'CallExpression' && name && reflectiveMethods.has(name) &&
          (receiverName === 'Object' || receiverName === 'Reflect')) {
        add('reflection', 'reflective-api', node, receiverName + '.' + name);
      }
      if (node.type === 'CallExpression' && name === 'get' && receiverName === 'Reflect') {
        add('reflection', 'reflective-property-read', node, 'Reflect.get target/key');
        const target = node.arguments[0]?.type === 'Identifier' ? bindingId(node.arguments[0]) : null;
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (target) propertyReads.push({object:target,property:literalKey(node.arguments[1]),assigned,node});
      }
      if (node.type === 'CallExpression' && name === 'set' && receiverName === 'Reflect') {
        add('mutation', 'reflective-property-write', node, 'Reflect.set target/key/value');
      }

      if (node.type === 'CallExpression' && dispatchMethods.has(name)) {
        add('custom-runtime-dispatch', 'dispatch-call', node,
          (receiverName ? receiverName + '.' : '') + name);
      }

      if (node.type === 'CallExpression' && containerMethods.has(name) &&
          receiverName && !['Object', 'Reflect', 'Array'].includes(receiverName)) {
        add('container-storage', 'container-write', node, receiverName + '.' + name);
        const container = bindingId(receiver);
        const values = name === 'set' ? node.arguments.slice(1, 2) :
          name === 'splice' ? node.arguments.slice(2) :
          name === 'fill' ? node.arguments.slice(0, 1) : node.arguments;
        const key = name === 'set' ? literalKey(node.arguments[0]) : null;
        for (const value of values) {
          const storedFunction = value.type === 'Identifier'
            ? functionVariables.get(variableForNode.get(value)) : null;
          const isStoredCallback = isFunction(value) || !!storedFunction;
          const stored = value.type === 'Identifier' ? bindingId(value) :
            isFunction(value) ? 'function@' + value.loc.start.line :
            value.type === 'MemberExpression'
              ? 'container-value@' + value.loc.start.line + ':' + value.loc.start.column : null;
          if (stored) {
            if (storedFunction) addEdge('function@' + storedFunction.loc.start.line, stored,
              'function-variable-identity', node, name);
            addEdge(stored, container, isStoredCallback ? 'container-store-callback' : 'container-store', node, name);
            containerWrites.push({container, key, stored, node, objectValue: value.type === 'Identifier' && !storedFunction, callbackFunction:storedFunction || null});
          } else if (['ObjectExpression', 'ArrayExpression'].includes(value.type)) {
            const identity = 'aggregate@' + value.loc.start.line + ':' + value.loc.start.column;
            const before = flowEdges.length;
            addContainedReferences(value, container, 'container-store', node);
            for (const edge of flowEdges.slice(before)) containerWrites.push({container, key, stored:edge.from, node});
            addEdge(identity, container, 'container-store-aggregate', node, name);
            addContainedReferences(value, identity, 'container-store', node);
            addObjectPropertySlots(value, identity);
            containerWrites.push({container, key, stored:identity, node, objectValue:true});
          } else if (value.type === 'CallExpression' || value.type === 'AwaitExpression' ||
                     value.type === 'YieldExpression' || value.type === 'ChainExpression') {
            const identity = 'container-expression@' + value.loc.start.line + ':' + value.loc.start.column;
            addContainedReferences(value, identity, 'container-store-expression', node);
            containerWrites.push({container, key, stored:identity, node, objectValue:true});
          }
        }
      }
      if (node.type === 'CallExpression' && name === 'set' &&
          receiver?.type === 'Identifier' && mapContainers.has(bindingId(receiver)) &&
          node.arguments[0]) {
        const keyValue = node.arguments[0];
        let storedKey = null;
        if (keyValue.type === 'Identifier') {
          const keyFunction = functionVariables.get(variableForNode.get(keyValue));
          storedKey = keyFunction ? 'function@' + keyFunction.loc.start.line : bindingId(keyValue);
        } else if (isFunction(keyValue)) {
          storedKey = 'function@' + keyValue.loc.start.line;
        } else if (['ObjectExpression', 'ArrayExpression'].includes(keyValue.type)) {
          storedKey = 'map-key-aggregate@' + keyValue.loc.start.line + ':' + keyValue.loc.start.column;
          addContainedReferences(keyValue, storedKey, 'map-key-store', node);
          addObjectPropertySlots(keyValue, storedKey);
        } else if (keyValue.type === 'MemberExpression') {
          storedKey = 'map-key-value@' + keyValue.loc.start.line + ':' + keyValue.loc.start.column;
          const reference = memberReference(keyValue);
          if (reference) propertyReads.push({object:reference.object,property:reference.property,assigned:storedKey,node:keyValue});
        } else if (keyValue.type === 'CallExpression' || keyValue.type === 'AwaitExpression') {
          storedKey = 'map-key-expression@' + keyValue.loc.start.line + ':' + keyValue.loc.start.column;
          addContainedReferences(keyValue, storedKey, 'map-key-store', node);
        }
        if (storedKey) mapKeyWrites.push({
          container:bindingId(receiver),stored:storedKey,
          objectValue:!String(storedKey).startsWith('function@'),node
        });
      }

      if (node.type === 'CallExpression' && name === 'register' &&
          receiver?.type === 'Identifier') {
        const callback = finalizationRegistryCallbacks.get(bindingId(receiver));
        const holdings = node.arguments[1];
        const parameterNode = callback?.params?.[0];
        const parameter = parameterNode?.type === 'AssignmentPattern' ? parameterNode.left : parameterNode;
        if (callback && holdings && parameter?.type === 'Identifier') {
          if (holdings.type === 'Identifier') {
            const holdingsFunction = functionVariables.get(variableForNode.get(holdings));
            if (holdingsFunction) {
              addEdge('function@' + holdingsFunction.loc.start.line, bindingId(parameter),
                'finalization-holdings-callback', node);
            } else {
              addEdge(bindingId(holdings), bindingId(parameter),
                'finalization-holdings-value', node);
            }
          } else {
            addContainedReferences(holdings, bindingId(parameter),
              'finalization-holdings', node);
          }
        } else if (callback && holdings &&
            (parameter?.type === 'ObjectPattern' || parameter?.type === 'ArrayPattern')) {
          let holdingsIdentity = holdings.type === 'Identifier' ? bindingId(holdings) : null;
          if (!holdingsIdentity && ['ObjectExpression', 'ArrayExpression'].includes(holdings.type)) {
            holdingsIdentity = 'finalization-holdings@' + holdings.loc.start.line + ':' + holdings.loc.start.column;
            addContainedReferences(holdings, holdingsIdentity, 'finalization-holdings', node);
            addObjectPropertySlots(holdings, holdingsIdentity);
          }
          if (holdingsIdentity) addDestructuredPropertyReads(parameter, holdingsIdentity);
        }
      }

      if (node.type === 'CallExpression' && name === 'deref' &&
          receiver?.type === 'Identifier') {
        const source = weakRefSources.get(bindingId(receiver));
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (source && assigned) {
          addContainedReferences(source, assigned, 'weakref-deref', node);
          if (source.type === 'Identifier') linkObjectAlias(assigned, bindingId(source));
        }
      }

      if (node.type === 'CallExpression' && containerReadMethods.has(name) && receiverName &&
          !['Object', 'Reflect'].includes(receiverName)) {
        const invoked = parent?.type === 'CallExpression' && parent.callee === node;
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : invoked ? 'callback-invocation@' + parent.loc.start.line : null;
        addEdge(bindingId(receiver), assigned, 'container-read', node, receiverName + '.' + name);
        containerReads.push({
          container:bindingId(receiver),
          key:name === 'get' || name === 'at' ? literalKey(node.arguments[0]) : null,
          assigned,node,invoked
        });
      }
      if (node.type === 'CallExpression' && ['values', 'entries', 'keys'].includes(name) &&
          receiverName && !['Object', 'Reflect'].includes(receiverName)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (assigned) {
          const container = bindingId(receiver);
          const keys = name === 'keys' && mapContainers.has(container);
          const setKeysAreValues = name === 'keys' && setContainers.has(container);
          iteratorSources.set(assigned, {
            container, entries:name === 'entries', keys,
            values:name === 'values' || setKeysAreValues
          });
        }
      }
      if (node.type === 'CallExpression' && name === 'next' && receiverName) {
        const iterator = iteratorSources.get(bindingId(receiver));
        const asyncSource = asyncIteratorInstanceSources.get(bindingId(receiver));
        const declaration = [...ancestors].reverse().find(item => item.type === 'VariableDeclarator' &&
          item.id.type === 'Identifier' && item.init &&
          (item.init === node || (item.init.type === 'AwaitExpression' && item.init.argument === node)));
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : declaration ? bindingId(declaration.id) : null;
        if (iterator && assigned) iteratorNextRequests.push({iterator,assigned,node});
        if (asyncSource && assigned) asyncIteratorNextRequests.push({source:asyncSource,assigned,node});
      }
      if (node.type === 'CallExpression' && containerCopyMethods.has(name) && receiverName &&
          !['Object', 'Reflect'].includes(receiverName)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (assigned) containerCopies.push({source:bindingId(receiver),target:assigned,node});
      }
      if (node.type === 'CallExpression' && name === 'concat' && receiverName &&
          !['Object', 'Reflect'].includes(receiverName)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (assigned) {
          containerCopies.push({source:bindingId(receiver),target:assigned,node});
          for (const argument of node.arguments) {
            if (argument.type === 'Identifier') {
              containerCopies.push({source:bindingId(argument),target:assigned,node});
            } else if (argument.type === 'ArrayExpression') {
              const source = 'array-concat-literal@' + argument.loc.start.line + ':' + argument.loc.start.column;
              addObjectPropertySlots(argument, source);
              containerCopies.push({source,target:assigned,node});
            }
          }
        }
      }
      if (node.type === 'CallExpression' && callbackIterationMethods.has(name)) {
        let source = receiverName && !['Object', 'Reflect'].includes(receiverName)
          ? bindingId(receiver) : null;
        let includeObjectValues = false, entries = false;
        if (!source && receiver?.type === 'CallExpression' &&
            receiver.callee.type === 'MemberExpression' &&
            receiver.callee.object.type === 'Identifier' && receiver.callee.object.name === 'Object' &&
            ['values', 'entries'].includes(propertyKey(receiver.callee.property, receiver.callee.computed)) &&
            receiver.arguments[0]?.type === 'Identifier') {
          const collectionMethod = propertyKey(receiver.callee.property, receiver.callee.computed);
          source = bindingId(receiver.arguments[0]);
          includeObjectValues = true;
          entries = collectionMethod === 'entries';
        }
        const callbackArgument = node.arguments[0];
        const callback = isFunction(callbackArgument) ? callbackArgument :
          callbackArgument?.type === 'Identifier'
            ? resolveFunctionReference(callbackArgument) : null;
        const parameterIndexes = name === 'sort' || name === 'toSorted' ? [0, 1] :
          [name === 'reduce' || name === 'reduceRight' ? 1 : 0];
        for (const parameterIndex of parameterIndexes) {
          const parameterNode = callback?.params?.[parameterIndex];
          const parameter = parameterNode?.type === 'AssignmentPattern' ? parameterNode.left : parameterNode;
          if (source && ['Identifier', 'ObjectPattern', 'ArrayPattern'].includes(parameter?.type)) {
            callbackIterationRequests.push({
              source,parameter:parameter.type === 'Identifier' ? bindingId(parameter) : null,
              parameterPattern:parameter,includeObjectValues,entries,node,method:name
            });
          }
        }
        if (name === 'forEach' && source &&
            (mapContainers.has(source) || setContainers.has(source))) {
          const keyParameterNode = callback?.params?.[1];
          const keyParameter = keyParameterNode?.type === 'AssignmentPattern' ? keyParameterNode.left : keyParameterNode;
          if (['Identifier', 'ObjectPattern', 'ArrayPattern'].includes(keyParameter?.type)) {
            callbackIterationRequests.push({
              source,parameter:keyParameter.type === 'Identifier' ? bindingId(keyParameter) : null,
              parameterPattern:keyParameter,includeObjectValues,entries:false,node,method:name,
              role:mapContainers.has(source) ? 'map-key' : 'set-second'
            });
          }
        }
      }
      if (node.type === 'CallExpression' && receiverName === 'Array' && ['from', 'fromAsync'].includes(name)) {
        let assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (!assigned && name === 'fromAsync' && parent?.type === 'AwaitExpression') {
          const declaration = [...ancestors].reverse().find(item =>
            item.type === 'VariableDeclarator' && item.id.type === 'Identifier' && item.init === parent);
          if (declaration) assigned = bindingId(declaration.id);
        }
        const method = name === 'fromAsync' ? 'Array.fromAsync' : 'Array.from';
        const iterable = node.arguments[0];
        const mapperArgument = node.arguments[1];
        const mapper = isFunction(mapperArgument) ? mapperArgument :
          mapperArgument?.type === 'Identifier'
            ? resolveFunctionReference(mapperArgument) : null;
        let source = null, includeObjectValues = false, entries = false, role = null;
        const resolvedIterables = resolveAsyncIterableExpressions(iterable);
        const compatibleIterables = name === 'from' ? resolvedIterables.flatMap(candidate => {
          if (candidate.iteratorKind === 'async') {
            const syncIterator = candidate.iteratorObject && syncIteratorMethod(candidate.iteratorObject);
            return syncIterator ? [{...candidate, iterator:syncIterator, iteratorKind:'sync'}] : [];
          }
          if (candidate.classNode && !classSyncIteratorMethods(candidate.classNode)) return [];
          return [candidate];
        }) : resolvedIterables;
        if (compatibleIterables.length) {
          source = iterable?.type === 'Identifier'
            ? asyncIterableSources.get(bindingId(iterable)) || bindingId(iterable)
            : 'iterable-source@' + iterable.loc.start.line + ':' + iterable.loc.start.column;
          for (const iterableCandidate of compatibleIterables) {
            if (iterableCandidate.collection) {
              if (iterableCandidate.collectionKind === 'Map') {
                entries = true;
                includeObjectValues = true;
                mapContainers.add(source);
              } else if (iterableCandidate.collectionKind === 'Set') {
                setContainers.add(source);
              }
              if (iterableCandidate.collection.arguments[0]) {
                addContainedReferences(iterableCandidate.collection.arguments[0], source, 'iterable-collection-source', node);
                addObjectPropertySlots(iterableCandidate.collection.arguments[0], source);
              }
            } else if (iterableCandidate.array) {
              addContainedReferences(iterableCandidate.array, source, 'array-from-source', node);
              addObjectPropertySlots(iterableCandidate.array, source);
            } else if (iterableCandidate.generator) registerAsyncIteratorValues(iterableCandidate.generator, source, iterable);
            else if (iterableCandidate.classNode) {
              if (name === 'from') registerClassSyncIterator(iterableCandidate.classNode, source, iterable);
              else if (!registerClassAsyncIterator(iterableCandidate.classNode, source, iterable)) {
                registerClassSyncIterator(iterableCandidate.classNode, source, iterable);
              }
            } else registerAsyncIteratorValues(iterableCandidate.iterator, source, iterable, false, iterableCandidate.iteratorObject);
          }
        } else if (iterable?.type === 'Identifier') {
          const asyncSource = asyncIterableSources.get(bindingId(iterable));
          if (asyncSource && name !== 'from') source = asyncSource;
          else if (asyncSource && name === 'from') source = null;
          else {
            const iterator = iteratorSources.get(bindingId(iterable));
            if (iterator?.entries) source = null;
            else if (iterator) {
              source = iterator.container;
              if (iterator.keys && mapContainers.has(source)) role = 'map-key';
            } else source = bindingId(iterable);
          }
        } else if (classForInstanceExpression(iterable)) {
          const classNode = classForInstanceExpression(iterable);
          const candidateSource = 'iterable-source@' + iterable.loc.start.line + ':' + iterable.loc.start.column;
          const registered = name === 'from'
            ? registerClassSyncIterator(classNode, candidateSource, iterable)
            : registerClassAsyncIterator(classNode, candidateSource, iterable) ||
              registerClassSyncIterator(classNode, candidateSource, iterable);
          if (registered) source = candidateSource;
        } else if (iterable?.type === 'ObjectExpression') {
          const iterator = name === 'from'
            ? syncIteratorMethod(iterable)
            : asyncIteratorMethod(iterable) || syncIteratorMethod(iterable);
          if (iterator) {
            source = 'iterable-source@' + iterable.loc.start.line + ':' + iterable.loc.start.column;
            registerAsyncIteratorValues(iterator, source, iterable, false, iterable);
          }
        } else if (iterable?.type === 'ArrayExpression') {
          source = 'array-from-source@' + iterable.loc.start.line + ':' + iterable.loc.start.column;
          addContainedReferences(iterable, source, 'array-from-source', node);
          addObjectPropertySlots(iterable, source);
        } else if (iterable?.type === 'CallExpression' &&
            iterable.callee.type === 'MemberExpression' &&
            iterable.callee.object.type === 'Identifier' && iterable.callee.object.name === 'Object' &&
            ['values', 'entries'].includes(propertyKey(iterable.callee.property, iterable.callee.computed)) &&
            iterable.arguments[0]?.type === 'Identifier') {
          const collectionMethod = propertyKey(iterable.callee.property, iterable.callee.computed);
          source = bindingId(iterable.arguments[0]);
          includeObjectValues = true;
          entries = collectionMethod === 'entries';
        } else if (iterable?.type === 'CallExpression' &&
            iterable.callee.type === 'MemberExpression' &&
            iterable.callee.object.type === 'Identifier') {
          const collectionMethod = propertyKey(iterable.callee.property, iterable.callee.computed);
          const container = bindingId(iterable.callee.object);
          if (collectionMethod === 'values') source = container;
          else if (collectionMethod === 'keys' && mapContainers.has(container)) {
            source = container; role = 'map-key';
          }
        }
        if (mapper && source) {
          const parameterNode = mapper.params?.[0];
          const parameter = parameterNode?.type === 'AssignmentPattern' ? parameterNode.left : parameterNode;
          if (['Identifier', 'ObjectPattern', 'ArrayPattern'].includes(parameter?.type)) {
            callbackIterationRequests.push({
              source,parameter:parameter.type === 'Identifier' ? bindingId(parameter) : null,
              parameterPattern:parameter,includeObjectValues,entries,node,method,role
            });
          }
        }
        if (assigned && mapper && source) {
          const returns = mapper.body.type === 'BlockStatement'
            ? returnedValues(mapper) : [mapper.body];
          for (const returned of returns) {
            let stored = null, objectValue = false;
            if (returned.type === 'Identifier') {
              const returnedFunction = functionVariables.get(variableForNode.get(returned));
              stored = bindingId(returned);
              if (returnedFunction) addEdge('function@' + returnedFunction.loc.start.line, stored,
                'function-variable-identity', node, method);
              else objectValue = true;
            } else if (isFunction(returned)) {
              stored = 'function@' + returned.loc.start.line;
            } else if (returned.type === 'MemberExpression') {
              const reference = memberReference(returned);
              if (reference) {
                stored = 'array-from-value@' + returned.loc.start.line + ':' + returned.loc.start.column;
                propertyReads.push({object:reference.object,property:reference.property,assigned:stored,node:returned});
              }
            } else if (['ObjectExpression', 'ArrayExpression'].includes(returned.type)) {
              stored = 'array-from-aggregate@' + returned.loc.start.line + ':' + returned.loc.start.column;
              addContainedReferences(returned, stored, 'array-from-return', node);
              addObjectPropertySlots(returned, stored);
              objectValue = true;
            } else if (returned.type === 'CallExpression' || returned.type === 'AwaitExpression') {
              stored = 'array-from-expression@' + returned.loc.start.line + ':' + returned.loc.start.column;
              addContainedReferences(returned, stored, 'array-from-return', node);
              objectValue = true;
            }
            if (stored) {
              addEdge(stored, assigned, 'array-from-result', node, method);
              containerWrites.push({container:assigned,key:null,stored,node,objectValue});
            }
          }
        } else if (assigned && source && !mapper) {
          containerCopies.push({source,target:assigned,node});
        }
      }
      if (node.type === 'CallExpression' && name === 'groupBy' &&
          ['Map', 'Object'].includes(receiverName)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        const iterable = node.arguments[0];
        const mapperArgument = node.arguments[1];
        const mapper = isFunction(mapperArgument) ? mapperArgument :
          mapperArgument?.type === 'Identifier'
            ? resolveFunctionReference(mapperArgument) : null;
        let source = null, includeObjectValues = false, entries = false;
        if (iterable?.type === 'Identifier') {
          const iterator = iteratorSources.get(bindingId(iterable));
          source = iterator?.container || bindingId(iterable);
        } else if (iterable?.type === 'ArrayExpression') {
          source = 'group-by-source@' + iterable.loc.start.line + ':' + iterable.loc.start.column;
          addContainedReferences(iterable, source, 'group-by-source', node);
          addObjectPropertySlots(iterable, source);
        } else if (iterable?.type === 'CallExpression' &&
            iterable.callee.type === 'MemberExpression' &&
            iterable.callee.object.type === 'Identifier' &&
            iterable.callee.object.name === 'Object' &&
            ['values', 'entries'].includes(propertyKey(iterable.callee.property, iterable.callee.computed)) &&
            iterable.arguments[0]?.type === 'Identifier') {
          source = bindingId(iterable.arguments[0]);
          includeObjectValues = true;
          entries = propertyKey(iterable.callee.property, iterable.callee.computed) === 'entries';
        }
        if (mapper && source) {
          const parameterNode = mapper.params?.[0];
          const parameter = parameterNode?.type === 'AssignmentPattern' ? parameterNode.left : parameterNode;
          if (['Identifier', 'ObjectPattern', 'ArrayPattern'].includes(parameter?.type)) {
            callbackIterationRequests.push({
              source,parameter:parameter.type === 'Identifier' ? bindingId(parameter) : null,
              parameterPattern:parameter,includeObjectValues,entries,node,method:receiverName + '.groupBy'
            });
          }
          if (assigned) containerCopies.push({source,target:assigned,node});
        }
      }
      if (node.type === 'CallExpression' && ['map', 'flatMap'].includes(name) && receiverName &&
          !['Object', 'Reflect'].includes(receiverName)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        const callbackArgument = node.arguments[0];
        const callback = isFunction(callbackArgument) ? callbackArgument :
          callbackArgument?.type === 'Identifier'
            ? functionVariables.get(variableForNode.get(callbackArgument)) : null;
        if (assigned && callback) {
          const returns = callback.body.type === 'BlockStatement'
            ? returnedValues(callback) : [callback.body];
          for (const returned of returns) {
            const returnedItems = name === 'flatMap' && returned.type === 'ArrayExpression'
              ? returned.elements.filter(Boolean) : [returned];
            for (const returnedItem of returnedItems) {
              let stored = null, objectValue = false;
              if (returnedItem.type === 'Identifier') {
                const returnedFunction = functionVariables.get(variableForNode.get(returnedItem));
                stored = bindingId(returnedItem);
                if (returnedFunction) {
                  addEdge('function@' + returnedFunction.loc.start.line, stored,
                    'function-variable-identity', node, name);
                } else objectValue = true;
              } else if (isFunction(returnedItem)) {
                stored = 'function@' + returnedItem.loc.start.line;
              } else if (returnedItem.type === 'MemberExpression') {
                const reference = memberReference(returnedItem);
                if (reference) {
                  stored = 'array-transform-value@' + returnedItem.loc.start.line + ':' + returnedItem.loc.start.column;
                  propertyReads.push({object:reference.object,property:reference.property,assigned:stored,node:returnedItem});
                }
              } else if (['ObjectExpression', 'ArrayExpression'].includes(returnedItem.type)) {
                stored = 'array-transform-aggregate@' + returnedItem.loc.start.line + ':' + returnedItem.loc.start.column;
                addContainedReferences(returnedItem, stored, 'array-transform-return', node);
                addObjectPropertySlots(returnedItem, stored);
                objectValue = true;
              }
              if (stored) {
                addEdge(stored, assigned, 'array-transform-result', node, name);
                containerWrites.push({container:assigned,key:null,stored,node,objectValue});
              }
            }
          }
        }
      }
      if (node.type === 'CallExpression') {
        const calledFunction = resolveCalledFunction(node);
        if (calledFunction) {
          let actualArguments = node.arguments;
          const callProperty = node.callee.type === 'MemberExpression'
            ? propertyKey(node.callee.property, node.callee.computed) : null;
          if (callProperty === 'call') actualArguments = node.arguments.slice(1);
          else if (receiverName === 'Reflect' && name === 'apply') {
            const argumentArray = node.arguments[2];
            actualArguments = argumentArray?.type === 'ArrayExpression'
              ? argumentArray.elements.filter(Boolean) : [];
          } else if (callProperty === 'apply') {
            const argumentArray = node.arguments[1];
            actualArguments = argumentArray?.type === 'ArrayExpression'
              ? argumentArray.elements.filter(Boolean) : [];
          }
          for (let index = 0; index < Math.min(actualArguments.length, calledFunction.params.length); index++) {
            const argument = actualArguments[index];
            const parameter = calledFunction.params[index];
            if (argument.type === 'Identifier' && parameter.type === 'Identifier') {
              const argumentFunction = functionVariables.get(variableForNode.get(argument));
              if (argumentFunction) {
                addEdge('function@' + argumentFunction.loc.start.line, bindingId(parameter),
                  'function-callback-parameter', node, node.callee.name || calleeName(node.callee));
              } else {
                addEdge(bindingId(argument), bindingId(parameter), 'function-argument', node,
                  node.callee.name || calleeName(node.callee));
              }
            } else if (isFunction(argument) && parameter.type === 'Identifier') {
              addEdge('function@' + argument.loc.start.line, bindingId(parameter),
                'function-callback-parameter', node, node.callee.name || calleeName(node.callee));
            }
          }
          const assigned = parent && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
            ? bindingId(parent.id) : null;
          if (assigned) {
            for (const returned of returnedValues(calledFunction)) {
              if (returned.type === 'Identifier') {
                const returnedVariable = variableForNode.get(returned);
                const returnedFunction = functionVariables.get(returnedVariable);
                if (returnedFunction) {
                  addEdge('function@' + returnedFunction.loc.start.line, assigned,
                    'function-return-callback', node, node.callee.name);
                  factoryCallbackBindings.set(assigned, returnedFunction);
                } else {
                  const returnedBinding = bindingId(returned);
                  addEdge(returnedBinding, assigned, 'function-return', node, node.callee.name);
                  linkObjectAlias(assigned, returnedBinding);
                }
                continue;
              }
              if (isFunction(returned)) {
                addEdge('function@' + returned.loc.start.line, assigned,
                  'function-return-callback', node, node.callee.name);
                factoryCallbackBindings.set(assigned, returned);
                continue;
              }
              if (returned.type === 'MemberExpression') {
                const reference = memberReference(returned);
                if (reference) {
                  propertyReads.push({object:reference.object,property:reference.property,assigned,node:returned});
                  continue;
                }
              }
              if (['ObjectExpression', 'ArrayExpression'].includes(returned.type)) {
                const identity = 'aggregate@' + returned.loc.start.line + ':' + returned.loc.start.column;
                addEdge(identity, assigned, 'function-return-aggregate', node, node.callee.name);
                // Keep direct edges for wrapper retention and property slots for later access.
                addContainedReferences(returned, assigned, 'function-return', node);
                addContainedReferences(returned, identity, 'function-return', node);
                addObjectPropertySlots(returned, identity);
                linkObjectAlias(assigned, identity);
                continue;
              }
              addContainedReferences(returned, assigned, 'function-return', node);
            }
          }
        }
      }

      if (node.type === 'CallExpression' && receiverName === 'Promise' &&
          ['resolve', 'reject'].includes(name)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (assigned) {
          for (const argument of node.arguments) {
            addContainedReferences(argument, assigned, 'promise-settlement-value', node);
          }
        }
      }
      if (node.type === 'CallExpression' && receiverName === 'Promise' &&
          ['all', 'allSettled', 'race', 'any'].includes(name)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (assigned && node.arguments[0]) {
          addContainedReferences(node.arguments[0], assigned, 'promise-aggregate-value', node);
        }
      }
      if (node.type === 'CallExpression' && ['then', 'catch'].includes(name) && receiverName &&
          !['Object', 'Reflect', 'Promise'].includes(receiverName)) {
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        const callbackArgument = node.arguments[0];
        const callback = isFunction(callbackArgument) ? callbackArgument :
          callbackArgument?.type === 'Identifier' ? resolveFunctionValue(callbackArgument) : null;
        if (assigned && callback) {
          const firstParameter = callback.params?.[0];
          if (receiver?.type === 'Identifier' && firstParameter?.type === 'Identifier') {
            addEdge(bindingId(receiver), bindingId(firstParameter),
              'promise-chain-value-parameter', node, name);
          }
          for (const returned of returnedValues(callback)) {
            addContainedReferences(returned, assigned, 'promise-chain-return', node);
          }
        }
      }

      if (node.type === 'CallExpression' && name === 'getOwnPropertyDescriptors' &&
          receiverName === 'Object') {
        const target = node.arguments[0]?.type === 'Identifier' ? bindingId(node.arguments[0]) : null;
        const descriptors = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (target && descriptors) descriptorCollectionRequests.push({object:target,descriptors,node});
      }
      if (node.type === 'CallExpression' && ['values', 'entries'].includes(name) &&
          receiverName === 'Object') {
        const target = node.arguments[0]?.type === 'Identifier' ? bindingId(node.arguments[0]) : null;
        const collection = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (target && collection) propertyValueCollectionRequests.push({object:target,collection,node});
        if (name === 'entries' && target && collection) entryCollectionSources.set(collection, target);
      }
      if (node.type === 'CallExpression' && name === 'fromEntries' && receiverName === 'Object') {
        const target = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (target && node.arguments[0]) fromEntriesRequests.push({target,entries:node.arguments[0],node});
      }

      if (node.type === 'CallExpression' && name === 'getOwnPropertyDescriptor' &&
          receiverName === 'Object') {
        const target = node.arguments[0]?.type === 'Identifier' ? bindingId(node.arguments[0]) : null;
        const property = literalKey(node.arguments[1]);
        const descriptor = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (target && descriptor) descriptorRequests.push({object:target,property,descriptor,node});
      }

      if (node.type === 'CallExpression' && ['assign', 'defineProperty', 'defineProperties'].includes(name) &&
          receiverName === 'Object') {
        add('mutation', 'object-mutation-api', node, 'Object.' + name);
        const target = node.arguments[0]?.type === 'Identifier' ? bindingId(node.arguments[0]) : null;
        const addDescriptorValues = (property, descriptor) => {
          if (!target || !property || !descriptor || descriptor.type !== 'ObjectExpression') return;
          const slot = propertySlot(target, property);
          for (const entry of descriptor.properties) {
            if (entry.type !== 'Property') continue;
            const descriptorKey = propertyKey(entry.key, entry.computed);
            if (!['value', 'get', 'set'].includes(descriptorKey)) continue;
            const before = flowEdges.length;
            addContainedReferences(entry.value, slot, 'property-descriptor-store', entry);
            for (const edge of flowEdges.slice(before)) propertyWrites.push({object:target,property,stored:edge.from});
          }
        };
        if (name === 'defineProperty') {
          addDescriptorValues(literalKey(node.arguments[1]), node.arguments[2]);
        } else if (name === 'defineProperties' && node.arguments[1]?.type === 'ObjectExpression') {
          for (const descriptor of node.arguments[1].properties) {
            if (descriptor.type === 'Property') {
              addDescriptorValues(propertyKey(descriptor.key, descriptor.computed), descriptor.value);
            }
          }
        }
      }

      if (node.type === 'CallExpression' && name === 'bind' &&
          node.callee.type === 'MemberExpression') {
        const originalFunction = resolveFunctionValue(node.callee.object);
        const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (originalFunction && assigned) {
          addEdge('function@' + originalFunction.loc.start.line, assigned,
            'bound-function-result', node, 'Function.prototype.bind');
          const variable = parent?.type === 'VariableDeclarator'
            ? variableForNode.get(parent.id) : null;
          if (variable) functionVariables.set(variable, originalFunction);
        }
      }

      if (node.type === 'CallExpression' &&
          (['call', 'apply', 'bind'].includes(name) ||
           (receiverName === 'Reflect' && ['apply', 'construct'].includes(name)))) {
        add('indirect-methods', 'indirect-invocation', node,
          receiverName === 'Reflect' ? 'Reflect.' + name : 'Function.prototype.' + name);
      }
      if (node.type === 'CallExpression' && name === 'assign' && receiverName === 'Object') {
        const target = node.arguments[0] && node.arguments[0].type === 'Identifier'
          ? bindingId(node.arguments[0])
          : parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
            ? bindingId(parent.id) : null;
        for (const source of node.arguments.slice(1)) {
          if (source.type === 'Identifier') {
            addEdge(bindingId(source), target, 'object-assign-merge', node, 'Object.assign');
            if (target) propertyCopies.push({target, source:bindingId(source), prefix:''});
          }
        }
      }
      if (node.type === 'CallExpression' && name === 'set' && receiverName === 'Reflect') {
        const target = node.arguments[0] && node.arguments[0].type === 'Identifier'
          ? bindingId(node.arguments[0]) : null;
        const value = node.arguments[2] && node.arguments[2].type === 'Identifier'
          ? bindingId(node.arguments[2]) : null;
        addEdge(value, target, 'reflective-mutation', node, 'Reflect.set');
        const property = literalKey(node.arguments[1]);
        if (target) {
          const slot = propertySlot(target, property === null ? '[dynamic]' : property);
          const before = flowEdges.length;
          addContainedReferences(node.arguments[2], slot, 'reflective-property-store', node);
          for (const edge of flowEdges.slice(before)) propertyWrites.push({object:target,property,stored:edge.from});
        }
      }
    }

    if (node.type === 'MemberExpression' && node.object.type === 'ThisExpression') {
      const object = classContext(ancestors);
      if (object) {
        const property = propertyKey(node.property, node.computed);
        let assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        if (parent?.type === 'CallExpression' && parent.arguments.includes(node)) {
          const schedulerName = calleeName(parent.callee);
          if (callbackSchedulers.has(schedulerName)) {
            assigned = 'scheduler@' + parent.loc.start.line;
            add('callbacks','stored-property-callback-registration',node,
              schedulerName + ' receives ' + (property || 'dynamic property') + ' from this');
          }
        } else if (parent?.type === 'CallExpression' && parent.callee === node) {
          propertyReads.push({object,property,assigned:'property-read@' + parent.loc.start.line,node});
          assigned = 'callback-invocation@' + parent.loc.start.line;
          add('callbacks','stored-property-callback-invocation',node,
            (property || 'dynamic property') + ' invoked from this');
        }
        propertyReads.push({object,property,assigned,node});
      }
    }

    if (node.type === 'MemberExpression' && parent?.type !== 'MemberExpression') {
      const reference = memberReference(node);
      if (reference) {
        const {object,property,name:objectName} = reference;
        let assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
          ? bindingId(parent.id) : null;
        const arrayIndexRead = node.computed && /^\d+$/.test(String(property)) &&
          ((parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier') ||
           (parent?.type === 'CallExpression' && parent.callee === node));
        if (arrayIndexRead) {
          const invoked = parent?.type === 'CallExpression' && parent.callee === node;
          containerReads.push({container:object,key:String(property),
            assigned:invoked ? 'callback-invocation@' + parent.loc.start.line : assigned,
            node,invoked,arrayIndex:true});
        }
        if (parent?.type === 'CallExpression' && parent.arguments.includes(node)) {
          const schedulerName = calleeName(parent.callee);
          if (callbackSchedulers.has(schedulerName)) {
            assigned = 'scheduler@' + parent.loc.start.line;
            add('callbacks','stored-property-callback-registration',node,
              schedulerName + ' receives ' + (property || 'dynamic property') + ' from ' + objectName);
          } else if (containerMethods.has(schedulerName)) {
            const valueIndex = parent.arguments.indexOf(node);
            if (schedulerName !== 'set' || valueIndex > 0) {
              assigned = 'container-value@' + node.loc.start.line + ':' + node.loc.start.column;
            }
          }
        } else if (parent?.type === 'CallExpression' && parent.callee === node) {
          propertyReads.push({object,property,assigned:'property-read@' + parent.loc.start.line,node});
          assigned = 'callback-invocation@' + parent.loc.start.line;
          add('callbacks','stored-property-callback-invocation',node,
            (property || 'dynamic property') + ' invoked from ' + objectName);
        }
        propertyReads.push({object,property,assigned,node});
      }
    }

    if (node.type === 'VariableDeclarator') {
      if (node.id.type === 'Identifier' && node.init?.type === 'ArrayExpression') {
        arrayInitialLengths.set(bindingId(node.id), node.init.elements.length);
      }
      if (node.id.type === 'Identifier' && node.init?.type === 'Identifier' && parent?.kind === 'const') {
        callbackAliases.push({source:bindingId(node.init),target:bindingId(node.id)});
      }
      if (node.init && ['ObjectExpression', 'ArrayExpression'].includes(node.init.type)) {
        add('object-wrapping', 'aggregate-wrapper', node,
          node.init.type + ' may retain nested function/object identities');
        const container = bindingId(node.id);
        addContainedReferences(node.init, container, 'object-wrap', node);
        addObjectPropertySlots(node.init, container);
        if (node.init.type === 'ArrayExpression') {
          for (const element of node.init.elements) {
            if (element && isFunction(element)) add('callbacks', 'callback-stored-in-array', element, 'array element');
          }
        }
      }
      if (node.init && node.init.type === 'NewExpression' &&
          node.init.callee.type === 'Identifier' &&
          ['Map', 'Set', 'WeakMap', 'WeakSet'].includes(node.init.callee.name)) {
        add('container-storage', 'container-construction', node, node.init.callee.name);
        if (node.id.type === 'Identifier' && node.init.callee.name === 'Map') mapContainers.add(bindingId(node.id));
        if (node.id.type === 'Identifier' && node.init.callee.name === 'Set') setContainers.add(bindingId(node.id));
        const container = bindingId(node.id);
        const storedIdentity = (value, role) => {
          if (!value) return null;
          if (value.type === 'Identifier') {
            const fn = functionVariables.get(variableForNode.get(value));
            return fn ? 'function@' + fn.loc.start.line : bindingId(value);
          }
          if (isFunction(value)) return 'function@' + value.loc.start.line;
          if (['ObjectExpression', 'ArrayExpression'].includes(value.type)) {
            const identity = 'container-initial-' + role + '@' + value.loc.start.line + ':' + value.loc.start.column;
            addContainedReferences(value, identity, 'container-initial-value', node);
            addObjectPropertySlots(value, identity);
            return identity;
          }
          if (value.type === 'MemberExpression') {
            const identity = 'container-initial-' + role + '@' + value.loc.start.line + ':' + value.loc.start.column;
            const reference = memberReference(value);
            if (reference) propertyReads.push({object:reference.object,property:reference.property,assigned:identity,node:value});
            return identity;
          }
          return null;
        };
        const initialEntries = node.init.arguments[0];
        if (node.init.callee.name === 'Map' && initialEntries?.type === 'ArrayExpression') {
          for (const entry of initialEntries.elements) {
            if (entry?.type !== 'ArrayExpression') continue;
            const key = storedIdentity(entry.elements[0], 'map-key');
            const value = storedIdentity(entry.elements[1], 'map-value');
            if (key) mapKeyWrites.push({container,stored:key,objectValue:!String(key).startsWith('function@'),node});
            if (value) containerWrites.push({container,key:null,stored:value,objectValue:!String(value).startsWith('function@'),node});
          }
        }
        if (node.init.callee.name === 'Set' && initialEntries?.type === 'ArrayExpression') {
          for (const value of initialEntries.elements) {
            const stored = storedIdentity(value, 'set-value');
            if (stored) containerWrites.push({container,key:null,stored,objectValue:!String(stored).startsWith('function@'),node});
          }
        }
      }
      if (node.init?.type === 'Identifier' && node.id.type === 'Identifier') {
        if (mapContainers.has(bindingId(node.init))) mapContainers.add(bindingId(node.id));
        if (setContainers.has(bindingId(node.init))) setContainers.add(bindingId(node.id));
      }
      // A factory may return a fresh Map/Set. Preserve its collection kind
      // on the receiving binding so later .set/.add mutations and iterator
      // consumers are modeled just like direct construction.
      if (node.id.type === 'Identifier' && node.init?.type === 'CallExpression') {
        for (const iterable of resolveAsyncIterableExpressions(node.init)) {
          if (iterable.collectionKind === 'Map') mapContainers.add(bindingId(node.id));
          else if (iterable.collectionKind === 'Set') setContainers.add(bindingId(node.id));
        }
      }
      if (node.init && node.init.type === 'MemberExpression' &&
          node.init.object.type === 'Identifier') {
        add('indirect-methods', 'method-value-alias', node,
          (node.init.object.name + '.' + (propertyName(node.init) || '[computed]')) +
          ' stored as ' + (node.id.name || 'destructured binding'));
        addEdge(bindingId(node.init.object), bindingId(node.id),
          'indirect-method-alias', node, propertyName(node.init) || 'computed method');
      }
      if (node.id.type === 'ObjectPattern' && node.init) {
        add('indirect-methods', 'destructured-property-alias', node,
          'destructuring may retain method references');
        if (node.init.type === 'AwaitExpression' && node.init.argument?.type === 'CallExpression' &&
            node.init.argument.callee.type === 'MemberExpression' &&
            propertyKey(node.init.argument.callee.property, node.init.argument.callee.computed) === 'next' &&
            node.init.argument.callee.object.type === 'Identifier') {
          const source = asyncIteratorInstanceSources.get(bindingId(node.init.argument.callee.object));
          if (source) {
            const step = 'async-step@' + node.init.loc.start.line + ':' + node.init.loc.start.column;
            asyncIteratorNextRequests.push({source,assigned:step,node:node.init.argument});
            addDestructuredPropertyReads(node.id, step);
          }
        }
        if (node.init.type === 'Identifier') {
          addDestructuredPropertyReads(node.id, bindingId(node.init));
        }
      }
      if (node.id.type === 'ArrayPattern' && node.init?.type === 'Identifier') {
        addDestructuredPropertyReads(node.id, bindingId(node.init));
      }
      if (node.init && node.init.type === 'Identifier' && node.id.type === 'Identifier') {
        add('object-wrapping', 'identifier-alias', node, node.init.name + ' -> ' + node.id.name);
        addEdge(bindingId(node.init), bindingId(node.id), 'identifier-alias', node, node.init.name + ' -> ' + node.id.name);
        linkObjectAlias(bindingId(node.id), bindingId(node.init));
      }
    }

    if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier' && node.right.type === 'Identifier') {
      linkObjectAlias(bindingId(node.left), bindingId(node.right));
    }

    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
        node.left.object.type === 'ThisExpression') {
      const object = classContext(ancestors), property = propertyKey(node.left.property,node.left.computed);
      if (object) {
        const slot = propertySlot(object,property === null ? '[dynamic]' : property);
        const before = flowEdges.length;
        addContainedReferences(node.right,slot,'class-property-store',node);
        for (const edge of flowEdges.slice(before)) propertyWrites.push({object,property,stored:edge.from});
      }
    }

    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
      add('mutation', 'member-assignment', node, propertyName(node.left) || 'computed property');
      if (node.left.object.type === 'Identifier') {
        const object = bindingId(node.left.object), property = propertyKey(node.left.property, node.left.computed);
        if (property !== null) {
          const slot = propertySlot(object, property);
          const before = flowEdges.length;
          addContainedReferences(node.right, slot, 'property-store', node);
          for (const edge of flowEdges.slice(before)) propertyWrites.push({object, property, stored:edge.from});
        }
      }
      if (node.left.object.type === 'Identifier' && node.right.type === 'Identifier') {
        addEdge(bindingId(node.right), bindingId(node.left.object), 'mutation-store', node,
          propertyName(node.left) || 'computed property');
      }
      if (node.right && (isFunction(node.right) || node.right.type === 'Identifier')) {
        add('object-wrapping', 'property-stored-value', node, 'assigned value retained by object property');
      }
      if (node.left.computed) add('custom-runtime-dispatch', 'computed-property-write', node,
        'computed writes can populate dispatch registries');
    }

    if (node.type === 'UpdateExpression' && node.argument.type === 'MemberExpression') {
      add('mutation', 'member-update', node, propertyName(node.argument) || 'computed property');
    }
    if (node.type === 'UnaryExpression' && node.operator === 'delete' &&
        node.argument.type === 'MemberExpression') {
      add('mutation', 'member-delete', node, propertyName(node.argument) || 'computed property');
    }
    if (node.type === 'MemberExpression' && node.computed &&
        !(node.property.type === 'Literal' || (node.property.type === 'TemplateLiteral' && !node.property.expressions.length))) {
      add('custom-runtime-dispatch', 'dynamic-member-lookup', node,
        (node.object.type === 'Identifier' ? node.object.name : node.object.type) + '[dynamic]');
    }
    if (node.type === 'MemberExpression' && node.property.type === 'Identifier' &&
        node.property.name === 'value' && node.object.type === 'CallExpression' &&
        node.object.callee.type === 'MemberExpression' &&
        propertyKey(node.object.callee.property, node.object.callee.computed) === 'next' &&
        node.object.callee.object.type === 'Identifier') {
      const iterator = iteratorSources.get(bindingId(node.object.callee.object));
      const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier'
        ? bindingId(parent.id) : null;
      if (iterator && assigned) containerReads.push({
        container:iterator.container,key:null,assigned,node,includeObjectValues:false
      });
    }
    if (node.type === 'ForOfStatement') {
      const right = node.right;
      let source = null, includeObjectValues = false, entries = false, keys = false;
      if (right.type === 'Identifier') {
        const asyncSource = asyncIterableSources.get(bindingId(right));
        if (asyncSource) source = asyncSource;
        else {
          const iterator = iteratorSources.get(bindingId(right));
          if (iterator) {
            source = iterator.container; entries = iterator.entries; keys = iterator.keys;
          } else source = bindingId(right);
        }
        if (source && mapContainers.has(source)) {
          entries = true;
          includeObjectValues = true;
        }
      } else if (resolveAsyncIterableExpressions(right).length) {
        const asyncIterables = resolveAsyncIterableExpressions(right);
        source = 'async-iterable@' + right.loc.start.line + ':' + right.loc.start.column;
        for (const asyncIterable of asyncIterables) {
          if (asyncIterable.collection) {
            if (asyncIterable.collectionKind === 'Map') { entries = true; includeObjectValues = true; }
            if (asyncIterable.collection.arguments[0]) {
              addContainedReferences(asyncIterable.collection.arguments[0], source, 'iterable-collection-source', node);
              addObjectPropertySlots(asyncIterable.collection.arguments[0], source);
            }
          } else if (asyncIterable.array) {
            addContainedReferences(asyncIterable.array, source, 'array-from-source', node);
            addObjectPropertySlots(asyncIterable.array, source);
          } else if (asyncIterable.generator) registerAsyncIteratorValues(asyncIterable.generator, source, right);
          else if (asyncIterable.classNode) {
            if (!registerClassAsyncIterator(asyncIterable.classNode, source, right)) {
              registerClassSyncIterator(asyncIterable.classNode, source, right);
            }
          }
          else registerAsyncIteratorValues(asyncIterable.iterator, source, right, false, asyncIterable.iteratorObject);
        }
      } else if (right.type === 'CallExpression' && right.callee.type === 'MemberExpression') {
        const method = propertyKey(right.callee.property, right.callee.computed);
        const receiverNode = right.callee.object;
        if (receiverNode.type === 'Identifier') {
          if (receiverNode.name === 'Object' && ['values', 'entries'].includes(method) &&
              right.arguments[0]?.type === 'Identifier') {
            source = bindingId(right.arguments[0]); includeObjectValues = true; entries = method === 'entries';
          } else if (['values', 'entries', 'keys'].includes(method)) {
            source = bindingId(receiverNode); entries = method === 'entries';
            keys = method === 'keys' && mapContainers.has(source);
          }
        }
      }
      let targetNode = node.left;
      if (targetNode.type === 'VariableDeclaration') targetNode = targetNode.declarations[0]?.id;
      const entryPattern = entries && targetNode?.type === 'ArrayPattern' ? targetNode : null;
      const keyNode = entryPattern?.elements[0] || (keys ? targetNode : null);
      const valueNode = entryPattern ? entryPattern.elements[1] : (keys ? null : targetNode);
      const keyTarget = keyNode?.type === 'Identifier' ? bindingId(keyNode) : null;
      const target = valueNode?.type === 'Identifier' ? bindingId(valueNode) : null;
      if (source && target) containerReads.push({
        container:source,key:null,assigned:target,node,includeObjectValues
      });
      if (source && keyTarget && (keys || entries)) {
        mapKeyIteratorReads.push({container:source,assigned:keyTarget,node});
      }
    }
    if (node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
      add('reflection', 'enumerated-object-keys', node, node.type);
    }
    if (node.type === 'SpreadElement' && node.argument.type === 'Identifier') {
      add('reflection', 'spread-enumeration', node, 'spread of ' + node.argument.name);
    }
    if (node.type === 'ReturnStatement' && node.argument &&
        ['Identifier', 'ObjectExpression', 'ArrayExpression', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.argument.type)) {
      add('object-wrapping', 'returned-reference', node, node.argument.type);
    }
    if (node.type === 'Property' && node.value && isFunction(node.value)) {
      add('callbacks', 'function-in-object-property', node, propertyName({type:'MemberExpression',computed:node.computed,property:node.key}) || 'object method');
    }
    if (node.type === 'SwitchStatement' && node.discriminant.type === 'MemberExpression') {
      add('custom-runtime-dispatch', 'switch-based-dispatch', node, propertyName(node.discriminant) || 'computed discriminant');
    }
    if (node.type === 'WithStatement') {
      add('reflection', 'with-scope-dynamic-resolution', node, 'with changes identifier resolution');
    }
    if (node.type === 'MetaProperty' && node.meta.name === 'new' && node.property.name === 'target') {
      add('proxies', 'proxy-new-target', node, 'new.target observed');
    }
    if (node.type === 'MemberExpression' && !node.computed &&
        node.object.type === 'ThisExpression' && node.property.name === '__proto__') {
      add('prototype-mutation', 'legacy-prototype-access', node, 'this.__proto__');
    }
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
        node.left.property && node.left.property.name === '__proto__') {
      add('prototype-mutation', 'legacy-prototype-assignment', node, '__proto__ assignment');
    }
    if (node.type === 'ClassDeclaration' && node.superClass) {
      add('prototype-mutation', 'class-extends', node, 'class inheritance');
    }
  });

  // Object.fromEntries(Object.entries(source)) recreates the source object's
  // own property values. Resolve both inline and separately stored entry arrays.
  for (const request of fromEntriesRequests) {
    const input = request.entries;
    let source = null;
    if (input.type === 'Identifier') source = entryCollectionSources.get(bindingId(input)) || null;
    else if (input.type === 'CallExpression' && input.callee.type === 'MemberExpression' &&
        input.callee.object.type === 'Identifier' && input.callee.object.name === 'Object' &&
        propertyKey(input.callee.property, input.callee.computed) === 'entries' &&
        input.arguments[0]?.type === 'Identifier') {
      source = bindingId(input.arguments[0]);
    }
    if (source) {
      propertyCopies.push({target:request.target,source,prefix:''});
      continue;
    }
    if (input.type !== 'ArrayExpression') continue;
    for (const pair of input.elements) {
      if (!pair || pair.type !== 'ArrayExpression' || pair.elements.length < 2 || !pair.elements[1]) continue;
      const property = propertyKey(pair.elements[0], true);
      const slot = propertySlot(request.target, property === null ? '[dynamic]' : property);
      const before = flowEdges.length;
      addContainedReferences(pair.elements[1], slot, 'from-entries-store', pair);
      for (const edge of flowEdges.slice(before)) {
        propertyWrites.push({object:request.target,property,stored:edge.from});
      }
      if (property !== null && ['ObjectExpression', 'ArrayExpression'].includes(pair.elements[1].type)) {
        addObjectPropertySlots(pair.elements[1], request.target, [property]);
      }
    }
  }

  // Propagate known property contents through object spread, Object.assign,
  // and Object.fromEntries(Object.entries(source)).
  // Iterate to a fixed point so chained copies retain their original values.
  const propertyWritesByObject = new Map();
  const propertyWriteKeys = new Set();
  const propertyWriteKey = (object, property, stored) => JSON.stringify([object, property, stored]);
  const indexPropertyWrite = write => {
    const object = canonicalObject(write.object);
    const key = propertyWriteKey(object, write.property, write.stored);
    if (propertyWriteKeys.has(key)) return false;
    propertyWriteKeys.add(key);
    if (!propertyWritesByObject.has(object)) propertyWritesByObject.set(object, []);
    propertyWritesByObject.get(object).push(write);
    return true;
  };
  for (const write of propertyWrites) indexPropertyWrite(write);
  let copiesChanged = true;
  let copyPasses = 0;
  while (copiesChanged && copyPasses++ <= propertyCopies.length + 1) {
    copiesChanged = false;
    for (const copy of propertyCopies) {
      const source = canonicalObject(copy.source), target = canonicalObject(copy.target);
      const sourceWrites = propertyWritesByObject.get(source) || [];
      for (const write of sourceWrites.slice()) {
        const property = copy.prefix ? copy.prefix + '.' + write.property : write.property;
        const copied = {object:target,property,stored:write.stored};
        if (!indexPropertyWrite(copied)) continue;
        propertyWrites.push(copied);
        copiesChanged = true;
      }
    }
  }

  // Object.getOwnPropertyDescriptors returns one descriptor object per
  // property. Preserve source property paths through each descriptor's value.
  for (const request of descriptorCollectionRequests) {
    for (const write of [...propertyWrites]) {
      if (canonicalObject(write.object) !== canonicalObject(request.object)) continue;
      propertyWrites.push({
        object:request.descriptors,
        property:write.property === null ? null : (() => {
          const [first, ...rest] = write.property.split('.');
          return [first, 'value', ...rest].join('.');
        })(),
        stored:write.stored
      });
    }
  }

  // Object.values and Object.entries expose stored values through collection
  // indexes. Unknown indexes remain conservative rather than losing callbacks.
  for (const request of propertyValueCollectionRequests) {
    for (const write of [...propertyWrites]) {
      if (canonicalObject(write.object) !== canonicalObject(request.object)) continue;
      propertyWrites.push({object:request.collection,property:null,stored:write.stored});
    }
  }

  // Array/Map higher-order callbacks receive the values stored by their
  // receiver. Bind both identifier parameters and destructured object/array
  // parameters so callback identity and nested property reads remain reachable.
  const bindCallbackValue = (request, stored, objectValue = false, property = null) => {
    if (request.parameter) {
      addEdge(stored, request.parameter, 'container-callback-argument', request.node, request.method);
      if (objectValue) linkObjectAlias(request.parameter, stored);
      return;
    }
    const pattern = request.parameterPattern;
    if (!pattern) return;
    if (request.entries && pattern.type === 'ArrayPattern') {
      const tuple = 'object-entry@' + request.node.loc.start.line + ':' + String(property || 'dynamic') + ':' + String(stored);
      propertyWrites.push({object:tuple,property:'1',stored});
      addDestructuredPropertyReads(pattern, tuple);
      return;
    }
    if (pattern.type === 'ObjectPattern' || pattern.type === 'ArrayPattern') {
      addDestructuredPropertyReads(pattern, stored);
    }
  };
  for (const request of callbackIterationRequests) {
    if (request.role === 'map-key') {
      for (const write of mapKeyWrites) {
        if (canonicalObject(write.container) !== canonicalObject(request.source)) continue;
        bindCallbackValue(request, write.stored, write.objectValue, null);
      }
      continue;
    }
    for (const write of containerWrites) {
      if (canonicalObject(write.container) !== canonicalObject(request.source)) continue;
      bindCallbackValue(request, write.stored, write.objectValue, write.key);
    }
    for (const write of propertyWrites.slice()) {
      if (canonicalObject(write.object) !== canonicalObject(request.source)) continue;
      if (!request.includeObjectValues && write.property !== null && !/^[0-9]+$/.test(write.property)) continue;
      bindCallbackValue(request, write.stored, !String(write.stored).startsWith('function@'), write.property);
    }
  }

  // Map.keys() and the first element of Map.entries() expose key identities.
  for (const request of mapKeyIteratorReads) {
    for (const write of mapKeyWrites) {
      if (canonicalObject(write.container) !== canonicalObject(request.container)) continue;
      addEdge(write.stored, request.assigned, 'container-key-read', request.node);
      if (write.objectValue) linkObjectAlias(request.assigned, write.stored);
    }
  }

  // A descriptor object exposes the stored value (or accessor) under its
  // own `value` property. Preserve that identity for later descriptor.value reads.
  for (const request of descriptorRequests) {
    for (const write of [...propertyWrites]) {
      if (canonicalObject(write.object) !== canonicalObject(request.object)) continue;
      if (request.property !== null && write.property !== null && write.property !== request.property) continue;
      propertyWrites.push({object:request.descriptor,property:'value',stored:write.stored});
    }
  }

  // Iterator.next() returns an object whose value property holds the
  // next container value. Project those values into the step object's property.
  for (const request of iteratorNextRequests) {
    for (const write of containerWrites) {
      if (write.container === request.iterator.container) {
        propertyWrites.push({object:request.assigned,property:'value',stored:write.stored});
      }
    }
    for (const write of propertyWrites.slice()) {
      if (canonicalObject(write.object) !== canonicalObject(request.iterator.container)) continue;
      if (write.property !== null && !/^\d+$/.test(write.property)) continue;
      propertyWrites.push({object:request.assigned,property:'value',stored:write.stored});
    }
  }

  // Async iterator next() resolves to a step object with its yielded value.
  for (const request of asyncIteratorNextRequests) {
    for (const write of containerWrites) {
      if (write.container === request.source) {
        propertyWrites.push({object:request.assigned,property:'value',stored:write.stored});
      }
    }
    for (const write of propertyWrites.slice()) {
      if (canonicalObject(write.object) !== canonicalObject(request.source)) continue;
      if (write.property !== null && !/^\d+$/.test(write.property)) continue;
      propertyWrites.push({object:request.assigned,property:'value',stored:write.stored});
    }
  }

  // Property reads are resolved twice; index the completed write inventory once
  // so each read visits only writes belonging to its canonical object.
  const propertyWritesByObjectForReads = new Map();
  for (const write of propertyWrites) {
    const object = canonicalObject(write.object);
    if (!propertyWritesByObjectForReads.has(object)) propertyWritesByObjectForReads.set(object, []);
    propertyWritesByObjectForReads.get(object).push(write);
  }

  // Resolve static object-property writes to subsequent property reads.
  // Unknown computed reads conservatively retain every stored value on the object.
  const propertyReadResolutionStarted = process.hrtime.bigint();
  for (const read of propertyReads) {
    const readObject = canonicalObject(read.object);
    const candidates = propertyWritesByObjectForReads.get(readObject) || [];
    phaseProfile.propertyReadCandidates += candidates.length;
    const matches = candidates.filter(write =>
      read.property === null || write.property === null || write.property === read.property || write.property.startsWith(read.property + '.'));
    const destination = read.assigned || 'property-read@' + read.node.loc.start.line;
    for (const write of matches) {
      addEdge(write.stored, destination, 'property-value-read', read.node,
        read.property === null ? 'dynamic property read' : 'property=' + read.property);
      phaseProfile.propertyReadEdges++;
    }
  }
  phaseProfile.propertyReadResolutionMs = Number(process.hrtime.bigint() - propertyReadResolutionStarted) / 1e6;

  // Copy array-container contents through slice/filter/concat and modern
  // copy-by-change methods. Include literal-array property slots as well as
  // values recorded by push/unshift so chained copies remain connected.
  const containerWritesByObject = new Map();
  const containerWriteKeys = new Set();
  const containerWriteKey = (container, key, stored) => JSON.stringify([container, key, stored]);
  const indexContainerWrite = write => {
    const container = canonicalObject(write.container);
    const identity = containerWriteKey(container, write.key, write.stored);
    if (containerWriteKeys.has(identity)) return false;
    containerWriteKeys.add(identity);
    if (!containerWritesByObject.has(container)) containerWritesByObject.set(container, []);
    containerWritesByObject.get(container).push(write);
    return true;
  };
  for (const write of containerWrites) indexContainerWrite(write);
  propertyWritesByObjectForContainers = new Map();
  for (const write of propertyWrites) {
    const object = canonicalObject(write.object);
    if (!propertyWritesByObjectForContainers.has(object)) propertyWritesByObjectForContainers.set(object, []);
    propertyWritesByObjectForContainers.get(object).push(write);
  }
  let containerCopiesChanged = true;
  let containerCopyPasses = 0;
  while (containerCopiesChanged && containerCopyPasses++ <= containerCopies.length + 1) {
    containerCopiesChanged = false;
    for (const copy of containerCopies) {
      const source = canonicalObject(copy.source), target = canonicalObject(copy.target);
      const copied = [];
      for (const write of containerWritesByObject.get(source) || []) copied.push({
        ...write, container:target, key:null, node:copy.node
      });
      for (const write of propertyWritesByObjectForContainers.get(source) || []) {
        if (write.property !== null && !/^\d+$/.test(write.property)) continue;
        copied.push({
          container:target,key:null,stored:write.stored,node:copy.node,
          objectValue:!String(write.stored).startsWith('function@')
        });
      }
      for (const write of copied) {
        if (!indexContainerWrite(write)) continue;
        containerWrites.push(write);
        containerCopiesChanged = true;
      }
    }
  }

  // Resolve container reads against all statically observed writes. A
  // literal Map/array index narrows known keys; unknown positions conservatively
  // retain every stored value so dynamic access cannot hide a live callback/object.
  const containerCallbackBindings = new Map();
  // Index by exact object identity to preserve the original strict-equality
  // matching semantics while avoiding a full write-inventory scan per read.
  const containerWritesByExactObjectForReads = new Map();
  const indexContainerWriteForRead = write => {
    if (!containerWritesByExactObjectForReads.has(write.container)) {
      containerWritesByExactObjectForReads.set(write.container, []);
    }
    containerWritesByExactObjectForReads.get(write.container).push(write);
  };
  for (const write of containerWrites) indexContainerWriteForRead(write);
  const containerReadResolutionStarted = process.hrtime.bigint();
  for (const read of containerReads) {
    const writesForContainer = containerWritesByExactObjectForReads.get(read.container) || [];
    phaseProfile.containerReadCandidates += writesForContainer.length;
    // Use a live index loop because splice-derived writes can be appended while
    // resolving a read. Same-container additions remain visible to this loop.
    for (let writeIndex = 0; writeIndex < writesForContainer.length; writeIndex++) {
      const write = writesForContainer[writeIndex];
      if (read.key !== null && write.key !== null && read.key !== write.key) continue;
      if (read.arrayIndex && write.key === null) {
        if (read.key !== String(arrayInitialLengths.get(read.container)) || writesForContainer.length !== 1) continue;
      }
      addEdge(write.stored, read.assigned,
        read.invoked ? 'container-callback-invocation' : 'container-value-read', read.node,
        read.key === null ? 'dynamic container key' : 'key=' + read.key);
      phaseProfile.containerReadEdges++;
      // Preserve the function identity when a callback is stored through a
      // local variable binding; the binding edge alone is not a call edge.
      if (write.callbackFunction && read.assigned) {
        const functionIdentity = 'function@' + write.callbackFunction.loc.start.line;
        if (read.invoked) {
          addEdge(functionIdentity, read.assigned,
            'container-callback-invocation', read.node,
            read.key === null ? 'dynamic container key' : 'key=' + read.key);
        } else {
          addEdge(functionIdentity, read.assigned, 'container-callback-value-read', read.node,
            read.key === null ? 'dynamic container key' : 'key=' + read.key);
          containerCallbackBindings.set(read.assigned, write.callbackFunction);
        }
      }
      if (write.objectValue && read.assigned && !read.invoked) linkObjectAlias(read.assigned, write.stored);
      if (read.node.callee?.property?.name === 'splice' && read.assigned) {
        const propagatedWrite = {container:read.assigned,key:null,stored:write.stored,node:read.node,objectValue:write.objectValue};
        containerWrites.push(propagatedWrite);
        indexContainerWriteForRead(propagatedWrite);
      }
    }
    // Array/object values are represented as property writes until copied or read.
    // Numeric slots model arrays; Object.values/entries for-of loops consume all own values.
    const propertyCandidates = propertyWritesByObjectForContainers.get(canonicalObject(read.container)) || [];
    phaseProfile.containerReadCandidates += propertyCandidates.length;
    for (const write of propertyCandidates) {
      if (!read.includeObjectValues && write.property !== null && !/^\d+$/.test(write.property)) continue;
      if (read.key !== null && write.property !== null && read.key !== write.property) continue;
      addEdge(write.stored, read.assigned, 'container-value-read', read.node,
        read.key === null ? 'dynamic container key' : 'key=' + read.key);
      phaseProfile.containerReadEdges++;
      if (read.node.callee?.property?.name === 'splice' && read.assigned) {
        const propagatedWrite = {
          container:read.assigned,key:null,stored:write.stored,node:read.node,
          objectValue:!String(write.stored).startsWith('function@')
        };
        containerWrites.push(propagatedWrite);
        indexContainerWriteForRead(propagatedWrite);
      }
    }
  }
  phaseProfile.containerReadResolutionMs = Number(process.hrtime.bigint() - containerReadResolutionStarted) / 1e6;

  // Resolve property reads after container retrieval has established aliases.
  // A single literal property containing a known function identity can also
  // become a callback binding when a helper returns it to a local variable.
  const callbackFunctionBindings = new Map([...containerCallbackBindings, ...factoryCallbackBindings]);
  const callbackInvocationKinds = new Map();
  for (const binding of containerCallbackBindings.keys()) callbackInvocationKinds.set(binding, 'container-callback-invocation');
  for (const binding of factoryCallbackBindings.keys()) callbackInvocationKinds.set(binding, 'function-return-callback-invocation');
  const functionNodeByIdentity = new Map();
  for (const fn of functionNodes) {
    const identity = 'function@' + fn.loc.start.line;
    if (!functionNodeByIdentity.has(identity)) functionNodeByIdentity.set(identity, fn);
  }
  const propertyCallbackResolutionStarted = process.hrtime.bigint();
  for (const read of propertyReads) {
    const readObject = canonicalObject(read.object);
    const candidates = propertyWritesByObjectForReads.get(readObject) || [];
    phaseProfile.propertyReadCandidates += candidates.length;
    const matches = candidates.filter(write =>
      read.property === null || write.property === null || write.property === read.property || write.property.startsWith(read.property + '.'));
    const destination = read.assigned || 'property-read@' + read.node.loc.start.line;
    const callbackIdentities = new Set(matches.filter(write =>
      write.property === read.property && String(write.stored).startsWith('function@'))
      .map(write => write.stored));
    if (read.assigned && read.property !== null && callbackIdentities.size === 1 && !callbackFunctionBindings.has(read.assigned)) {
      const identity = [...callbackIdentities][0];
      const callback = functionNodeByIdentity.get(identity);
      if (callback) {
        callbackFunctionBindings.set(read.assigned, callback);
        callbackInvocationKinds.set(read.assigned, 'property-value-callback-invocation');
      }
    }
    for (const write of matches) {
      addEdge(write.stored, destination, 'property-value-read', read.node,
        read.property === null ? 'dynamic property read' : 'property=' + read.property);
      phaseProfile.propertyReadEdges++;
    }
  }
  phaseProfile.propertyCallbackResolutionMs = Number(process.hrtime.bigint() - propertyCallbackResolutionStarted) / 1e6;

  // Propagate callback identities through immutable local aliases, then
  // connect calls made after a container read, property read, or factory return.
  let callbackAliasChanged = true;
  while (callbackAliasChanged) {
    callbackAliasChanged = false;
    for (const alias of callbackAliases) {
      if (!callbackFunctionBindings.has(alias.target) && callbackFunctionBindings.has(alias.source)) {
        callbackFunctionBindings.set(alias.target, callbackFunctionBindings.get(alias.source));
        callbackInvocationKinds.set(alias.target, callbackInvocationKinds.get(alias.source));
        callbackAliasChanged = true;
      }
    }
  }
  if (callbackFunctionBindings.size) {
    visit(ast, node => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier') return;
      const binding = bindingId(node.callee);
      const callback = callbackFunctionBindings.get(binding);
      if (callback) addEdge('function@' + callback.loc.start.line,
        'callback-invocation@' + node.loc.start.line,
        callbackInvocationKinds.get(binding) || 'retrieved-callback-invocation',
        node, 'retrieved callback binding');
    });
  }

  // Captured closure records above may include the same captured binding in
  // multiple nested scopes. Deduplicate exact evidence for stable CI output.
  const unique = [...new Map(findings.map(item => [
    [item.category, item.kind, item.file, item.line, item.column, item.detail].join('|'), item
  ])).values()];
  const uniqueEdges = [...new Map(flowEdges.map(item => [
    [item.from, item.to, item.kind, item.file, item.line, item.detail].join('|'), item
  ])).values()];
  const result = {
    file: path.relative(root, file).split(path.sep).join('/'),
    functions: functionNodes.length, findings: unique, flowEdges: uniqueEdges
  };
  // Keep diagnostics outside the public result and its audited source surface.
  phaseProfilesByResult.set(result, phaseProfile);
  return result;
}

function analyzeFile(root, file, parsedAst = null, parsedScopeManager = null) {
  const previousProfile = activeVisitProfile;
  activeVisitProfile = {
    astTraversals: [], current: null,
    file: path.relative(root, file).split(path.sep).join('/')
  };
  try {
    const result = analyzeFileWithTraversalProfile(root, file, parsedAst, parsedScopeManager);
    const profile = phaseProfilesByResult.get(result);
    if (profile) profile.astTraversals = activeVisitProfile.astTraversals;
    return result;
  } finally {
    activeVisitProfile = previousProfile;
  }
}

function getPhaseProfile(result) { return phaseProfilesByResult.get(result) || null; }

function analyze(root = path.resolve(__dirname, '..')) {
  const files = walkFiles(root);
  const results = [];
  const parseErrors = [];
  const fileTimings = [];
  const traversalProfiles = [];
  for (const file of files) {
    const relativeFile = path.relative(root, file).split(path.sep).join('/');
    const started = process.hrtime.bigint();
    try {
      const fileResult = analyzeFile(root, file);
      results.push(fileResult);
      const profile = getPhaseProfile(fileResult);
      if (profile?.astTraversals?.length) {
        traversalProfiles.push({ file: relativeFile, traversals: profile.astTraversals });
      }
    } catch (error) {
      parseErrors.push({ file: relativeFile, error: error.message });
    } finally {
      fileTimings.push({
        file: relativeFile,
        durationMs: Number(process.hrtime.bigint() - started) / 1e6
      });
    }
  }
  fileTimings.sort((left, right) => right.durationMs - left.durationMs);
  const findings = results.flatMap(result => result.findings);
  const flowEdges = results.flatMap(result => result.flowEdges);
  const flowEdgeKinds = {};
  for (const edge of flowEdges) flowEdgeKinds[edge.kind] = (flowEdgeKinds[edge.kind] || 0) + 1;
  const counts = Object.fromEntries(CATEGORIES.map(category => [
    category, findings.filter(item => item.category === category).length
  ]));
  const byKind = {};
  for (const finding of findings) byKind[finding.kind] = (byKind[finding.kind] || 0) + 1;
  const analysisResult = {
    filesAnalyzed: results.length,
    filesFailedToParse: parseErrors.length,
    slowestFiles: fileTimings.slice(0, 12),
    functionsInventoried: results.reduce((sum, result) => sum + result.functions, 0),
    findingCount: findings.length,
    flowEdgeCount: flowEdges.length,
    flowEdgeKinds,
    flowEdges,
    counts,
    byKind,
    parseErrors,
    findings
  };
  auditPhaseProfilesByResult.set(analysisResult, traversalProfiles);
  return analysisResult;
}

function run(root = path.resolve(__dirname, '..')) {
  const result = analyze(root);
  console.log('Runtime-flow reachability audit (conservative inventory; not a dead-code proof)');
  console.log('JavaScript files analyzed: ' + result.filesAnalyzed);
  console.log('Files failed to parse: ' + result.filesFailedToParse);
  console.log('Functions inventoried: ' + result.functionsInventoried);
  for (const category of CATEGORIES) console.log(category + ': ' + result.counts[category]);
  console.log('Runtime-flow findings: ' + result.findingCount);
  console.log('Explicit runtime-flow edges: ' + result.flowEdgeCount);
  console.log('Slowest runtime-flow files: ' + JSON.stringify(result.slowestFiles));
  const traversalTotals = new Map();
  for (const fileProfile of auditPhaseProfilesByResult.get(result) || []) {
    for (const traversal of fileProfile.traversals) {
      const key = traversal.caller || 'unknown callsite';
      const item = traversalTotals.get(key) || {
        caller: key, phaseName: traversal.phaseName || null,
        traversals: 0, durationMs: 0, maxDurationMs: 0,
        maxFile: null, files: new Set()
      };
      item.traversals++;
      item.durationMs += traversal.durationMs;
      if (traversal.durationMs > item.maxDurationMs) {
        item.maxDurationMs = traversal.durationMs;
        item.maxFile = fileProfile.file;
      }
      item.files.add(fileProfile.file);
      traversalTotals.set(key, item);
    }
  }
  const slowestTraversals = [...traversalTotals.values()]
    .map(item => ({
      caller: item.caller,
      phaseName: item.phaseName,
      traversals: item.traversals,
      durationMs: Number(item.durationMs.toFixed(2)),
      maxDurationMs: Number(item.maxDurationMs.toFixed(2)),
      maxFile: item.maxFile,
      files: item.files.size
    }))
    .sort((left, right) => right.durationMs - left.durationMs)
    .slice(0, 30);
  console.log('Runtime-flow AST traversal callsite profile: ' + JSON.stringify(slowestTraversals));
  const subphaseTotals = new Map();
  for (const fileProfile of auditPhaseProfilesByResult.get(result) || []) {
    for (const traversal of fileProfile.traversals) {
      for (const [operation, metric] of Object.entries(traversal.metrics || {})) {
        const total = subphaseTotals.get(operation) || {
          operation, calls: 0, durationMs: 0, maxDurationMs: 0,
          maxFile: null, maxLine: null
        };
        total.calls += metric.calls;
        total.durationMs += metric.durationMs;
        if (metric.maxDurationMs > total.maxDurationMs) {
          total.maxDurationMs = metric.maxDurationMs;
          total.maxFile = metric.maxFile;
          total.maxLine = metric.maxLine;
        }
        subphaseTotals.set(operation, total);
      }
    }
  }
  const slowestSubphases = [...subphaseTotals.values()]
    .map(item => ({
      operation: item.operation,
      calls: item.calls,
      durationMs: Number(item.durationMs.toFixed(2)),
      maxDurationMs: Number(item.maxDurationMs.toFixed(2)),
      maxFile: item.maxFile,
      maxLine: item.maxLine
    }))
    .sort((left, right) => right.durationMs - left.durationMs);
  console.log('Runtime-flow AST traversal subphase profile: ' + JSON.stringify(slowestSubphases));
  for (const [kind, count] of Object.entries(result.flowEdgeKinds).sort()) {
    console.log('  ' + kind + ': ' + count);
  }
  if (result.parseErrors.length) {
    for (const item of result.parseErrors) console.error(item.file + ': ' + item.error);
    process.exitCode = 1;
  }
  return result;
}

if (require.main === module) run(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..'));
module.exports = { CATEGORIES, analyze, analyzeFile, getPhaseProfile, run, walkFiles };
