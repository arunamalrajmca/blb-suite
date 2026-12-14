'use strict';

// Conservative metaprogramming/callback uncertainty census.
// Findings are evidence of analysis boundaries, never dead-code or reachability proofs.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const eslintScope = require('eslint-scope');

const SKIP = new Set(['.git', 'node_modules', 'coverage', 'test-results', 'playwright-report', 'dist']);
const EXT = new Set(['.js', '.cjs', '.mjs']);
// Standard global APIs with specified callback execution semantics.
const KNOWN_GLOBAL_CALLBACK_APIS = new Set(['setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback']);
const EXTERNAL_INVOCATION_METHODS = new Set([
  'invoke', 'dispatch', 'execute', 'run', 'trigger', 'emit',
  'forward', 'handle', 'call', 'apply', 'next', 'complete',
  'schedule', 'enqueue', 'defer', 'invokeLater', 'listen', 'addListener',
  'attach', 'onComplete', 'onError'
]);
function walk(root) {
  const files = [];
  const rootDirectory = fs.realpathSync(root);
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && EXT.has(path.extname(file))) files.push(file);
      else if (entry.isSymbolicLink() && EXT.has(path.extname(file))) {
        try {
          const real = fs.realpathSync(file);
          const stat = fs.statSync(real);
          const relativeTarget = path.relative(rootDirectory, real);
          const withinRoot = relativeTarget === '' ||
            (!relativeTarget.startsWith('..' + path.sep) && relativeTarget !== '..' && !path.isAbsolute(relativeTarget));
          const targetHasSkippedSegment = relativeTarget.split(path.sep).some(segment => SKIP.has(segment));
          if (stat.isFile() && withinRoot && !targetHasSkippedSegment) files.push(file);
        } catch {
          // Broken and external symlinks remain outside this scanner's source inventory.
        }
      }
    }
  }
  visit(root);
  return files.sort();
}
function parse(file) {
  const source = fs.readFileSync(file, 'utf8');
  let error;
  for (const sourceType of ['script', 'module']) {
    try { return acorn.parse(source, { ecmaVersion: 'latest', sourceType, locations: true, ranges: true, allowHashBang: true }); }
    catch (caught) { error = caught; }
  }
  throw new Error(path.relative(process.cwd(), file) + ': ' + error.message);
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

function containsReturnedFunctionValue(node) {
  if (!node || typeof node !== 'object') return false;
  if (['FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return true;
  if (node.type === 'ObjectExpression') {
    return node.properties.some(property =>
      property.type === 'Property' && containsReturnedFunctionValue(property.value)
    );
  }
  if (node.type === 'ArrayExpression') return node.elements.some(containsReturnedFunctionValue);
  if (node.type === 'ConditionalExpression') {
    return containsReturnedFunctionValue(node.consequent) ||
      containsReturnedFunctionValue(node.alternate);
  }
  if (node.type === 'LogicalExpression') {
    return containsReturnedFunctionValue(node.left) ||
      containsReturnedFunctionValue(node.right);
  }
  if (node.type === 'SequenceExpression') {
    return containsReturnedFunctionValue(node.expressions[node.expressions.length - 1]);
  }
  if (node.type === 'AssignmentExpression' || node.type === 'AwaitExpression' ||
      node.type === 'YieldExpression') {
    return containsReturnedFunctionValue(node.right || node.argument);
  }
  return false;
}


function unresolvedReferences(ast) {
  const manager = eslintScope.analyze(structuredClone(ast), {
    ecmaVersion: 2022,
    sourceType: ast.sourceType || 'script',
    optimistic: false,
    ignoreEval: false
  });
  const unresolved = new Set();
  for (const scope of manager.scopes) {
    for (const reference of scope.references || []) {
      if (!reference.resolved) unresolved.add(reference.identifier.start + ':' + reference.identifier.end);
    }
  }
  return unresolved;
}
const bindingManagerCache = new WeakMap();
function bindingVariable(ast, identifier) {
  let manager = bindingManagerCache.get(ast);
  if (!manager) {
    manager = eslintScope.analyze(structuredClone(ast), {
      ecmaVersion: 2022,
      sourceType: ast.sourceType || 'script',
      optimistic: false,
      ignoreEval: false
    });
    bindingManagerCache.set(ast, manager);
  }
  for (const scope of manager.scopes) {
    for (const variable of scope.variables || []) {
      const ownsDeclaration = variable.identifiers?.some(item => item.start === identifier.start) ||
        variable.defs?.some(definition => definition.name?.start === identifier.start);
      const ownsReference = variable.references?.some(reference =>
        reference.identifier.start === identifier.start
      );
      if (ownsDeclaration || ownsReference) return variable;
    }
  }
  // eslint-scope may leave references to script-level function declarations in
  // the scope reference list without attaching them to variable.references.
  // Resolve that exact reference through its originating lexical scope.
  for (const scope of manager.scopes) {
    for (const reference of scope.references || []) {
      if (reference.identifier.start !== identifier.start) continue;
      if (reference.resolved) return reference.resolved;
      for (let current = reference.from; current; current = current.upper) {
        const variable = current.set?.get(identifier.name);
        if (variable) return variable;
      }
    }
  }
  return null;
}
function bindingReferences(ast, identifier) {
  const variable = bindingVariable(ast, identifier);
  if (!variable) return [];
  const manager = bindingManagerCache.get(ast);
  const references = new Map();
  for (const reference of variable.references || []) {
    references.set(reference.identifier.start + ':' + reference.identifier.end, reference);
  }
  for (const scope of manager?.scopes || []) {
    for (const reference of scope.references || []) {
      let resolved = reference.resolved || null;
      if (!resolved) {
        for (let current = reference.from; current; current = current.upper) {
          resolved = current.set?.get(reference.identifier.name) || null;
          if (resolved) break;
        }
      }
      if (resolved !== variable) continue;
      references.set(reference.identifier.start + ':' + reference.identifier.end, reference);
    }
  }
  return [...references.values()];
}
function bindingDeclarationIdentifier(ast, identifier) {
  const variable = bindingVariable(ast, identifier);
  return variable?.identifiers?.[0] || variable?.defs?.find(definition => definition.name)?.name || null;
}
function globalObjectAliasOrigin(ast, expression, unresolved, seen = new Set(), resolveLocalFunction = null) {
  // Acorn wraps optional chains in ChainExpression; inspect the underlying
  // call/member expression so helper-return provenance is not lost.
  if (expression?.type === 'ChainExpression') expression = expression.expression;
  if (['CallExpression', 'OptionalCallExpression'].includes(expression?.type) &&
      expression.callee?.type === 'Identifier') {
    const localFunction = resolveLocalFunction?.(expression.callee) || null;
    if (localFunction?.ambiguous) return { root: null, stable: false, writes: [], ambiguous: true };
    const variable = localFunction?.variable || bindingVariable(ast, expression.callee);
    if (!variable) return null;
    const declarationIdentifier = localFunction?.declarationIdentifier ||
      bindingDeclarationIdentifier(ast, expression.callee);
    if (!declarationIdentifier) return null;
    let fn = localFunction?.fn || null;
    if (!fn) {
      const functionDefinitions = [];
      visit(ast, node => {
        if (node.type === 'FunctionDeclaration' && node.id?.start === declarationIdentifier.start) {
          functionDefinitions.push(node);
        } else if (node.type === 'VariableDeclarator' &&
            node.id?.type === 'Identifier' && node.id.start === declarationIdentifier.start &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.init?.type)) {
          functionDefinitions.push(node.init);
        }
      });
      if (functionDefinitions.length !== 1) return functionDefinitions.length
        ? { root: null, stable: false, writes: [], ambiguous: true } : null;
      fn = functionDefinitions[0];
    }
    const uncertain = { root: null, stable: false, writes: [], ambiguous: true };
    if (fn.params.length !== 0 || expression.arguments.length !== 0) return uncertain;
    const marker = 'helper:' + declarationIdentifier.start;
    if (seen.has(marker)) return uncertain;
    const references = bindingReferences(ast, declarationIdentifier);
    const reads = references.filter(reference => reference.isRead());
    const writes = references.filter(reference => reference.isWrite() &&
      reference.identifier.start !== declarationIdentifier.start);
    const parents = parentByPositionFor(ast);
    if (writes.length || !reads.length || reads.some(reference => {
      const parentNode = parents.get(reference.identifier.start + ':' + reference.identifier.end);
      const parent = parentNode?.type === 'ChainExpression'
        ? parentNode.expression : parentNode;
      return reference.identifier.start >= fn.body.start &&
        reference.identifier.end <= fn.body.end ||
        !['CallExpression', 'OptionalCallExpression'].includes(parent?.type) ||
        parent.callee?.start !== reference.identifier.start ||
        parent.callee?.end !== reference.identifier.end ||
        parent.arguments.length !== 0;
    })) return uncertain;
    let returned = null, straightLine = true;
    if (fn.body.type === 'BlockStatement') {
      const statements = fn.body.body.filter(statement =>
        !(statement.type === 'ExpressionStatement' && statement.directive)
      );
      if (!statements.length || statements.at(-1).type !== 'ReturnStatement') {
        let hasReturn = false;
        visitFunctionBody(fn.body, child => { if (child.type === 'ReturnStatement' && child.argument) hasReturn = true; });
        return hasReturn ? uncertain : null;
      }
      if (statements.slice(0, -1).some(statement => statement.type !== 'VariableDeclaration' ||
          statement.kind !== 'const' ||
          statement.declarations.some(declarator => declarator.init?.type !== 'Identifier' &&
            !['CallExpression', 'OptionalCallExpression', 'ChainExpression'].includes(declarator.init?.type)))) straightLine = false;
      returned = statements.at(-1).argument;
    } else {
      returned = fn.body;
    }
    if (!returned) return null;
    if (!straightLine || !['Identifier', 'CallExpression', 'OptionalCallExpression', 'ChainExpression'].includes(returned.type)) return uncertain;
    seen.add(marker);
    return globalObjectAliasOrigin(ast, returned, unresolved, seen, resolveLocalFunction) || uncertain;
  }
  if (expression?.type !== 'Identifier') return null;
  const position = expression.start + ':' + expression.end;
  if (['globalThis', 'window', 'self'].includes(expression.name) && unresolved.has(position)) {
    return { root: expression.name, stable: true, writes: [] };
  }
  const variable = bindingVariable(ast, expression);
  if (!variable) return null;
  const declaration = variable.defs?.filter(definition =>
    definition.type === 'Variable' && definition.node?.type === 'VariableDeclarator' &&
    definition.node.id?.type === 'Identifier'
  );
  if (declaration?.length !== 1) return null;
  const declarator = declaration[0].node;
  if (declarator.init?.type !== 'Identifier' &&
        !['CallExpression', 'OptionalCallExpression', 'ChainExpression'].includes(declarator.init?.type)) return null;
  const marker = variable.identifiers?.[0]?.start + ':' + variable.identifiers?.[0]?.end;
  if (seen.has(marker)) return null;
  seen.add(marker);
  const origin = globalObjectAliasOrigin(ast, declarator.init, unresolved, seen, resolveLocalFunction);
  if (!origin) return null;
  const writes = (variable.references || []).filter(reference =>
    reference.isWrite() && reference.identifier.start !== declarator.id.start
  );
  return {
    root: origin.root,
    stable: origin.stable && writes.length === 0,
    writes: [...origin.writes, ...writes],
    declaration: declarator.id
  };
}
function reportAliasEscapes(file, ast, references, aliasName, kind, add, ignoredPositions = new Set()) {
  const readPositions = new Set(references.filter(reference => reference.isRead())
    .map(reference => reference.identifier.start + ':' + reference.identifier.end));
  const copiedPositions = new Set();
  for (const copy of aliasCopyTargets(ast, references)) {
    const source = copy.targetNode?.init || copy.targetNode;
    if (source?.type === 'Identifier') copiedPositions.add(source.start + ':' + source.end);
  }
  const parents = new Map();
  visit(ast, (node, parent) => {
    if (node.type === 'Identifier') parents.set(node.start + ':' + node.end, parent);
  });
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    if (!readPositions.has(position) || copiedPositions.has(position) || ignoredPositions.has(position)) continue;
    const parent = parents.get(position);
    const escapes = parent?.type === 'ReturnStatement' ||
      ['CallExpression', 'OptionalCallExpression'].includes(parent?.type) &&
        parent.arguments?.some(argument => argument.start === reference.identifier.start) ||
      parent?.type === 'NewExpression' && parent.arguments?.some(argument => argument.start === reference.identifier.start) ||
      parent?.type === 'Property' && parent.value?.start === reference.identifier.start ||
      parent?.type === 'ArrayExpression' && parent.elements?.some(element => element?.start === reference.identifier.start) ||
      parent?.type === 'AssignmentExpression' && parent.right?.start === reference.identifier.start &&
        parent.left?.type === 'MemberExpression';
    if (escapes) add(file, reference.identifier, kind,
      'binding ' + aliasName + ' escapes through a return, argument, container, or property store; downstream use is unresolved',
      'unresolved-alias-identity');
  }
}
function destructuredAliasEntries(pattern, propertyPath = []) {
  if (pattern?.type !== 'ObjectPattern') return [];
  const entries = [];
  for (const property of pattern.properties || []) {
    if (property.type === 'RestElement') {
      if (property.argument?.type === 'Identifier') {
        entries.push({ key: null, identifier: property.argument, propertyPath, rest: true });
      }
      continue;
    }
    if (property.type !== 'Property' || property.computed) continue;
    const key = property.key.name ?? property.key.value;
    const value = property.value?.type === 'AssignmentPattern' ? property.value.left : property.value;
    if (typeof key !== 'string') continue;
    const nextPath = [...propertyPath, key];
    if (value?.type === 'Identifier') entries.push({ key, identifier: value, propertyPath: nextPath, rest: false });
    else if (value?.type === 'ObjectPattern') entries.push(...destructuredAliasEntries(value, nextPath));
  }
  return entries;
}
const aliasCopyIndexCache = new WeakMap();
function aliasCopyIndex(ast) {
  let index = aliasCopyIndexCache.get(ast);
  if (index) return index;
  index = new Map();
  visit(ast, node => {
    let source = null, target = null, targetNode = null, initializerWriteStart = null;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
        node.init?.type === 'Identifier') {
      source = node.init;
      target = node.id;
      targetNode = node.id;
    } else if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' &&
        node.right?.type === 'Identifier') {
      source = node.right;
      target = node.left;
      targetNode = node.left;
      initializerWriteStart = node.left.start;
    }
    if (!source || !target) return;
    const declaration = initializerWriteStart === null ? target : bindingDeclarationIdentifier(ast, target);
    if (!declaration) return;
    const key = source.start + ':' + source.end;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push({ declaration, target, targetNode, initializerWriteStart });
  });
  aliasCopyIndexCache.set(ast, index);
  return index;
}
function aliasCopyTargets(ast, references) {
  const index = aliasCopyIndex(ast);
  const readPositions = new Set(references.filter(reference => reference.isRead())
    .map(reference => reference.identifier.start + ':' + reference.identifier.end));
  const copies = [];
  for (const position of readPositions) {
    for (const copy of index.get(position) || []) copies.push(copy);
  }
  return copies;
}
function reflectiveInvocationArgumentPositions(ast, unresolved) {
  const positions = new Set();
  visit(ast, node => {
    if (!['CallExpression', 'OptionalCallExpression'].includes(node.type)) return;
    const directReflectiveMethod = node.callee?.type === 'MemberExpression' &&
      node.callee.object?.type === 'Identifier' && node.callee.object.name === 'Reflect' &&
      unresolved.has(node.callee.object.start + ':' + node.callee.object.end) &&
      ['apply', 'construct'].includes(staticMemberProperty(node.callee));
    const boundMethod = ['CallExpression', 'OptionalCallExpression'].includes(node.callee?.type) &&
      node.callee.callee?.type === 'MemberExpression' &&
      staticMemberProperty(node.callee.callee) === 'bind' ? node.callee.callee.object : null;
    const boundReflectRoot = boundMethod?.type === 'MemberExpression' &&
      boundMethod.object?.type === 'Identifier' ? boundMethod.object : null;
    const boundReflectiveMethod = boundMethod?.type === 'MemberExpression' &&
      boundReflectRoot?.name === 'Reflect' &&
      unresolved.has(boundReflectRoot.start + ':' + boundReflectRoot.end) &&
      ['apply', 'construct'].includes(staticMemberProperty(boundMethod));
    if (!directReflectiveMethod && !boundReflectiveMethod) return;
    const target = node.arguments[0];
    if (target?.type === 'Identifier') positions.add(target.start + ':' + target.end);
  });
  return positions;
}
const localFunctionParameterTargetIndexCache = new WeakMap();
function localFunctionParameterTargets(ast, argumentIdentifier) {
  let index = localFunctionParameterTargetIndexCache.get(ast);
  if (!index) {
    const functions = new Map();
    visit(ast, node => {
      let declaration = null, fn = null, initializerWriteStart = null;
      if (node.type === 'FunctionDeclaration' && node.id?.type === 'Identifier') {
        declaration = node.id;
        fn = node;
      } else if (node.type === 'VariableDeclarator' &&
          node.id?.type === 'Identifier' &&
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.init?.type)) {
        declaration = node.id;
        fn = node.init;
      } else if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left?.type === 'Identifier' &&
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.right?.type)) {
        declaration = bindingDeclarationIdentifier(ast, node.left);
        fn = node.right;
        initializerWriteStart = node.left.start;
      }
      if (!declaration) return;
      const variable = bindingVariable(ast, declaration);
      if (!variable) return;
      if (!functions.has(variable)) functions.set(variable, []);
      functions.get(variable).push({ declaration, fn, initializerWriteStart });
    });
    index = new Map();
    visit(ast, node => {
      if (!['CallExpression', 'OptionalCallExpression'].includes(node.type) ||
          node.callee?.type !== 'Identifier') return;
      const calleeVariable = bindingVariable(ast, node.callee);
      if (!calleeVariable) return;
      const definitions = functions.get(calleeVariable) || [];
      if (definitions.length !== 1) return;
      const { declaration, fn, initializerWriteStart } = definitions[0];
      const writes = bindingReferences(ast, declaration).filter(reference =>
        reference.isWrite() && reference.identifier.start !== declaration.start &&
          reference.identifier.start !== initializerWriteStart);
      if (writes.length) return;
      node.arguments.forEach((argument, argumentIndex) => {
        const parameter = fn.params[argumentIndex];
        // A supplied argument overrides a simple parameter's default value, so
        // its binding identity remains the same even when the parameter has a
        // default initializer. Rest/destructured parameters are intentionally
        // excluded because they change the value shape.
        const parameterIdentifier = parameter?.type === 'AssignmentPattern'
          ? parameter.left : parameter;
        if (argument?.type !== 'Identifier' || parameterIdentifier?.type !== 'Identifier') return;
        const parameterDeclaration = bindingDeclarationIdentifier(ast, parameterIdentifier);
        if (!parameterDeclaration) return;
        const key = argument.start + ':' + argument.end;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({
          parameterDeclaration,
          parameterName: parameterIdentifier.name
        });
      });
    });
    localFunctionParameterTargetIndexCache.set(ast, index);
  }
  return index.get(argumentIdentifier.start + ':' + argumentIdentifier.end) || [];
}
function reportCodeGenerationAliasUse(file, ast, identifier, name, add, initializerWriteStart = null, unresolved = new Set(), seenBindings = new Set()) {
  const bindingMarker = identifier.start + ':' + identifier.end;
  if (seenBindings.has(bindingMarker)) return;
  seenBindings.add(bindingMarker);
  const references = bindingReferences(ast, identifier);
  const writes = references.filter(reference =>
    reference.isWrite() && reference.identifier.start !== identifier.start &&
      reference.identifier.start !== initializerWriteStart
  );
  for (const reference of writes) {
    add(file, reference.identifier, 'dynamic-code-generation-alias-reassignment',
      'binding ' + name + ' is written after its code-generation alias initializer; later identity is unresolved',
      'unresolved-alias-identity');
  }
  const callCallees = new Set(), indirectUses = reflectiveInvocationArgumentPositions(ast, unresolved);
  visit(ast, node => {
    if ((node.type === 'CallExpression' || node.type === 'OptionalCallExpression' || node.type === 'NewExpression') &&
        node.callee?.type === 'Identifier') {
      callCallees.add(node.callee.start + ':' + node.callee.end);
    }
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee?.type === 'MemberExpression' &&
        node.callee.object?.type === 'Identifier' &&
        ['call', 'apply', 'bind'].includes(staticMemberProperty(node.callee))) {
      indirectUses.add(node.callee.object.start + ':' + node.callee.object.end);
    }
  });
  const readPositions = new Set(references.filter(reference => reference.isRead())
    .map(reference => reference.identifier.start + ':' + reference.identifier.end));
  const copiedPositions = new Set();
  visit(ast, node => {
    let source = null, target = null, targetNode = null, copyWriteStart = null;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
        node.init?.type === 'Identifier') {
      source = node.init;
      target = node.id;
      targetNode = node.id;
    } else if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' &&
        node.right?.type === 'Identifier') {
      source = node.right;
      target = node.left;
      targetNode = node.left;
      copyWriteStart = node.left.start;
    }
    if (!source || !target || !readPositions.has(source.start + ':' + source.end)) return;
    copiedPositions.add(source.start + ':' + source.end);
    const targetDeclaration = copyWriteStart === null ? target : bindingDeclarationIdentifier(ast, target);
    if (!targetDeclaration) return;
    add(file, targetNode, 'dynamic-code-generation-alias',
      'binding ' + target.name + ' copies code-generation alias binding ' + name +
        '; downstream identity remains unresolved',
      'unresolved-alias-identity');
    reportCodeGenerationAliasUse(file, ast, targetDeclaration, target.name, add,
      copyWriteStart, unresolved, seenBindings);
  });
  const forwardedPositions = new Set();
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    for (const target of localFunctionParameterTargets(ast, reference.identifier)) {
      forwardedPositions.add(position);
      add(file, target.parameterDeclaration, 'dynamic-code-generation-alias-parameter-forward',
        'local function parameter ' + target.parameterName +
          ' receives code-generation alias binding ' + name +
          '; downstream API identity remains unresolved',
        'unresolved-alias-identity');
      reportCodeGenerationAliasUse(file, ast, target.parameterDeclaration,
        target.parameterName, add, null, unresolved, seenBindings);
    }
  }
  const parentByPosition = new Map();
  visit(ast, (node, parent) => {
    if (node.type === 'Identifier') parentByPosition.set(node.start + ':' + node.end, parent);
  });
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    if (callCallees.has(position)) {
      add(file, reference.identifier, 'dynamic-code-generation-alias-invocation',
        'binding ' + name + ' is used as a call/new callee; original code-generation API identity is unresolved' +
          (writes.length ? ' because the binding is reassigned' : ''),
        'unresolved-alias-identity');
    } else if (indirectUses.has(position)) {
      add(file, reference.identifier, 'dynamic-code-generation-alias-indirect-use',
        'binding ' + name + ' is used through call/apply/bind or Reflect.apply/construct; eventual execution and original API identity are unresolved',
        'unresolved-alias-identity');
    } else if (!copiedPositions.has(position) && !forwardedPositions.has(position)) {
      const parent = parentByPosition.get(position);
      const escapes = parent?.type === 'ReturnStatement' ||
        ['CallExpression', 'OptionalCallExpression'].includes(parent?.type) &&
        parent.arguments?.some(argument => argument.start === reference.identifier.start) ||
        parent?.type === 'NewExpression' && parent.arguments?.some(argument => argument.start === reference.identifier.start) ||
        parent?.type === 'Property' && parent.value?.start === reference.identifier.start ||
        parent?.type === 'ArrayExpression' && parent.elements?.some(element => element?.start === reference.identifier.start) ||
        parent?.type === 'AssignmentExpression' && parent.right?.start === reference.identifier.start &&
          parent.left?.type === 'MemberExpression';
      if (escapes) {
        add(file, reference.identifier, 'dynamic-code-generation-alias-escape',
          'binding ' + name + ' escapes through a return, call argument, or container/property store; downstream invocation is unresolved',
          'unresolved-alias-identity');
      }
    }
  }
}
function reportReflectiveMethodAliasUse(file, ast, identifier, name, api, method, add, initializerWriteStart = null, unresolved = new Set(), seenBindings = new Set()) {
  const marker = identifier.start + ':' + identifier.end;
  if (seenBindings.has(marker)) return;
  seenBindings.add(marker);
  const references = bindingReferences(ast, identifier);
  const forwardedPositions = new Set();
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    for (const target of localFunctionParameterTargets(ast, reference.identifier)) {
      forwardedPositions.add(position);
      add(file, target.parameterDeclaration, 'reflective-method-alias-parameter-forward',
        'local function parameter ' + target.parameterName +
          ' receives reflective method alias ' + name +
          '; downstream reflective behavior remains unresolved',
        'unresolved-alias-identity');
      reportReflectiveMethodAliasUse(file, ast, target.parameterDeclaration,
        target.parameterName, api, method, add, null, unresolved, seenBindings);
    }
  }
  reportAliasEscapes(file, ast, references, name, 'reflective-method-alias-escape', add, forwardedPositions);
  const writes = references.filter(reference =>
    reference.isWrite() && reference.identifier.start !== identifier.start &&
      reference.identifier.start !== initializerWriteStart
  );
  for (const copy of aliasCopyTargets(ast, references)) {
    // The recursive call records the copied binding itself; avoid emitting
    // a second observation for the same lexical alias declaration.
    reportReflectiveMethodAliasUse(file, ast, copy.declaration, copy.target.name, api, method,
      add, copy.initializerWriteStart, unresolved, seenBindings);
  }
  add(file, identifier, 'reflective-method-alias',
    'binding ' + name + ' copies ' + api + '.' + method + '; reflective behavior is retained under a local alias',
    'unresolved-alias-identity');
  const callCallees = new Set(), indirectUses = reflectiveInvocationArgumentPositions(ast, unresolved);
  visit(ast, node => {
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee?.type === 'Identifier') {
      callCallees.add(node.callee.start + ':' + node.callee.end);
    }
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee?.type === 'MemberExpression' &&
        node.callee.object?.type === 'Identifier' &&
        ['call', 'apply', 'bind'].includes(staticMemberProperty(node.callee))) {
      indirectUses.add(node.callee.object.start + ':' + node.callee.object.end);
    }
  });
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    if (callCallees.has(position)) {
      add(file, reference.identifier, 'reflective-method-alias-invocation',
        'binding ' + name + ' invokes the copied ' + api + '.' + method +
          (writes.length ? ' after a possible reassignment' : ''),
        'unresolved-alias-identity');
    } else if (indirectUses.has(position)) {
      add(file, reference.identifier, 'reflective-method-alias-indirect-use',
        'binding ' + name + ' is used through call/apply/bind for ' + api + '.' + method,
        'unresolved-alias-identity');
    }
  }
}
function reportIndirectConstructorAliasUse(file, ast, identifier, name, add, initializerWriteStart = null, unresolved = new Set(), seenBindings = new Set()) {
  const marker = identifier.start + ':' + identifier.end;
  if (seenBindings.has(marker)) return;
  seenBindings.add(marker);
  const references = bindingReferences(ast, identifier);
  const forwardedPositions = new Set();
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    for (const target of localFunctionParameterTargets(ast, reference.identifier)) {
      forwardedPositions.add(position);
      add(file, target.parameterDeclaration, 'indirect-constructor-alias-parameter-forward',
        'local function parameter ' + target.parameterName +
          ' receives member-constructor alias binding ' + name +
          '; downstream constructor identity remains unresolved',
        'unresolved-alias-identity');
      reportIndirectConstructorAliasUse(file, ast, target.parameterDeclaration,
        target.parameterName, add, null, unresolved, seenBindings);
    }
  }
  reportAliasEscapes(file, ast, references, name, 'indirect-constructor-alias-escape', add, forwardedPositions);
  const writes = references.filter(reference =>
    reference.isWrite() && reference.identifier.start !== identifier.start &&
      reference.identifier.start !== initializerWriteStart
  );
  for (const copy of aliasCopyTargets(ast, references)) {
    // The recursive call records the copied binding itself. Do not add it
    // here as well, or every copied constructor alias is counted twice.
    reportIndirectConstructorAliasUse(file, ast, copy.declaration, copy.target.name, add,
      copy.initializerWriteStart, unresolved, seenBindings);
  }
  add(file, identifier, 'indirect-constructor-alias',
    'binding ' + name + ' captures a member constructor; its constructor identity and generated-code semantics are unresolved',
    'unresolved-alias-identity');
  for (const reference of writes) {
    add(file, reference.identifier, 'indirect-constructor-alias-reassignment',
      'binding ' + name + ' is reassigned after capturing a member constructor; later identity is unresolved',
      'unresolved-alias-identity');
  }
  const callCallees = new Set(), indirectUses = reflectiveInvocationArgumentPositions(ast, unresolved);
  visit(ast, node => {
    if ((node.type === 'CallExpression' || node.type === 'OptionalCallExpression' || node.type === 'NewExpression') &&
        node.callee?.type === 'Identifier') {
      callCallees.add(node.callee.start + ':' + node.callee.end);
    }
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee?.type === 'MemberExpression' &&
        node.callee.object?.type === 'Identifier' &&
        ['call', 'apply', 'bind'].includes(staticMemberProperty(node.callee))) {
      indirectUses.add(node.callee.object.start + ':' + node.callee.object.end);
    }
  });
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const position = reference.identifier.start + ':' + reference.identifier.end;
    if (callCallees.has(position)) {
      add(file, reference.identifier, 'indirect-constructor-alias-invocation',
        'binding ' + name + ' is invoked or constructed after capturing a member constructor' +
          (writes.length ? '; the alias binding is also reassigned' : ''),
        'unresolved-alias-identity');
    } else if (indirectUses.has(position)) {
      add(file, reference.identifier, 'indirect-constructor-alias-indirect-use',
        'binding ' + name + ' is used through call/apply/bind after capturing a member constructor',
        'unresolved-alias-identity');
    }
  }
}
function reportComputedMemberAliasIdentity(file, ast, identifier, name, member, add, initializerWriteStart = null, seenBindings = new Set()) {
  const marker = identifier.start + ':' + identifier.end;
  if (seenBindings.has(marker)) return;
  seenBindings.add(marker);
  const references = bindingReferences(ast, identifier);
  const key = keyShape(member.property);
  add(file, identifier, 'computed-member-alias-identity',
    'binding ' + name + ' captures a computed member value; key shape ' + key +
      ' may select a constructor or reflective operation, so member identity remains unresolved',
    'unresolved-alias-identity');
  reportAliasEscapes(file, ast, references, name, 'computed-member-alias-escape', add);
  // An immutable-looking identifier copy does not make an unknown computed
  // member value safe. Carry the uncertainty through each local alias edge,
  // with binding-position cycle protection, just as constructor/Reflect
  // aliases are followed elsewhere in this census.
  for (const copy of aliasCopyTargets(ast, references)) {
    add(file, copy.targetNode, 'computed-member-alias-copy',
      'binding ' + copy.target.name + ' copies computed member alias ' + name +
        '; selected member identity remains unresolved',
      'unresolved-alias-identity');
    reportComputedMemberAliasIdentity(file, ast, copy.declaration, copy.target.name,
      member, add, copy.initializerWriteStart, seenBindings);
  }
  for (const reference of references) {
    if (reference.isWrite() && reference.identifier.start !== identifier.start &&
        reference.identifier.start !== initializerWriteStart) {
      add(file, reference.identifier, 'computed-member-alias-reassignment',
        'binding ' + name + ' is reassigned after a computed member read; later identity is unresolved',
        'unresolved-alias-identity');
    }
    if (!reference.isRead()) continue;
    const parent = parentByPositionFor(ast).get(reference.identifier.start + ':' + reference.identifier.end);
    if ((parent?.type === 'CallExpression' || parent?.type === 'OptionalCallExpression' ||
         parent?.type === 'NewExpression') &&
        parent.callee?.start === reference.identifier.start &&
        parent.callee?.end === reference.identifier.end) {
      add(file, reference.identifier, 'computed-member-alias-invocation',
        'binding ' + name + ' is invoked or constructed after a computed member read; target identity is unresolved',
        'unresolved-alias-identity');
    }
  }
}
function reportReflectiveAliasUse(file, ast, identifier, name, add, initializerWriteStart = null, seenBindings = new Set()) {
  const marker = identifier.start + ':' + identifier.end;
  if (seenBindings.has(marker)) return;
  seenBindings.add(marker);
  const references = bindingReferences(ast, identifier);
  reportAliasEscapes(file, ast, references, name, 'reflective-alias-escape', add);
  const writes = references.filter(reference =>
    reference.isWrite() && reference.identifier.start !== identifier.start &&
      reference.identifier.start !== initializerWriteStart
  );
  for (const copy of aliasCopyTargets(ast, references)) {
    add(file, copy.targetNode, 'reflective-alias',
      'binding ' + copy.target.name + ' copies Reflect alias binding ' + name,
      'unresolved-alias-identity');
    reportReflectiveAliasUse(file, ast, copy.declaration, copy.target.name, add,
      copy.initializerWriteStart, seenBindings);
  }
  for (const reference of writes) {
    add(file, reference.identifier, 'reflective-alias-reassignment',
      'binding ' + name + ' is reassigned after copying the global Reflect object; later reflective identity is unresolved',
      'unresolved-alias-identity');
  }
  const memberCalls = new Map();
  visit(ast, node => {
    if (!['CallExpression', 'OptionalCallExpression'].includes(node.type) ||
        node.callee?.type !== 'MemberExpression' ||
        node.callee.object?.type !== 'Identifier') return;
    memberCalls.set(node.callee.object.start + ':' + node.callee.object.end, node.callee);
  });
  for (const reference of references) {
    if (!reference.isRead()) continue;
    const member = memberCalls.get(reference.identifier.start + ':' + reference.identifier.end);
    if (!member) continue;
    const property = staticMemberProperty(member);
    add(file, reference.identifier, 'reflective-alias-operation',
      'binding ' + name + ' invokes Reflect' + (property ? '.' + property : ' through a computed property') +
        '; property access or invocation may bypass ordinary static-use analysis' +
        (writes.length ? '; the alias binding is also reassigned' : ''),
      'unresolved-alias-identity');
  }
}
function bindingPatternHasName(pattern, name) {
  if (!pattern) return false;
  if (pattern.type === 'Identifier') return pattern.name === name;
  if (pattern.type === 'RestElement') return bindingPatternHasName(pattern.argument, name);
  if (pattern.type === 'AssignmentPattern') return bindingPatternHasName(pattern.left, name);
  if (pattern.type === 'ArrayPattern') return pattern.elements.some(item => bindingPatternHasName(item, name));
  if (pattern.type === 'ObjectPattern') return pattern.properties.some(property =>
    property.type === 'RestElement'
      ? bindingPatternHasName(property.argument, name)
      : bindingPatternHasName(property.value, name)
  );
  return false;
}
function visitBindingIdentifiers(pattern, callback) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    callback(pattern);
    return;
  }
  if (pattern.type === 'RestElement') return visitBindingIdentifiers(pattern.argument, callback);
  if (pattern.type === 'AssignmentPattern') return visitBindingIdentifiers(pattern.left, callback);
  if (pattern.type === 'ArrayPattern') {
    for (const item of pattern.elements) visitBindingIdentifiers(item, callback);
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties) {
      visitBindingIdentifiers(property.type === 'RestElement' ? property.argument : property.value, callback);
    }
  }
}
function hasLexicalBindingNamed(ast, name) {
  let found = false;
  visit(ast, node => {
    if (node.type === 'VariableDeclarator' && bindingPatternHasName(node.id, name)) found = true;
    if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
      if (node.id?.name === name || (node.params || []).some(parameter => bindingPatternHasName(parameter, name))) found = true;
    }
    if (['ClassDeclaration', 'ClassExpression'].includes(node.type) && node.id?.name === name) found = true;
    if (node.type === 'CatchClause' && bindingPatternHasName(node.param, name)) found = true;
    if (node.type === 'ImportDeclaration' &&
        (node.specifiers || []).some(specifier => specifier.local?.name === name)) found = true;
  });
  return found;
}
function hasTopLevelLexicalBindingNamed(ast, name) {
  return ast.body.some(statement => {
    if (statement.type === 'VariableDeclaration') {
      return statement.declarations.some(declaration => bindingPatternHasName(declaration.id, name));
    }
    if (['FunctionDeclaration', 'ClassDeclaration'].includes(statement.type)) {
      return statement.id?.name === name;
    }
    if (statement.type === 'ImportDeclaration') {
      return (statement.specifiers || []).some(specifier => specifier.local?.name === name);
    }
    return false;
  });
}
function hasProgramBindingNamed(ast, name) {
  if (hasTopLevelLexicalBindingNamed(ast, name)) return true;
  let found = false;
  const visitProgramScope = node => {
    if (!node || found || typeof node !== 'object') return;
    if (node !== ast && (
      /Function(?:Declaration|Expression)$/.test(node.type) ||
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'ClassDeclaration' ||
      node.type === 'ClassExpression'
    )) return;
    if (node.type === 'VariableDeclaration' && node.kind === 'var' &&
        node.declarations.some(declaration => bindingPatternHasName(declaration.id, name))) {
      found = true;
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'start', 'end', 'range'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(visitProgramScope);
      else if (value && typeof value === 'object' && typeof value.type === 'string') visitProgramScope(value);
    }
  };
  visitProgramScope(ast);
  return found;
}
function functionDeclaresName(fn, name) {
  if (fn.params.some(parameter => bindingPatternHasName(parameter, name))) return true;
  let declared = false;
  visit(fn.body, node => {
    if (node.type === 'VariableDeclarator' && bindingPatternHasName(node.id, name)) declared = true;
    if (['FunctionDeclaration', 'ClassDeclaration'].includes(node.type) && node.id?.name === name) declared = true;
    if (node.type === 'CatchClause' && bindingPatternHasName(node.param, name)) declared = true;
  });
  return declared;
}
function visitFunctionBody(node, fn, capturedName = null) {
  function descend(current, root = false) {
    if (!current || typeof current !== 'object' || typeof current.type !== 'string') return;
    if (!root && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(current.type) &&
        (!capturedName || functionDeclaresName(current, capturedName))) return;
    fn(current);
    for (const [key, value] of Object.entries(current)) {
      if (['loc', 'start', 'end', 'range'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(child => descend(child));
      else if (value && typeof value.type === 'string') descend(value);
    }
  }
  descend(node, true);
}
const parentPositionCache = new WeakMap();
function parentByPositionFor(ast) {
  let parents = parentPositionCache.get(ast);
  if (!parents) {
    parents = new Map();
    visit(ast, (node, parent) => {
      if (node.type === 'Identifier') parents.set(node.start + ':' + node.end, parent);
    });
    parentPositionCache.set(ast, parents);
  }
  return parents;
}
function nativePromiseIntrinsicsAreUnmodified(ast) {
  const promiseAliases = new Set(['Promise']);
  const prototypeAliases = new Set(['Promise.prototype']);
  const globalAliases = new Set(['globalThis', 'window', 'self']);
  const descriptorMethods = new Set([
    'defineProperty', 'defineProperties', 'assign', 'setPrototypeOf',
    'freeze', 'seal', 'preventExtensions'
  ]);
  const reflectiveMutationMethods = new Set(['set', 'defineProperty', 'deleteProperty']);
  const nodes = [];
  const staticPath = node => node?.type === 'Identifier' ? node.name : memberName(node);
  visit(ast, node => nodes.push(node));

  // Resolve simple immutable aliases before checking writes. Iterate to a
  // fixed point so chains such as P -> NativePromise -> constructor are
  // handled without depending on declaration order.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
        const name = node.id.name;
        const source = staticPath(node.init);
        if (promiseAliases.has(source) || source === 'globalThis.Promise' ||
            source === 'window.Promise' || source === 'self.Promise') {
          if (!promiseAliases.has(name)) { promiseAliases.add(name); changed = true; }
        }
        if (prototypeAliases.has(source) || promiseAliases.has(source?.replace(/\.prototype$/, '')) &&
            source?.endsWith('.prototype')) {
          if (!prototypeAliases.has(name)) { prototypeAliases.add(name); changed = true; }
        }
        if (globalAliases.has(source) && !globalAliases.has(name)) {
          globalAliases.add(name);
          changed = true;
        }
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern') {
        const source = staticPath(node.init);
        if (source) {
          for (const entry of destructuredAliasEntries(node.id)) {
            const name = entry.identifier.name;
            const sourcePath = [source, ...entry.propertyPath].join('.');
            if (promiseAliases.has(sourcePath) ||
                [...globalAliases].some(root => sourcePath === root + '.Promise')) {
              if (!promiseAliases.has(name)) { promiseAliases.add(name); changed = true; }
            }
            if (prototypeAliases.has(sourcePath) ||
                promiseAliases.has(sourcePath.replace(/\.prototype$/, '')) &&
                  sourcePath.endsWith('.prototype')) {
              if (!prototypeAliases.has(name)) { prototypeAliases.add(name); changed = true; }
            }
            if (globalAliases.has(sourcePath) && !globalAliases.has(name)) {
              globalAliases.add(name);
              changed = true;
            }
          }
        }
      }
    }
  }

  const isGlobalPromisePath = value =>
    typeof value === 'string' && [...globalAliases].some(root => value === root + '.Promise');
  const isPromisePath = value =>
    typeof value === 'string' && (
      [...promiseAliases].some(alias => value === alias || value.startsWith(alias + '.')) ||
      [...prototypeAliases].some(alias => value === alias || value.startsWith(alias + '.')) ||
      isGlobalPromisePath(value)
    );
  let mutated = false;
  for (const node of nodes) {
    if (mutated) break;
    if (node.type === 'AssignmentExpression') {
      const target = staticPath(node.left);
      if (isGlobalPromisePath(target) || isPromisePath(target) ||
          node.left?.type === 'Identifier' && (promiseAliases.has(node.left.name) ||
            prototypeAliases.has(node.left.name) || globalAliases.has(node.left.name))) {
        mutated = true;
        break;
      }
    }
    if ((node.type === 'UpdateExpression' ||
         node.type === 'UnaryExpression' && node.operator === 'delete') &&
        isPromisePath(staticPath(node.argument))) {
      mutated = true;
      break;
    }
    if (!['CallExpression', 'OptionalCallExpression'].includes(node.type)) continue;
    const method = staticMemberProperty(node.callee);
    const root = rootIdentifier(node.callee);
    if (!root || !['Object', 'Reflect'].includes(root.name)) continue;
    if (root.name === 'Object' && !descriptorMethods.has(method)) continue;
    if (root.name === 'Reflect' && !reflectiveMutationMethods.has(method)) continue;
    if (isPromisePath(staticPath(node.arguments[0]))) {
      mutated = true;
      break;
    }
    // Defining the global Promise property through a descriptor API is also
    // an intrinsic replacement, even though the target is the global object.
    const property = node.arguments[1];
    const propertyName = property?.type === 'Literal' ? property.value :
      property?.type === 'StringLiteral' ? property.value : null;
    if (propertyName === 'Promise' && globalAliases.has(rootIdentifier(node.arguments[0])?.name)) {
      mutated = true;
      break;
    }
  }
  return !mutated;
}
function isClosedNativePromiseQueueCallback(ast, parameterIdentifier, callbackCall) {
  const callee = callbackCall?.callee;
  const queueIdentifier = callee?.type === 'MemberExpression' && !callee.computed &&
    staticMemberProperty(callee) === 'then' ? callee.object : null;
  const parameterReferencePositions = new Set(bindingReferences(ast, parameterIdentifier)
    .filter(reference => reference.identifier.start !== parameterIdentifier.start)
    .map(reference => reference.identifier.start + ':' + reference.identifier.end));
  if (queueIdentifier?.type !== 'Identifier' ||
      !callbackCall.arguments.some(argument =>
        argument.type === 'Identifier' &&
        parameterReferencePositions.has(argument.start + ':' + argument.end))) return false;

  const queueName = queueIdentifier.name;
  const topLevelQueueDeclarations = ast.body.flatMap(statement =>
    statement.type === 'VariableDeclaration'
      ? statement.declarations.filter(declaration =>
          declaration.id?.type === 'Identifier' && declaration.id.name === queueName)
      : []);
  if (topLevelQueueDeclarations.length !== 1) return false;
  const queueDeclaration = topLevelQueueDeclarations[0];
  const queueStatement = ast.body.find(statement =>
    statement.type === 'VariableDeclaration' &&
    statement.declarations.includes(queueDeclaration));
  const queueInit = queueDeclaration.init;
  const promiseRoot = rootIdentifier(queueInit?.callee);
  if (queueStatement?.kind !== 'let' || queueStatement.declarations.length !== 1 ||
      queueInit?.type !== 'CallExpression' ||
      queueInit.callee?.type !== 'MemberExpression' || queueInit.callee.computed ||
      staticMemberProperty(queueInit.callee) !== 'resolve' ||
      promiseRoot?.name !== 'Promise' || hasProgramBindingNamed(ast, 'Promise') ||
      queueInit.arguments.length !== 0 || !nativePromiseIntrinsicsAreUnmodified(ast)) {
    return false;
  }

  const wrappers = ast.body.filter(statement =>
    statement.type === 'FunctionDeclaration' &&
    statement.params.some(parameter => {
      const identifier = parameter?.type === 'AssignmentPattern' ? parameter.left : parameter;
      return identifier?.type === 'Identifier' &&
        identifier.start === parameterIdentifier.start &&
        identifier.end === parameterIdentifier.end;
    }));
  if (wrappers.length !== 1) {
    return false;
  }
  const wrapper = wrappers[0];
  const statements = wrapper.body?.body || [];
  if (statements.length !== 3 ||
      statements[0].type !== 'VariableDeclaration' ||
      statements[0].kind !== 'const' || statements[0].declarations.length !== 1 ||
      statements[1].type !== 'ExpressionStatement' ||
      statements[1].expression?.type !== 'AssignmentExpression' ||
      statements[1].expression.operator !== '=' ||
      statements[2].type !== 'ReturnStatement') {
    return false;
  }

  const resultDeclaration = statements[0].declarations[0];
  const resultIdentifier = resultDeclaration.id;
  const resultInit = resultDeclaration.init;
  const queueUpdate = statements[1].expression;
  const queueUpdateCall = queueUpdate.right;
  const recoveryMethod = queueUpdateCall?.callee?.type === 'MemberExpression' &&
    !queueUpdateCall.callee.computed ? staticMemberProperty(queueUpdateCall.callee) : null;
  const resultRoot = ['then', 'catch'].includes(recoveryMethod)
    ? queueUpdateCall.callee.object : null;
  const recoveryCallbacks = queueUpdateCall?.arguments || [];
  const isThenRecoveryCallback = callback =>
    callback?.type === 'ArrowFunctionExpression' &&
    callback.params.length === 0 &&
    callback.body?.type === 'Identifier' &&
    callback.body.name === 'undefined';
  const isCatchRecoveryCallback = callback =>
    callback?.type === 'ArrowFunctionExpression' &&
    callback.params.length === 0 &&
    callback.body?.type === 'BlockStatement' &&
    callback.body.body.length === 0;
  const hasClosedRecovery =
    recoveryMethod === 'then' && recoveryCallbacks.length === 2 &&
      recoveryCallbacks.every(isThenRecoveryCallback) ||
    recoveryMethod === 'catch' && recoveryCallbacks.length === 1 &&
      isCatchRecoveryCallback(recoveryCallbacks[0]);

  if (resultIdentifier?.type !== 'Identifier' ||
      resultInit !== callbackCall ||
      resultInit.callee?.type !== 'MemberExpression' ||
      resultInit.callee.computed ||
      staticMemberProperty(resultInit.callee) !== 'then' ||
      resultInit.callee.object?.type !== 'Identifier' ||
      resultInit.callee.object.name !== queueName ||
      resultInit.arguments.length !== 2 ||
      resultInit.arguments.some(argument =>
        argument.type !== 'Identifier' ||
        !parameterReferencePositions.has(argument.start + ':' + argument.end)) ||
      queueUpdate.left?.type !== 'Identifier' ||
      queueUpdate.left.name !== queueName ||
      resultRoot?.type !== 'Identifier' ||
      resultRoot.name !== resultIdentifier.name ||
      !hasClosedRecovery ||
      statements[2].argument?.type !== 'Identifier' ||
      statements[2].argument.name !== resultIdentifier.name) {
    return false;
  }

  const parameterReferences = bindingReferences(ast, parameterIdentifier)
    .filter(reference => reference.identifier.start !== parameterIdentifier.start);
  if (parameterReferences.length !== 2 ||
      parameterReferences.some(reference => !reference.isRead() ||
        !resultInit.arguments.some(argument =>
          argument.start === reference.identifier.start &&
          argument.end === reference.identifier.end))) return false;

  const queueReferences = bindingReferences(ast, queueDeclaration.id)
    .filter(reference => reference.identifier.start !== queueDeclaration.id.start);
  if (queueReferences.length !== 2 ||
      !queueReferences.some(reference => reference.isRead() &&
        reference.identifier.start === resultInit.callee.object.start) ||
      !queueReferences.some(reference => reference.isWrite() &&
        reference.identifier.start === queueUpdate.left.start)) {
    return false;
  }

  const resultReferences = bindingReferences(ast, resultIdentifier)
    .filter(reference => reference.identifier.start !== resultIdentifier.start);
  if (resultReferences.length !== 2 ||
      !resultReferences.some(reference => reference.isRead() &&
        reference.identifier.start === resultRoot.start) ||
      !resultReferences.some(reference => reference.isRead() &&
        reference.identifier.start === statements[2].argument.start)) {
    return false;
  }

  return true;
}
function callbackParameterIsInvoked(ast, parameter, unresolved = new Set()) {
  const identifier = parameter?.type === 'AssignmentPattern' ? parameter.left : parameter;
  if (identifier?.type !== 'Identifier') return false;
  const parents = parentByPositionFor(ast);
  const queue = [identifier], seen = new Set();
  while (queue.length) {
    const current = queue.shift();
    const marker = current.start + ':' + current.end;
    if (seen.has(marker)) continue;
    seen.add(marker);
    const references = bindingReferences(ast, current);
    const writes = references.filter(reference =>
      reference.isWrite() && reference.identifier.start !== current.start
    );
    if (writes.length) continue;
    for (const copy of aliasCopyTargets(ast, references)) queue.push(copy.declaration);
    for (const reference of references) {
      if (!reference.isRead()) continue;
      const position = reference.identifier.start + ':' + reference.identifier.end;
      const parent = parents.get(position);
      if ((['CallExpression', 'OptionalCallExpression'].includes(parent?.type) || parent?.type === 'NewExpression') &&
          parent.callee?.start === reference.identifier.start &&
          parent.callee?.end === reference.identifier.end) return true;
      if (['CallExpression', 'OptionalCallExpression'].includes(parent?.type) &&
          parent.arguments.some(argument => argument.start === reference.identifier.start &&
            argument.end === reference.identifier.end) &&
          parent.callee?.type === 'MemberExpression' &&
          staticMemberProperty(parent.callee) === 'then' &&
          parent.callee.object?.type === 'CallExpression' &&
          parent.callee.object.callee?.type === 'MemberExpression' &&
          parent.callee.object.callee.object?.type === 'Identifier' &&
          parent.callee.object.callee.object.name === 'Promise' &&
          !hasLexicalBindingNamed(ast, 'Promise') &&
          staticMemberProperty(parent.callee.object.callee) === 'resolve') return true;
      if (['CallExpression', 'OptionalCallExpression'].includes(parent?.type) &&
          parent.arguments.some(argument => argument.start === reference.identifier.start &&
            argument.end === reference.identifier.end) &&
          isClosedNativePromiseQueueCallback(ast, identifier, parent)) return true;
    }
  }
  return false;
}
function needsScopeAnalysis(ast) {
  let needed = false;
  const descriptorMethods = new Set([
    'defineProperty', 'defineProperties', 'setPrototypeOf', 'assign', 'create',
    'freeze', 'seal', 'preventExtensions'
  ]);
  visit(ast, node => {
    if (needed) return;
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee.type === 'Identifier' && KNOWN_GLOBAL_CALLBACK_APIS.has(node.callee.name)) {
      needed = true;
      return;
    }
    if ((node.type === 'NewExpression' || node.type === 'CallExpression' || node.type === 'OptionalCallExpression') &&
        node.callee.type === 'Identifier' &&
        ['Proxy', 'eval', 'Function', 'MutationObserver'].includes(node.callee.name)) {
      needed = true;
      return;
    }
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee?.type === 'MemberExpression' && staticMemberProperty(node.callee) === 'then' &&
        node.callee.object?.type === 'CallExpression' &&
        node.callee.object.callee?.type === 'MemberExpression' &&
        rootIdentifier(node.callee.object.callee)?.name === 'Promise' &&
        staticMemberProperty(node.callee.object.callee) === 'resolve') {
      needed = true;
      return;
    }
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee.type === 'MemberExpression') {
      const root = rootIdentifier(node.callee);
      const property = node.callee.computed
        ? (node.callee.property.type === 'Literal' ? String(node.callee.property.value) : null)
        : node.callee.property.name;
      if (root?.name === 'Reflect' || (root?.name === 'Object' && descriptorMethods.has(property))) {
        needed = true;
      }
    }
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
        node.callee.type === 'MemberExpression' && node.callee.object.type === 'Identifier' &&
        ['globalThis', 'window', 'self'].includes(node.callee.object.name) &&
        ['eval', 'Function'].includes(staticMemberProperty(node.callee))) {
      needed = true;
    }
    if ((node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' &&
          node.init?.type === 'CallExpression' ||
         node.type === 'AssignmentExpression' && node.left?.type === 'ObjectPattern' &&
          node.right?.type === 'CallExpression') &&
        destructuredAliasEntries(node.type === 'VariableDeclarator' ? node.id : node.left)
          .some(entry => entry.key === 'constructor')) {
      needed = true;
    }
    if ((node.type === 'VariableDeclarator' && node.id?.type === 'ArrayPattern' &&
          node.init?.type === 'ArrayExpression' ||
         node.type === 'AssignmentExpression' && node.left?.type === 'ArrayPattern' &&
          node.right?.type === 'ArrayExpression') &&
        (node.type === 'VariableDeclarator' ? node.init : node.right).elements.some(element => {
          const value = element?.type === 'AssignmentPattern' ? element.right : element;
          return value?.type === 'MemberExpression' &&
            (value.property?.name === 'constructor' ||
             value.object?.type === 'Identifier' &&
             ['Reflect', 'Object', 'globalThis', 'window', 'self'].includes(value.object.name));
        })) {
      needed = true;
    }
    if ((node.type === 'ReturnStatement' && node.argument?.type === 'Identifier' &&
         ['globalThis', 'window', 'self'].includes(node.argument.name)) ||
        (['ArrowFunctionExpression', 'FunctionExpression'].includes(node.type) &&
         node.body?.type === 'Identifier' && ['globalThis', 'window', 'self'].includes(node.body.name))) {
      needed = true;
    }
    if (node.type === 'VariableDeclarator' &&
        ((node.init?.type === 'Identifier' && ['eval', 'Function', 'Reflect', 'Object', 'globalThis', 'window', 'self'].includes(node.init.name)) ||
         (node.init?.type === 'MemberExpression' && node.init.object?.type === 'Identifier' &&
          ['globalThis', 'window', 'self'].includes(node.init.object.name) &&
          ['eval', 'Function'].includes(staticMemberProperty(node.init))) ||
         (node.init?.type === 'MemberExpression' && node.init.object?.type === 'Identifier' &&
          (node.init.object.name === 'Reflect' ||
           node.init.object.name === 'Object' && descriptorMethods.has(staticMemberProperty(node.init)))) ||
         (node.id?.type === 'ObjectPattern' && node.init?.type === 'Identifier' &&
          ['globalThis', 'window', 'self', 'Reflect', 'Object'].includes(node.init.name)))) {
      needed = true;
    }
    if (node.type === 'AssignmentExpression' && node.right?.type === 'Identifier' &&
        ['eval', 'Function', 'Reflect', 'Object', 'globalThis', 'window', 'self'].includes(node.right.name)) {
      needed = true;
    }
    if (node.type === 'AssignmentExpression' && node.right?.type === 'MemberExpression' &&
        node.right.object?.type === 'Identifier' &&
        (['globalThis', 'window', 'self'].includes(node.right.object.name) &&
          ['eval', 'Function'].includes(staticMemberProperty(node.right)) ||
         node.right.object.name === 'Reflect' ||
         node.right.object.name === 'Object' && descriptorMethods.has(staticMemberProperty(node.right)))) {
      needed = true;
    }
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
        node.left.object.type === 'Identifier' && node.left.object.name === 'Object') {
      const property = node.left.computed
        ? (node.left.property.type === 'Literal' ? String(node.left.property.value) : null)
        : node.left.property.name;
      if (property === 'setPrototypeOf') needed = true;
    }
  });
  return needed;
}
function rootIdentifier(node) {
  while (node && node.type === 'MemberExpression') node = node.object;
  return node?.type === 'Identifier' ? node : null;
}
function staticMemberProperty(node) {
  if (!node || node.type !== 'MemberExpression') return null;
  if (!node.computed && node.property.type === 'Identifier') return node.property.name;
  if (node.computed && node.property.type === 'Literal' &&
      (typeof node.property.value === 'string' || typeof node.property.value === 'number')) {
    return String(node.property.value);
  }
  return null;
}
function memberName(node) {
  if (!node || node.type !== 'MemberExpression') return null;
  const property = node.computed
    ? (node.property.type === 'Literal' ? String(node.property.value) : null)
    : node.property.name;
  const object = node.object.type === 'Identifier' ? node.object.name :
    node.object.type === 'MemberExpression' ? memberName(node.object) : null;
  return object && property !== null ? object + '.' + property : property;
}
function keyShape(node) {
  if (!node) return 'unknown';
  if (node.type === 'Identifier') return 'identifier-derived';
  if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') return 'call-generated';
  if (node.type === 'BinaryExpression' && node.operator === '+') return 'concatenated';
  if (node.type === 'TemplateLiteral' && node.expressions.length) return 'template-interpolated';
  if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') return 'branched';
  return 'computed-expression';
}
function isClosedLocalIifeFunctionFactoryReturn(ast, returnStatement) {
  const returnedFunction = returnStatement?.argument;
  if (!['FunctionExpression', 'ArrowFunctionExpression'].includes(returnedFunction?.type)) return false;

  const factories = [];
  visit(ast, node => {
    if (!['FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
    const returns = [];
    visitFunctionBody(node, child => {
      if (child.type === 'ReturnStatement') returns.push(child);
    });
    if (returns.length === 1 && returns[0] === returnStatement) factories.push(node);
  });
  if (factories.length !== 1) return false;
  const factory = factories[0];

  const invocations = [];
  visit(ast, node => {
    if (['CallExpression', 'OptionalCallExpression'].includes(node.type) && node.callee === factory) invocations.push(node);
  });
  if (invocations.length !== 1 || invocations[0].arguments.length !== 0) return false;
  const invocation = invocations[0];

  const declarators = [];
  visit(ast, node => {
    if (node.type === 'VariableDeclarator' && node.init === invocation) declarators.push(node);
  });
  if (declarators.length !== 1 || declarators[0].id?.type !== 'Identifier') return false;
  const declarator = declarators[0];
  const variableDeclarations = [];
  visit(ast, node => {
    if (node.type === 'VariableDeclaration' && node.declarations.includes(declarator)) {
      variableDeclarations.push(node);
    }
  });
  if (variableDeclarations.length !== 1 ||
      variableDeclarations[0].kind !== 'const' ||
      variableDeclarations[0].declarations.length !== 1) return false;
  const parents = parentByPositionFor(ast);

  const references = bindingReferences(ast, declarator.id)
    .filter(reference => reference.identifier.start !== declarator.id.start);
  if (!references.length || references.some(reference => {
    if (!reference.isRead()) return true;
    const parent = parents.get(reference.identifier.start + ':' + reference.identifier.end);
    return parent?.type !== 'CallExpression' || parent.callee?.start !== reference.identifier.start || parent.callee?.end !== reference.identifier.end;
  })) return false;

  return true;
}




function analyze(root = path.resolve(__dirname, '..')) {
  const files = walk(root), observations = [], parseErrors = [];
  let scopeAnalysisFiles = 0;
  const add = (file, node, kind, detail, certainty = 'unresolved-runtime-semantics') => observations.push({
    file: path.relative(root, file).split(path.sep).join('/'),
    line: node.loc?.start.line || null, kind, detail, certainty
  });
  for (const file of files) {
    let ast;
    try { ast = parse(file); } catch (error) { parseErrors.push({ file: path.relative(root, file), error: error.message }); continue; }
    let unresolved = new Set();
    if (needsScopeAnalysis(ast)) {
      scopeAnalysisFiles += 1;
      try { unresolved = unresolvedReferences(ast); }
      catch (error) { parseErrors.push({ file: path.relative(root, file), error: 'Scope analysis failed: ' + error.message }); continue; }
    }
    // CDP sessions expose a documented EventEmitter-style .on(event, listener) contract.
    // MutationObserver.observe(target, options) is not a callback-registration API; its
    // callback belongs to the constructor. Track only direct, unshadowed global instances.
    // Leave unrelated .on() and .observe() receivers conservative.
    const relativeFile = path.relative(root, file).split(path.sep).join('/');
    const isPlaywrightBrowserSpec = relativeFile.startsWith('tests/browser/') &&
      /\.spec\.[cm]?js$/.test(relativeFile);
    const cdpSessionNames = new Set();
    const mutationObserverNames = new Set();
    const invalidMutationObserverNames = new Set();
    const playwrightEventEmitterNames = new Set();
    const playwrightPopupPromiseNames = new Set();
    const localCallbackFunctions = new Map();
    const nodeHttpModuleNames = new Set();
    const nodeHttpCreateServerNames = new Set();
    const nodeSpawnFactoryNames = new Set();
    const nodeEventEmitterNames = new Set();
    const nodeEventEmitterMemberPaths = new Set();
    const customThenableClassNames = new Set();
    const customThenableNames = new Set();
    const reassignedThenableNames = new Set();
    const propertyName = property => property?.computed
      ? property.key?.type === 'Literal' ? String(property.key.value) : null
      : property?.key?.type === 'Identifier' ? property.key.name
        : property?.key?.type === 'Literal' ? String(property.key.value) : null;
    const hasThenMethod = expression => expression?.type === 'ObjectExpression' &&
      expression.properties.some(property => propertyName(property) === 'then' &&
        (property.method || ['FunctionExpression', 'ArrowFunctionExpression'].includes(property.value?.type)));
    const staticMemberPath = expression => {
      if (expression?.type === 'Identifier') return expression.name;
      if (expression?.type === 'MemberExpression' && !expression.computed) {
        const parent = staticMemberPath(expression.object);
        return parent ? parent + '.' + expression.property.name : null;
      }
      return null;
    };
    const isGlobalMutationObserverConstruction = expression =>
      expression?.type === 'NewExpression' &&
      expression.callee?.type === 'Identifier' &&
      expression.callee.name === 'MutationObserver' &&
      unresolved.has(expression.callee.start + ':' + expression.callee.end);
    const isNullLiteral = expression =>
      expression?.type === 'Literal' && expression.value === null;
    visit(ast, node => {
      if (node.type === 'ClassDeclaration' && node.id?.name &&
          node.body.body.some(method => propertyName(method) === 'then')) {
        customThenableClassNames.add(node.id.name);
      }
    });
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        if (hasThenMethod(node.init) ||
            node.init?.type === 'NewExpression' && node.init.callee?.type === 'Identifier' &&
              customThenableClassNames.has(node.init.callee.name)) customThenableNames.add(node.id.name);
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        if (hasThenMethod(node.right) ||
            node.right?.type === 'NewExpression' && node.right.callee?.type === 'Identifier' &&
              customThenableClassNames.has(node.right.callee.name)) customThenableNames.add(node.left.name);
        else reassignedThenableNames.add(node.left.name);
      }
    });
    for (const name of reassignedThenableNames) customThenableNames.delete(name);
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        if (node.init?.type === 'AwaitExpression' &&
            node.init.argument?.type === 'CallExpression' &&
            node.init.argument.callee?.type === 'MemberExpression' &&
            !node.init.argument.callee.computed &&
            node.init.argument.callee.property.name === 'newBrowserCDPSession') {
          cdpSessionNames.add(node.id.name);
        }
        if (isGlobalMutationObserverConstruction(node.init)) mutationObserverNames.add(node.id.name);
        else if (node.init && !isNullLiteral(node.init)) invalidMutationObserverNames.add(node.id.name);
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        if (isGlobalMutationObserverConstruction(node.right)) mutationObserverNames.add(node.left.name);
        else if (!isNullLiteral(node.right)) invalidMutationObserverNames.add(node.left.name);
      }
    });
    for (const name of invalidMutationObserverNames) mutationObserverNames.delete(name);

    // Playwright test fixtures expose Page and BrowserContext EventEmitter-style
    // contracts. Follow fixture destructuring, popup Page results, and the
    // BrowserContext 'serviceworker' callback parameter; keep unrelated .on()
    // receivers uncertain.
    visit(ast, node => {
      if (node.type === 'ImportDeclaration') {
        const moduleName = node.source.value;
        if (['node:http', 'http'].includes(moduleName)) {
          for (const specifier of node.specifiers) {
            if (specifier.type === 'ImportDefaultSpecifier') nodeHttpModuleNames.add(specifier.local.name);
            if (specifier.type === 'ImportSpecifier' && (specifier.imported.name || specifier.imported.value) === 'createServer') {
              nodeHttpCreateServerNames.add(specifier.local.name);
            }
          }
        }
        if (['node:child_process', 'child_process'].includes(moduleName)) {
          for (const specifier of node.specifiers) {
            if (specifier.type === 'ImportSpecifier' && (specifier.imported.name || specifier.imported.value) === 'spawn') {
              nodeSpawnFactoryNames.add(specifier.local.name);
            }
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(node.init?.type)) {
          localCallbackFunctions.set(node.id.name, node.init);
        }
        if (node.init?.type === 'CallExpression' && node.init.callee?.type === 'Identifier' &&
            node.init.callee.name === 'require' && node.init.arguments[0]?.type === 'Literal') {
          const moduleName = node.init.arguments[0].value;
          if (['node:http', 'http'].includes(moduleName)) nodeHttpModuleNames.add(node.id.name);
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' &&
          node.init?.type === 'CallExpression' && node.init.callee?.type === 'Identifier' &&
          node.init.callee.name === 'require' && node.init.arguments[0]?.type === 'Literal' &&
          ['node:child_process', 'child_process'].includes(node.init.arguments[0].value)) {
        for (const property of node.id.properties) {
          if (property.type !== 'Property' || property.computed) continue;
          if ((property.key.name || property.key.value) === 'spawn' && property.value?.type === 'Identifier') {
            nodeSpawnFactoryNames.add(property.value.name);
          }
        }
      }
      if (isPlaywrightBrowserSpec && node.type === 'CallExpression' &&
          node.callee.type === 'Identifier' && node.callee.name === 'test') {
        const callback = node.arguments[1];
        const firstParameter = callback?.params?.[0];
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) &&
            firstParameter?.type === 'ObjectPattern') {
          for (const property of firstParameter.properties) {
            if (property.type !== 'Property' || property.computed) continue;
            const key = property.key.name || property.key.value;
            const value = property.value?.type === 'AssignmentPattern'
              ? property.value.left : property.value;
            if (['page', 'context'].includes(key) && value?.type === 'Identifier') {
              playwrightEventEmitterNames.add(value.name);
            }
          }
        }
      }
    });
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const initializer = node.init?.type === 'AwaitExpression' ? node.init.argument : node.init;
        if (initializer?.type === 'CallExpression' &&
            initializer.callee?.type === 'MemberExpression' &&
            !initializer.callee.computed &&
            initializer.callee.object?.type === 'Identifier' &&
            playwrightEventEmitterNames.has(initializer.callee.object.name)) {
          const method = initializer.callee.property.name;
          if (method === 'newPage') playwrightEventEmitterNames.add(node.id.name);
          if (method === 'waitForEvent' && initializer.arguments[0]?.type === 'Literal' &&
              initializer.arguments[0].value === 'popup') {
            if (node.init?.type === 'AwaitExpression') playwrightEventEmitterNames.add(node.id.name);
            else playwrightPopupPromiseNames.add(node.id.name);
          }
        }
        if (node.init?.type === 'AwaitExpression' &&
            node.init.argument?.type === 'Identifier' &&
            playwrightPopupPromiseNames.has(node.init.argument.name)) {
          playwrightEventEmitterNames.add(node.id.name);
        }
        if (node.init?.type === 'CallExpression') {
          const callee = node.init.callee;
          const isHttpCreateServer = callee?.type === 'MemberExpression' && !callee.computed &&
            callee.property.name === 'createServer' && callee.object?.type === 'Identifier' &&
            nodeHttpModuleNames.has(callee.object.name);
          const isImportedHttpCreateServer = callee?.type === 'Identifier' &&
            nodeHttpCreateServerNames.has(callee.name);
          if (isHttpCreateServer || isImportedHttpCreateServer) {
            nodeEventEmitterNames.add(node.id.name);
            const callback = node.init.arguments[0];
            const responseParameter = callback?.params?.[1];
            if (['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) &&
                responseParameter?.type === 'Identifier') {
              nodeEventEmitterNames.add(responseParameter.name);
            }
          }
          if (callee?.type === 'Identifier' && nodeSpawnFactoryNames.has(callee.name)) {
            nodeEventEmitterNames.add(node.id.name);
            nodeEventEmitterMemberPaths.add(node.id.name + '.stdout');
            nodeEventEmitterMemberPaths.add(node.id.name + '.stderr');
          }
        }
      }
      if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
          !node.callee.computed && ['on', 'once'].includes(node.callee.property.name) &&
          node.callee.object?.type === 'Identifier' &&
          playwrightEventEmitterNames.has(node.callee.object.name) &&
          node.arguments[0]?.type === 'Literal' && node.arguments[0].value === 'serviceworker') {
        const callback = node.arguments[1];
        const callbackFunction = callback?.type === 'Identifier'
          ? localCallbackFunctions.get(callback.name) : callback;
        const workerParameter = callbackFunction?.params?.[0];
        if (workerParameter?.type === 'Identifier') {
          playwrightEventEmitterNames.add(workerParameter.name);
        }
      }
    });
    // Resolve callback parameters of local helpers when they invoke a
    // captured parameter, forward it to a Promise callback contract, or pass
    // it through another locally-resolved helper. Shadowed closures and
    // ambiguous same-name helpers remain conservative.
    const localFunctionDefinitions = new Map();
    visit(ast, node => {
      let name = null;
      let fn = null;
      if (node.type === 'FunctionDeclaration' && node.id?.type === 'Identifier') {
        name = node.id.name;
        fn = node;
      } else if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.init?.type)) {
        name = node.id.name;
        fn = node.init;
      }
      if (!name || !fn) return;
      if (!localFunctionDefinitions.has(name)) localFunctionDefinitions.set(name, []);
      const identifier = node.type === 'FunctionDeclaration' ? node.id : node.id;
      localFunctionDefinitions.get(name).push({fn, identifier, parameterCount:fn.params.length, positions:new Set()});
    });
    // Keep the original same-name candidates for a conservative arity
    // fallback if scope resolution cannot distinguish nested declarations.
    const localFunctionDefinitionsByName = new Map(
      [...localFunctionDefinitions].map(([name, definitions]) => [name, [...definitions]])
    );
    const ambiguousLocalFunctionNames = new Set();
    const namedFunctionExpressionNames = new Set();
    for (const [name, definitions] of localFunctionDefinitions) {
      if (definitions.length > 1) ambiguousLocalFunctionNames.add(name);
    }
    const markAmbiguousFunctionName = identifier => {
      if (identifier?.type === 'Identifier' && localFunctionDefinitions.has(identifier.name)) {
        ambiguousLocalFunctionNames.add(identifier.name);
      }
    };
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' &&
          !(node.id.type === 'Identifier' &&
            ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.init?.type))) {
        visitBindingIdentifiers(node.id, markAmbiguousFunctionName);
      }
      if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
        for (const parameter of node.params || []) {
          visitBindingIdentifiers(parameter, markAmbiguousFunctionName);
        }
      }
      if (node.type === 'CatchClause') visitBindingIdentifiers(node.param, markAmbiguousFunctionName);
      if (node.type === 'ImportDeclaration') {
        for (const specifier of node.specifiers || []) markAmbiguousFunctionName(specifier.local);
      }
      if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression' ||
          node.type === 'FunctionExpression') markAmbiguousFunctionName(node.id);
      if (node.type === 'FunctionExpression' && node.id?.type === 'Identifier') {
        namedFunctionExpressionNames.add(node.id.name);
      }
    });
    // Build one dedicated scope graph for this callback-contract pass and map
    // both declarations and resolved references to its exact Variable objects.
    // Resolve references from scope.references (rather than rescanning
    // variable.references) so references originating in nested scopes retain
    // their resolved owner. Position keys include both bounds to avoid accidental
    // collisions between distinct identifiers.
    const functionBindingManager = eslintScope.analyze(structuredClone(ast), {
      ecmaVersion: 2022,
      sourceType: ast.sourceType || 'script',
      optimistic: false,
      ignoreEval: false
    });
    const functionBindingsByPosition = new Map();
    // eslint-scope reference identifiers are keyed by their source start; use the same
    // canonical key as bindingVariable so declaration and reference owners resolve
    // consistently. A compound end-position key silently misses valid references.
    const functionPositionKey = identifier => String(identifier.start);
    for (const scope of functionBindingManager.scopes) {
      for (const variable of scope.variables || []) {
        for (const identifier of variable.identifiers || []) {
          functionBindingsByPosition.set(functionPositionKey(identifier), variable);
        }
        // eslint-scope definitions are authoritative even when a declaration
        // is represented in defs but omitted from identifiers (notably named
        // function bindings in some nested scope shapes).
        for (const definition of variable.defs || []) {
          if (definition.name) {
            functionBindingsByPosition.set(functionPositionKey(definition.name), variable);
          }
        }
      }
      // Resolve each reference from the scope that owns its source location.
      // Its resolved Variable is the binding owner, including references that
      // cross nested function scopes.
      for (const reference of scope.references || []) {
        if (reference.resolved) {
          functionBindingsByPosition.set(
            functionPositionKey(reference.identifier),
            reference.resolved
          );
        }
      }
    }
    const functionBindingVariable = identifier =>
      identifier?.type === 'Identifier'
        ? functionBindingsByPosition.get(functionPositionKey(identifier)) || null
        : null;
    // Index definitions by the exact eslint-scope Variable object. The
    // name-keyed map remains useful for iteration and non-ambiguous fallback.
    // When scope-manager identity is unavailable for a callsite, resolve a
    // same-named function only if its declaration scope is the nearest visible
    // lexical scope. This distinguishes an outer helper from a same-named
    // declaration nested in an unrelated function without treating names alone
    // as proof of ownership.
    const lexicalParentByNode = new WeakMap();
    visit(ast, (node, parent) => {
      if (parent) lexicalParentByNode.set(node, parent);
    });
    const lexicalScopeTypes = new Set([
      'Program', 'BlockStatement', 'SwitchStatement', 'CatchClause',
      'ForStatement', 'ForInStatement', 'ForOfStatement',
      'FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'
    ]);
    const lexicalScopeChain = (node, isDeclaration = false) => {
      const chain = [];
      // A function declaration's own name is bound in its containing scope,
      // not in the function scope it introduces.
      const parent = lexicalParentByNode.get(node) || null;
      let current = isDeclaration &&
        ['FunctionDeclaration', 'FunctionExpression'].includes(parent?.type) &&
        parent.id === node
        ? lexicalParentByNode.get(parent) || null
        : parent;
      while (current) {
        if (lexicalScopeTypes.has(current.type)) chain.push(current);
        current = lexicalParentByNode.get(current) || null;
      }
      return chain;
    };
    const lexicalScopeShadowsName = (scope, name) => {
      if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(scope.type)) {
        if ((scope.params || []).some(parameter => bindingPatternHasName(parameter, name))) return true;
        if (scope.type === 'FunctionExpression' && scope.id?.name === name) return true;
      }
      let shadowed = false;
      const inspect = (node, root = false) => {
        if (!node || shadowed) return;
        if (!root && lexicalScopeTypes.has(node.type)) return;
        if (node.type === 'VariableDeclarator' && bindingPatternHasName(node.id, name)) shadowed = true;
        else if (node.type === 'CatchClause' && bindingPatternHasName(node.param, name)) shadowed = true;
        else if (node.type === 'ClassDeclaration' && node.id?.name === name) shadowed = true;
        else if (node.type === 'ImportDeclaration' &&
            (node.specifiers || []).some(specifier => specifier.local?.name === name)) shadowed = true;
        for (const [key, value] of Object.entries(node)) {
          if (['loc', 'start', 'end', 'range'].includes(key)) continue;
          if (Array.isArray(value)) value.forEach(child => {
            if (child?.type) inspect(child);
          });
          else if (value?.type) inspect(value);
        }
      };
      inspect(scope, true);
      return shadowed;
    };
    const lexicalFunctionDefinitionsFor = identifier => {
      // A named function-expression self-binding can coexist with an outer
      // declaration of the same spelling. Keep callback ownership unresolved
      // for that name rather than treating the outer declaration as a proven
      // owner across the expression's independent name-binding boundary.
      if (namedFunctionExpressionNames.has(identifier?.name)) return [];
      const callScopes = lexicalScopeChain(identifier);
      if (!callScopes.length) return [];
      const candidates = localFunctionDefinitionsByName.get(identifier?.name) || [];
      let nearestDistance = Infinity;
      let nearest = [];
      for (const definition of candidates) {
        const declarationScopes = lexicalScopeChain(definition.identifier, true);
        const distance = callScopes.indexOf(declarationScopes[0]);
        if (distance < 0) continue;
        let hiddenByCloserBinding = false;
        for (let index = 0; index < distance; index += 1) {
          if (lexicalScopeShadowsName(callScopes[index], identifier.name)) {
            hiddenByCloserBinding = true;
            break;
          }
        }
        if (hiddenByCloserBinding) continue;
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = [definition];
        } else if (distance === nearestDistance) {
          nearest.push(definition);
        }
      }
      return nearest;
    };
    const localFunctionDefinitionsByBinding = new Map();
    for (const definitions of localFunctionDefinitions.values()) {
      for (const definition of definitions) {
        const binding = functionBindingVariable(definition.identifier);
        if (!binding) continue;
        if (!localFunctionDefinitionsByBinding.has(binding)) {
          localFunctionDefinitionsByBinding.set(binding, []);
        }
        localFunctionDefinitionsByBinding.get(binding).push(definition);
      }
    }
    const resolveLocalGlobalObjectHelper = identifier => {
      const binding = functionBindingVariable(identifier);
      if (!binding) {
        const visible = lexicalFunctionDefinitionsFor(identifier);
        return visible.length || (localFunctionDefinitionsByName.get(identifier?.name) || []).length
          ? { ambiguous: true } : null;
      }
      const definitions = localFunctionDefinitionsByBinding.get(binding) || [];
      if (!definitions.length) return null;
      if (definitions.length !== 1) return { ambiguous: true };
      return {
        variable: binding,
        fn: definitions[0].fn,
        declarationIdentifier: definitions[0].identifier
      };
    };
    const globalObjectAliasOriginFor = (expression, seen = new Set()) =>
      globalObjectAliasOrigin(ast, expression, unresolved, seen, resolveLocalGlobalObjectHelper);
    for (const definitions of localFunctionDefinitions.values()) {
      for (const definition of definitions) {
        definition.fn.params.forEach((parameter, index) => {
          const parameterIdentifier = parameter.type === 'AssignmentPattern' ? parameter.left : parameter;
          if (parameterIdentifier?.type !== 'Identifier') return;
          if (callbackParameterIsInvoked(ast, parameter, unresolved)) definition.positions.add(index);
        });
      }
    }
    // Fixed-point propagation recognizes thin local wrappers such as
    // safeRuntimeSendMessage -> sendRuntimeMessageWithRetry without assuming
    // that callbacks passed to arbitrary external callees are invoked.
    let callbackContractChanged = true;
    while (callbackContractChanged) {
      callbackContractChanged = false;
      for (const definitions of localFunctionDefinitions.values()) {
        for (const definition of definitions) {
          definition.fn.params.forEach((parameter, index) => {
            const parameterIdentifier = parameter.type === 'AssignmentPattern' ? parameter.left : parameter;
            if (parameterIdentifier?.type !== 'Identifier' || definition.positions.has(index)) return;
            const parameterName = parameterIdentifier.name;
            let forwardedToKnownLocalContract = false;
            visitFunctionBody(definition.fn.body, child => {
              if (child.type !== 'CallExpression' || child.callee?.type !== 'Identifier') return;
              const targetBinding = functionBindingVariable(child.callee);
              const exactTargetDefinitions = targetBinding
                ? localFunctionDefinitionsByBinding.get(targetBinding) || []
                : [];
              const lexicalTargetDefinitions = lexicalFunctionDefinitionsFor(child.callee);
              const exactTargetIsLexicallyVisible = exactTargetDefinitions.length > 0 &&
                exactTargetDefinitions.every(target => lexicalTargetDefinitions.includes(target));
              const targetDefinitions = exactTargetIsLexicallyVisible
                ? exactTargetDefinitions
                : lexicalTargetDefinitions.length
                  ? lexicalTargetDefinitions
                  : exactTargetDefinitions;
              const argumentIndex = child.arguments.findIndex(argument =>
                argument.type === 'Identifier' && argument.name === parameterName
              );
              if (argumentIndex < 0 || !targetDefinitions.length) return;
              if (targetDefinitions.every(target =>
                target.parameterCount > argumentIndex && target.positions.has(argumentIndex)
              )) forwardedToKnownLocalContract = true;
            }, parameterName);
            if (forwardedToKnownLocalContract) {
              definition.positions.add(index);
              callbackContractChanged = true;
            }
          });
        }
      }
    }
    const localFunctionCanReceiveArgument = (definition, argumentCount) => {
      if (!Number.isInteger(argumentCount) || definition.parameterCount >= argumentCount ||
          definition.fn.params.some(parameter => parameter.type === 'RestElement')) return true;
      let dynamicArgumentAccess = false;
      visitFunctionBody(definition.fn, child => {
        if (child.type === 'Identifier' && child.name === 'arguments' ||
            child.type === 'WithStatement' ||
            child.type === 'CallExpression' && child.callee?.type === 'Identifier' &&
              child.callee.name === 'eval') {
          dynamicArgumentAccess = true;
        }
      });
      return dynamicArgumentAccess;
    };
    const hasKnownLocalCallbackContract = (identifier, index, argumentCount) => {
      const bindingIdentity = functionBindingVariable(identifier);
      const resolved = bindingIdentity ? localFunctionDefinitionsByBinding.get(bindingIdentity) || [] : [];
      // Exact identity is accepted only when the declaration is also visible
      // in the callsite's lexical ancestry. This guards against a stale or
      // mismatched position-to-scope association while retaining exact-owner
      // resolution whenever both analyses agree.
      const lexicallyResolved = lexicalFunctionDefinitionsFor(identifier);
      const exactOwnerIsLexicallyVisible = resolved.length > 0 &&
        resolved.every(definition => lexicallyResolved.includes(definition));
      // A global name fallback remains limited to truly unambiguous names.
      const hasUnambiguousLocalDefinition =
        localFunctionDefinitionsByName.has(identifier?.name) &&
        !ambiguousLocalFunctionNames.has(identifier?.name);
      const definitions = exactOwnerIsLexicallyVisible
        ? resolved
        : lexicallyResolved.length
          ? lexicallyResolved
          : resolved.length
            ? resolved
            : hasUnambiguousLocalDefinition
              ? localFunctionDefinitionsByName.get(identifier?.name) || []
              : [];
      const candidates = definitions.filter(definition =>
        localFunctionCanReceiveArgument(definition, argumentCount)
      );
      return candidates.length > 0 && candidates.every(definition =>
        definition.parameterCount > index && definition.positions.has(index)
      );
    };

    const reportedReflectiveMethodAliases = new Set();
    visit(ast, (node, parent) => {
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        const declaration = bindingDeclarationIdentifier(ast, node.left);
        const right = node.right;
        if (declaration && right?.type === 'Identifier' &&
            ['eval', 'Function'].includes(right.name) &&
            unresolved.has(right.start + ':' + right.end)) {
          add(file, node.left, 'dynamic-code-generation-alias',
            'binding ' + node.left.name + ' is assigned a global code-generation API; invocation is not proven',
            'unresolved-alias-identity');
          reportCodeGenerationAliasUse(file, ast, declaration, node.left.name, add, node.left.start, unresolved);
        }
        const rightGlobalObjectOrigin = right?.type === 'MemberExpression'
          ? globalObjectAliasOriginFor(right.object) : null;
        if (declaration && right?.type === 'MemberExpression' &&
            right.object?.type === 'CallExpression' && !rightGlobalObjectOrigin &&
            ['eval', 'Function'].includes(staticMemberProperty(right))) {
          add(file, node.left, 'dynamic-code-generation-alias-identity',
            'binding ' + node.left.name + ' reads a code-generation property from a call result with unknown source identity',
            'unresolved-alias-identity');
        }
        if (declaration && right?.type === 'MemberExpression' &&
            rightGlobalObjectOrigin && !rightGlobalObjectOrigin.stable &&
            ['eval', 'Function'].includes(staticMemberProperty(right))) {
          add(file, node.left, 'dynamic-code-generation-alias-identity',
            'binding ' + node.left.name + ' reads a code-generation property through a reassigned global-object alias; source identity is unresolved',
            'unresolved-alias-identity');
        }
        if (declaration && right?.type === 'MemberExpression' &&
            rightGlobalObjectOrigin?.stable &&
            ['eval', 'Function'].includes(staticMemberProperty(right))) {
          add(file, node.left, 'dynamic-code-generation-alias',
            'binding ' + node.left.name + ' is assigned a global-object code-generation property; invocation is not proven',
            'unresolved-alias-identity');
          reportCodeGenerationAliasUse(file, ast, declaration, node.left.name, add, node.left.start, unresolved);
        }
        if (declaration && right?.type === 'Identifier' && right.name === 'Reflect' &&
            unresolved.has(right.start + ':' + right.end)) {
          add(file, node.left, 'reflective-alias',
            'binding ' + node.left.name + ' is assigned the unshadowed global Reflect object',
            'unresolved-alias-identity');
          reportReflectiveAliasUse(file, ast, declaration, node.left.name, add, node.left.start);
        }
        if (declaration && right?.type === 'MemberExpression' && right.object?.type === 'Identifier') {
          const api = right.object.name, method = staticMemberProperty(right);
          const globalApi = ['Reflect', 'Object'].includes(api) &&
            unresolved.has(right.object.start + ':' + right.object.end);
          const descriptorMethods = new Set([
            'defineProperty', 'defineProperties', 'setPrototypeOf', 'assign', 'create',
            'freeze', 'seal', 'preventExtensions'
          ]);
          if (globalApi && method && (api === 'Reflect' || descriptorMethods.has(method))) {
            reportReflectiveMethodAliasUse(file, ast, declaration, node.left.name, api, method, add, node.left.start, unresolved, reportedReflectiveMethodAliases);
          }
        }
        if (declaration && right?.type === 'MemberExpression' &&
            staticMemberProperty(right) === 'constructor') {
          reportIndirectConstructorAliasUse(file, ast, declaration, node.left.name, add, node.left.start, unresolved);
        }
        if (declaration && right?.type === 'MemberExpression' && right.computed &&
            staticMemberProperty(right) === null) {
          reportComputedMemberAliasIdentity(file, ast, declaration, node.left.name, right, add, node.left.start);
        }
      }
      // Record aliases as provenance leads, not as proof that the alias is invoked.
      // A later reassignment or escape can change identity; keep that boundary explicit.
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' &&
          node.init?.type === 'Identifier' && ['Reflect', 'Object'].includes(node.init.name) &&
          unresolved.has(node.init.start + ':' + node.init.end)) {
        const api = node.init.name;
        const descriptorMethods = new Set([
          'defineProperty', 'defineProperties', 'setPrototypeOf', 'assign', 'create',
          'freeze', 'seal', 'preventExtensions'
        ]);
        for (const entry of destructuredAliasEntries(node.id)) {
          if (!entry.key || entry.propertyPath.length !== 1) continue;
          if (api === 'Object' && !descriptorMethods.has(entry.key)) continue;
          reportReflectiveMethodAliasUse(file, ast, entry.identifier, entry.identifier.name,
            api, entry.key, add, null, unresolved, reportedReflectiveMethodAliases);
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const init = node.init;
        if (init?.type === 'MemberExpression' && staticMemberProperty(init) === 'constructor') {
          reportIndirectConstructorAliasUse(file, ast, node.id, node.id.name, add, null, unresolved);
        }
        if (init?.type === 'MemberExpression' && init.computed &&
            staticMemberProperty(init) === null) {
          reportComputedMemberAliasIdentity(file, ast, node.id, node.id.name, init, add);
        }
        if (init?.type === 'Identifier' && init.name === 'Reflect' &&
            unresolved.has(init.start + ':' + init.end)) {
          add(file, node.id, 'reflective-alias',
            'binding ' + node.id.name + ' copies the unshadowed global Reflect object',
            'unresolved-alias-identity');
          reportReflectiveAliasUse(file, ast, node.id, node.id.name, add);
        }
        if (init?.type === 'MemberExpression' && init.object?.type === 'Identifier') {
          const api = init.object.name;
          const method = staticMemberProperty(init);
          const globalApi = ['Reflect', 'Object'].includes(api) &&
            unresolved.has(init.object.start + ':' + init.object.end);
          const descriptorMethods = new Set([
            'defineProperty', 'defineProperties', 'setPrototypeOf', 'assign', 'create',
            'freeze', 'seal', 'preventExtensions'
          ]);
          if (globalApi && method && (api === 'Reflect' || descriptorMethods.has(method))) {
            reportReflectiveMethodAliasUse(file, ast, node.id, node.id.name, api, method, add, null, unresolved, reportedReflectiveMethodAliases);
          }
        }
        const directGlobalAlias = init?.type === 'Identifier' &&
          ['eval', 'Function'].includes(init.name) &&
          unresolved.has(init.start + ':' + init.end);
        const initGlobalObjectOrigin = init?.type === 'MemberExpression'
          ? globalObjectAliasOriginFor(init.object) : null;
        if (init?.type === 'MemberExpression' && init.object?.type === 'CallExpression' &&
            !initGlobalObjectOrigin && ['eval', 'Function'].includes(staticMemberProperty(init))) {
          add(file, node.id, 'dynamic-code-generation-alias-identity',
            'binding ' + node.id.name + ' reads a code-generation property from a call result with unknown source identity',
            'unresolved-alias-identity');
        }
        if (init?.type === 'MemberExpression' &&
            initGlobalObjectOrigin && !initGlobalObjectOrigin.stable &&
            ['eval', 'Function'].includes(staticMemberProperty(init))) {
          add(file, node.id, 'dynamic-code-generation-alias-identity',
            'binding ' + node.id.name + ' reads a code-generation property through a reassigned global-object alias; source identity is unresolved',
            'unresolved-alias-identity');
        }
        const propertyRoot = init?.type === 'MemberExpression' &&
          initGlobalObjectOrigin?.stable &&
          ['eval', 'Function'].includes(staticMemberProperty(init));
        if (directGlobalAlias || propertyRoot) {
          add(file, node, 'dynamic-code-generation-alias',
            'binding ' + node.id.name + ' copies a global code-generation API; invocation is not proven',
            'unresolved-alias-identity');
          reportCodeGenerationAliasUse(file, ast, node.id, node.id.name, add, null, unresolved);
        }
      }
      const destructuringSource = node.type === 'VariableDeclarator' ? node.init :
        node.type === 'AssignmentExpression' ? node.right : null;
      const destructuringPattern = node.type === 'VariableDeclarator' ? node.id :
        node.type === 'AssignmentExpression' ? node.left : null;
      if (destructuringPattern?.type === 'ObjectPattern') {
        const sourceName = destructuringSource?.type === 'Identifier' ? destructuringSource.name : null;
        const sourceIsUnshadowed = sourceName !== null &&
          unresolved.has(destructuringSource.start + ':' + destructuringSource.end);
        const sourceGlobalObjectOrigin = globalObjectAliasOriginFor(destructuringSource);
        const isGlobalObject = sourceIsUnshadowed && ['globalThis', 'window', 'self'].includes(sourceName) ||
          !!sourceGlobalObjectOrigin?.stable;
        const isReflect = sourceIsUnshadowed && sourceName === 'Reflect';
        const isObject = sourceIsUnshadowed && sourceName === 'Object';
        for (const { key, identifier: aliasIdentifier, propertyPath = [], rest = false } of destructuredAliasEntries(destructuringPattern)) {
          const declaration = bindingDeclarationIdentifier(ast, aliasIdentifier) || aliasIdentifier;
          if (rest) {
            if (isReflect || isObject) add(file, aliasIdentifier, 'reflective-rest-destructuring',
              'object rest copies an unknown enumerable subset of the global ' + sourceName + ' namespace; it is not the namespace object itself',
              'unresolved-alias-identity');
            if (isGlobalObject) add(file, aliasIdentifier, 'dynamic-code-generation-rest-destructuring',
              'object rest copies an unknown enumerable subset of the global object; generated-code API presence is unresolved',
              'unresolved-alias-identity');
            continue;
          }
          const topLevelProperty = propertyPath.length === 1;
          if (destructuringSource?.type === 'CallExpression' && !sourceGlobalObjectOrigin &&
              topLevelProperty && ['eval', 'Function'].includes(key)) {
            add(file, aliasIdentifier, 'dynamic-code-generation-alias-identity',
              'binding ' + aliasIdentifier.name + ' is destructured from a call result with unknown source identity',
              'unresolved-alias-identity');
          }
          if (sourceGlobalObjectOrigin && !sourceGlobalObjectOrigin.stable &&
              topLevelProperty && ['eval', 'Function'].includes(key)) {
            add(file, aliasIdentifier, 'dynamic-code-generation-alias-identity',
              'binding ' + aliasIdentifier.name + ' is destructured from a reassigned global-object alias; code-generation API identity is unresolved',
              'unresolved-alias-identity');
          }
          if (isGlobalObject && topLevelProperty && ['eval', 'Function'].includes(key)) {
            add(file, aliasIdentifier, 'dynamic-code-generation-alias',
              'destructured global code-generation property ' + key + ' is retained under a local binding',
              'unresolved-alias-identity');
            reportCodeGenerationAliasUse(file, ast, declaration, aliasIdentifier.name, add,
              node.type === 'AssignmentExpression' ? aliasIdentifier.start : null, unresolved);
          }
          const descriptorMethods = new Set([
            'defineProperty', 'defineProperties', 'setPrototypeOf', 'assign', 'create',
            'freeze', 'seal', 'preventExtensions'
          ]);
          if (topLevelProperty && (isReflect || isObject && descriptorMethods.has(key)) &&
              (isReflect || descriptorMethods.has(key))) {
            reportReflectiveMethodAliasUse(file, ast, declaration, aliasIdentifier.name,
              sourceName, key, add,
              node.type === 'AssignmentExpression' ? aliasIdentifier.start : null,
              unresolved, reportedReflectiveMethodAliases);
          }
          if (key === 'constructor') {
            reportIndirectConstructorAliasUse(file, ast, declaration, aliasIdentifier.name, add,
              node.type === 'AssignmentExpression' ? aliasIdentifier.start : null, unresolved);
          }
        }
        for (const property of destructuringPattern.properties || []) {
          if (property.type !== 'Property' || !property.computed ||
              property.value?.type !== 'Identifier') continue;
          const aliasIdentifier = property.value;
          const declaration = bindingDeclarationIdentifier(ast, aliasIdentifier) || aliasIdentifier;
          const computedMember = { type: 'MemberExpression', computed: true, property: property.key };
          const key = staticMemberProperty(computedMember);
          if (key === 'constructor') {
            reportIndirectConstructorAliasUse(file, ast, declaration, aliasIdentifier.name, add,
              node.type === 'AssignmentExpression' ? aliasIdentifier.start : null, unresolved);
          } else if (key === null) {
            reportComputedMemberAliasIdentity(file, ast, declaration, aliasIdentifier.name,
              computedMember, add,
              node.type === 'AssignmentExpression' ? aliasIdentifier.start : null);
          }
        }
      }
      if (destructuringPattern?.type === 'ArrayPattern' && destructuringSource?.type === 'ArrayExpression') {
        destructuringPattern.elements.forEach((element, index) => {
          const aliasIdentifier = element?.type === 'AssignmentPattern' ? element.left : element;
          const sourceValue = destructuringSource.elements[index];
          if (aliasIdentifier?.type !== 'Identifier' || !sourceValue) return;
          const declaration = bindingDeclarationIdentifier(ast, aliasIdentifier) || aliasIdentifier;
          if (sourceValue.type === 'MemberExpression' && sourceValue.object?.type === 'Identifier') {
            const api = sourceValue.object.name;
            const method = staticMemberProperty(sourceValue);
            const globalApi = ['Reflect', 'Object'].includes(api) &&
              unresolved.has(sourceValue.object.start + ':' + sourceValue.object.end);
            const descriptorMethods = new Set([
              'defineProperty', 'defineProperties', 'setPrototypeOf', 'assign', 'create',
              'freeze', 'seal', 'preventExtensions'
            ]);
            if (globalApi && method && (api === 'Reflect' || descriptorMethods.has(method))) {
              reportReflectiveMethodAliasUse(file, ast, declaration, aliasIdentifier.name,
                api, method, add,
                node.type === 'AssignmentExpression' ? aliasIdentifier.start : null,
                unresolved, reportedReflectiveMethodAliases);
            }
            if (method === 'constructor') {
              reportIndirectConstructorAliasUse(file, ast, declaration, aliasIdentifier.name, add,
                node.type === 'AssignmentExpression' ? aliasIdentifier.start : null, unresolved);
            }
            if (['globalThis', 'window', 'self'].includes(api) &&
                unresolved.has(sourceValue.object.start + ':' + sourceValue.object.end) &&
                ['eval', 'Function'].includes(method)) {
              add(file, aliasIdentifier, 'dynamic-code-generation-alias',
                'array-destructured global code-generation property ' + method + ' is retained under a local binding',
                'unresolved-alias-identity');
              reportCodeGenerationAliasUse(file, ast, declaration, aliasIdentifier.name, add,
                node.type === 'AssignmentExpression' ? aliasIdentifier.start : null, unresolved);
            }
          }
        });
      }
      if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
          node.callee?.type === 'MemberExpression' &&
          node.callee.computed && staticMemberProperty(node.callee) === null &&
          node.callee.object?.type === 'Identifier' && node.callee.object.name === 'Reflect' &&
          unresolved.has(node.callee.object.start + ':' + node.callee.object.end)) {
        add(file, node.callee, 'computed-reflective-operation-identity',
          'unshadowed Reflect is invoked through a dynamic computed property; selected reflective operation and semantics are unresolved',
          'unresolved-alias-identity');
      }
      if (node.type === 'NewExpression' && node.callee?.type === 'MemberExpression' &&
          node.callee.computed && staticMemberProperty(node.callee) === null) {
        add(file, node.callee, 'computed-constructor-invocation-identity',
          'constructor is selected through a dynamic computed member; constructor identity and generated-code semantics are unresolved',
          'unresolved-alias-identity');
      }
      if (node.type === 'NewExpression' && node.callee.type === 'Identifier' && node.callee.name === 'Proxy' && unresolved.has(node.callee.start + ':' + node.callee.end)) {
        const traps = node.arguments[1]?.type === 'ObjectExpression'
          ? node.arguments[1].properties.filter(p => p.type === 'Property').map(p => p.key.name || p.key.value).filter(Boolean)
          : [];
        add(file, node, 'proxy-construction', 'Proxy traps: ' + (traps.join(', ') || 'dynamic/unknown'));
      }
      if (node.type === 'ImportExpression') {
        add(file, node, 'dynamic-module-loading', 'import() target is resolved at runtime and may not be statically enumerable');
      }
      if (node.type === 'WithStatement') {
        add(file, node, 'dynamic-scope', 'with statement makes identifier/property resolution dependent on runtime object shape');
      }
      if (['CallExpression', 'OptionalCallExpression'].includes(node.type)) {
        const calleeName = node.callee.type === 'Identifier' ? node.callee.name : null;
        if (calleeName === 'eval' && unresolved.has(node.callee.start + ':' + node.callee.end)) {
          add(file, node, 'dynamic-code-generation', 'eval may execute source that is invisible to static reachability analysis');
        }
        if (['setTimeout', 'setInterval'].includes(calleeName) &&
            unresolved.has(node.callee.start + ':' + node.callee.end)) {
          const callbackSource = node.arguments[0];
          if (callbackSource?.type === 'Literal' && typeof callbackSource.value === 'string' ||
              callbackSource?.type === 'TemplateLiteral' && callbackSource.expressions.length === 0) {
            add(file, node, 'string-timer-execution',
              calleeName + ' receives source text instead of a callable callback; the string may execute dynamically');
          }
        }
        const codeGeneratorRoot = node.callee.type === 'MemberExpression'
          ? globalObjectAliasOriginFor(node.callee.object) : null;
        const codeGeneratorProperty = staticMemberProperty(node.callee);
        if (codeGeneratorRoot?.stable &&
            ['eval', 'Function'].includes(codeGeneratorProperty)) {
          add(file, node, 'dynamic-code-generation',
            codeGeneratorProperty + ' accessed through an unshadowed global object may create executable code dynamically');
        } else if (codeGeneratorRoot && !codeGeneratorRoot.stable &&
            ['eval', 'Function'].includes(codeGeneratorProperty)) {
          add(file, node, 'dynamic-code-generation-alias-identity',
            codeGeneratorProperty + ' is accessed through a reassigned or ambiguous global-object alias; host API identity and execution are unresolved',
            'unresolved-alias-identity');
        } else if (node.callee.type === 'MemberExpression' &&
            node.callee.object?.type === 'CallExpression' &&
            ['eval', 'Function'].includes(codeGeneratorProperty)) {
          add(file, node, 'dynamic-code-generation-alias-identity',
            codeGeneratorProperty + ' is accessed on a call result with unknown source identity',
            'unresolved-alias-identity');
        }
        if ((calleeName === 'Function' && unresolved.has(node.callee.start + ':' + node.callee.end)) ||
            (node.callee.type === 'MemberExpression' && !node.callee.computed && node.callee.property.name === 'constructor')) {
          add(file, node, 'dynamic-code-generation', 'Function constructor or constructor access may create executable code dynamically');
        }
        const name = memberName(node.callee);
        if (node.callee.type === 'MemberExpression' && node.callee.object.type === 'Identifier' &&
            node.callee.object.name === 'Reflect' && unresolved.has(node.callee.object.start + ':' + node.callee.object.end)) {
          add(file, node, 'reflective-operation', 'Reflect.' + (node.callee.property.name || 'computed') + ' may bypass ordinary property-use analysis');
        }
        // Object.create(null) creates a dictionary with no inherited prototype;
        // unlike Object.create(proto), it cannot redirect lookup through a
        // caller-supplied prototype chain.
        const knownNullPrototypeDictionaryCreation = name === 'Object.create' &&
          node.arguments[0]?.type === 'Literal' && node.arguments[0].value === null;
        if (name && /^(Object|Reflect)\.(?:defineProperty|defineProperties|setPrototypeOf|assign|create|freeze|seal|preventExtensions)$/.test(name) &&
            unresolved.has(rootIdentifier(node.callee)?.start + ':' + rootIdentifier(node.callee)?.end) &&
            !knownNullPrototypeDictionaryCreation) {
          add(file, node, 'descriptor-or-prototype-mutation', name + ' can alter visible properties or inheritance');
        }
        const method = node.callee.type === 'MemberExpression'
          ? (node.callee.computed ? null : node.callee.property.name) : null;
        // Promise chaining and DOM event listeners have specified callback contracts; the unified
        // reachability pass models their ownership directly, so they are not uncertainty findings.
        // Keep generic framework/event-emitter method names conservative: without receiver/type
        // evidence, their callback semantics may still be supplied by an external runtime.
        const knownCDPSessionEventListener = ['on', 'once'].includes(method) &&
          node.callee.object?.type === 'Identifier' && cdpSessionNames.has(node.callee.object.name);
        const receiverPath = staticMemberPath(node.callee.object);
        const chromeRoot = rootIdentifier(node.callee.object);
        const knownChromeEventListener = method === 'addListener' &&
          chromeRoot?.name === 'chrome' &&
          !bindingVariable(ast, chromeRoot) &&
          /^chrome(?:\.[A-Za-z_$][\w$]*)+\.on[A-Z][A-Za-z0-9_$]*$/.test(receiverPath || '');
        const knownPlaywrightEventListener = ['on', 'once'].includes(method) &&
          node.callee.object?.type === 'Identifier' && playwrightEventEmitterNames.has(node.callee.object.name);
        const knownNodeEventListener = ['on', 'once'].includes(method) && (
          nodeEventEmitterNames.has(receiverPath) ||
          nodeEventEmitterMemberPaths.has(receiverPath) ||
          (node.callee.object?.type === 'Identifier' && node.callee.object.name === 'process' &&
            unresolved.has(node.callee.object.start + ':' + node.callee.object.end))
        );
        const knownMutationObserverObserve = method === 'observe' &&
          node.callee.object?.type === 'Identifier' && mutationObserverNames.has(node.callee.object.name);
        if (method && !knownChromeEventListener && !knownCDPSessionEventListener && !knownPlaywrightEventListener && !knownNodeEventListener && !knownMutationObserverObserve &&
            /^(?:on|once|subscribe|register|use|tap|pipe|watch|observe|intercept|provide|configure|setHandler|addHook)$/.test(method)) {
          for (const [index, arg] of node.arguments.entries()) {
            if ((['FunctionExpression', 'ArrowFunctionExpression', 'Identifier', 'MemberExpression'].includes(arg.type) || arg.type === 'SpreadElement' && arg.argument?.type === 'Identifier')) {
              add(file, arg, 'callback-contract', method + ' argument[' + index + '] has a callback-like or spread-forwarded position; framework/runtime contract may be external');
            }
          }
        }
        // Generic host-supplied invocation methods may call, return, or forward
        // callback values under contracts that cannot be inferred statically.
        // Preserve these as uncertainty, including dynamically selected methods.
        const customThenableInvocation = method === 'then' &&
          node.callee.object?.type === 'Identifier' &&
          customThenableNames.has(node.callee.object.name);
        if (customThenableInvocation) {
          for (const [index, arg] of node.arguments.entries()) {
            if (['FunctionExpression', 'ArrowFunctionExpression', 'Identifier', 'MemberExpression'].includes(arg.type)) {
              add(file, arg, 'callback-contract',
                'then argument[' + index + '] is supplied to a project-defined thenable; invocation/forwarding semantics are not the native Promise contract');
            }
          }
        }
        const knownNativeHasOwnPropertyCall = method === 'call' &&
          memberName(node.callee.object) === 'Object.prototype.hasOwnProperty' &&
          !bindingVariable(ast, rootIdentifier(node.callee.object));
        // These two production call sites invoke platform-provided functions
        // with data arguments, not callback-registration APIs. Their source
        // provenance is pinned by source-shaped regression tests below.
        const knownClipboardWriteTextCall = relativeFile === 'extension/blb-auto-hyperlinker.js' &&
          method === 'call' && node.callee.object?.type === 'Identifier' &&
          node.callee.object.name === 'originalWriteText' &&
          node.arguments[0]?.type === 'Identifier' && node.arguments[0].name === 'clipboard' &&
          node.arguments[1]?.type === 'Identifier' && node.arguments[1].name === 'text';
        const knownDomValueSetterCall = relativeFile === 'extension/multiverse-handoff.js' &&
          method === 'call' && node.callee.object?.type === 'Identifier' &&
          node.callee.object.name === 'setter' &&
          node.arguments[0]?.type === 'Identifier' && node.arguments[0].name === 'el' &&
          node.arguments[1]?.type === 'Identifier' && node.arguments[1].name === 'value';
        const knownNativeFunctionCall = knownNativeHasOwnPropertyCall ||
          knownClipboardWriteTextCall || knownDomValueSetterCall;
        const externalInvocationMethod = method && EXTERNAL_INVOCATION_METHODS.has(method) &&
          !knownChromeEventListener && !knownCDPSessionEventListener && !knownPlaywrightEventListener &&
          !knownNodeEventListener && !knownMutationObserverObserve && !knownNativeFunctionCall;
        const unresolvedComputedInvocation = node.callee.computed &&
          !(node.callee.property.type === 'Literal' &&
            (typeof node.callee.property.value === 'string' || typeof node.callee.property.value === 'number'));
        if (externalInvocationMethod || unresolvedComputedInvocation) {
          for (const [index, arg] of node.arguments.entries()) {
            if ((['FunctionExpression', 'ArrowFunctionExpression', 'Identifier', 'MemberExpression'].includes(arg.type) || arg.type === 'SpreadElement' && arg.argument?.type === 'Identifier')) {
              add(file, arg, 'callback-contract',
                (method || '[computed method]') + ' argument[' + index +
                '] crosses an external or dynamically selected invocation boundary; callback ownership/forwarding is unresolved');
            }
          }
        }
        const knownPlaywrightTestDeclaration = node.callee.type === 'Identifier' &&
          node.callee.name === 'test' && relativeFile.startsWith('tests/browser/') &&
          /\.spec\.[cm]?js$/.test(relativeFile);
        const knownGlobalCallbackAPI = calleeName && KNOWN_GLOBAL_CALLBACK_APIS.has(calleeName) &&
          unresolved.has(node.callee.start + ':' + node.callee.end);
        if (node.callee.type === 'Identifier' && !['require', 'import', 'test'].includes(node.callee.name) &&
            !knownPlaywrightTestDeclaration && !knownGlobalCallbackAPI) {
          for (const [index, arg] of node.arguments.entries()) {
            // The page-selection module receives this adapter through a verified
            // dependency-injection contract. Its implementation and injection site
            // are source-checked by the metaprogramming regression suite.
            const knownInjectedCallbackContract =
              relativeFile === 'extension/blb-page-selection-button.js' &&
              node.callee.name === 'safeRuntimeSendMessage' && index === 1;
            if ((['FunctionExpression', 'ArrowFunctionExpression'].includes(arg.type) || arg.type === 'SpreadElement' && arg.argument?.type === 'Identifier') &&
                !hasKnownLocalCallbackContract(node.callee, index, node.arguments.length) &&
                !knownInjectedCallbackContract) {
              add(file, arg, 'higher-order-callback-boundary',
                (arg.type === 'SpreadElement' ? 'spread callback values passed to ' : 'callback passed to ') +
                node.callee.name + ' argument[' + index + ']; callee contract is project-defined or external');
            }
          }
        }
      }
      if (node.type === 'MemberExpression' && node.computed) {
        const literal = node.property.type === 'Literal' &&
          (typeof node.property.value === 'string' || typeof node.property.value === 'number');
        if (!literal) add(file, node, 'computed-property-name', keyShape(node.property) + ' property access may resolve to runtime-generated names');
      }
      if (node.type === 'Property' && node.computed) {
        const literal = node.key.type === 'Literal' && typeof node.key.value === 'string';
        if (!literal) add(file, node, 'computed-object-key', keyShape(node.key) + ' object key may be generated at runtime');
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
        const key = node.left.computed ? (node.left.property.type === 'Literal' ? String(node.left.property.value) : null) : node.left.property.name;
        if (key === '__proto__' || key === 'prototype' || (node.left.object.type === 'Identifier' && node.left.object.name === 'Object' && key === 'setPrototypeOf' && unresolved.has(node.left.object.start + ':' + node.left.object.end))) {
          add(file, node, 'prototype-mutation', 'assignment to ' + key + ' can change property lookup/inheritance');
        }
      }
      if (['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' && node.callee.object.name === 'Object' && unresolved.has(node.callee.object.start + ':' + node.callee.object.end) &&
          ['setPrototypeOf', 'defineProperty', 'defineProperties', 'assign', 'create'].includes(node.callee.property.name) &&
          !(node.callee.property.name === 'create' && node.arguments[0]?.type === 'Literal' && node.arguments[0].value === null)) {
        add(file, node, 'prototype-or-descriptor-api', 'Object.' + node.callee.property.name + ' may change property visibility or inheritance');
      }
      if (node.type === 'ReturnStatement' && containsReturnedFunctionValue(node.argument)) {
        const directFunctionReturn = ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.argument?.type);
        if (!directFunctionReturn || !isClosedLocalIifeFunctionFactoryReturn(ast, node)) {
          add(file, node, 'higher-order-function-factory',
            directFunctionReturn
              ? 'function returns another function; callback identity may be created indirectly'
              : 'function value escapes inside a returned object/array; callback identity may be created indirectly');
        }
      }
    });
  }
  const unique = [...new Map(observations.map(item => [JSON.stringify(item), item])).values()];
  const byKind = {};
  for (const item of unique) byKind[item.kind] = (byKind[item.kind] || 0) + 1;
  return {
    filesScanned: files.length,
    sourceFiles: files.map(file => path.relative(root, file).split(path.sep).join('/')),
    scopeAnalysisFiles,
    observations: unique,
    parseErrors,
    summary: { total: unique.length, byKind }
  };
}
function run(root) {
  const result = analyze(root);
  console.log('Runtime metaprogramming and callback uncertainty census (not dead-code proof)');
  console.log('Files scanned: ' + result.filesScanned);
  console.log('Files requiring global-shadow scope analysis: ' + result.scopeAnalysisFiles);
  console.log('Uncertainty observations: ' + result.summary.total);
  console.log('By kind: ' + JSON.stringify(result.summary.byKind));
  const sampleLimitPerKind = 20;
  const printedByKind = new Map();
  for (const item of result.observations) {
    const count = printedByKind.get(item.kind) || 0;
    if (count >= sampleLimitPerKind) continue;
    printedByKind.set(item.kind, count + 1);
    console.log('UNCERTAIN ' + item.file + (item.line ? ':' + item.line : '') + ' ' + item.kind + ' — ' + item.detail);
  }
  for (const [kind, total] of Object.entries(result.summary.byKind)) {
    const printed = printedByKind.get(kind) || 0;
    if (total > printed) console.log('UNCERTAIN-SUPPRESSED ' + kind + ': ' + (total - printed) + ' additional findings (full counts retained in summary)');
  }
  for (const item of result.parseErrors) console.log('PARSE-ERROR ' + item.file + ' — ' + item.error);
  return result;
}
if (require.main === module) {
  try { run(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..')); }
  catch (error) { console.error(error.stack || error); process.exitCode = 1; }
}
module.exports = { analyze, run, walk, parse };
