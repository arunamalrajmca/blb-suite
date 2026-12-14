'use strict';

// Unified, conservative reachability graph for dynamic loading and runtime flow.
// This pass only adds positive edges and scoped uncertainty; it never proves code dead.
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const eslintScope = require('eslint-scope');

const SKIP = new Set(['.git', 'node_modules', 'coverage', 'test-results', 'playwright-report', 'dist']);
const EXT = ['.js', '.cjs', '.mjs'];
const analysisProfile = { traversalCalls: 0, traversalNodes: 0, traversalDurationMs: 0, bindingAnalysisCalls: 0, bindingAnalysisDurationMs: 0 };

function walk(root) {
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && EXT.includes(path.extname(file))) files.push(path.resolve(file));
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
    catch (e) { error = e; }
  }
  throw new Error(path.relative(process.cwd(), file) + ': ' + error.message);
}
function visit(node, fn, parent = null) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  const traversalStarted = parent === null ? process.hrtime.bigint() : null;
  analysisProfile.traversalNodes++;
  fn(node, parent);
  for (const key in node) {
    if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) visit(child, fn, node);
    } else if (value && typeof value.type === 'string') {
      visit(value, fn, node);
    }
  }
  if (traversalStarted !== null) {
    analysisProfile.traversalCalls++;
    analysisProfile.traversalDurationMs += Number(process.hrtime.bigint() - traversalStarted) / 1e6;
  }
}
function rel(root, file) { return path.relative(root, file).split(path.sep).join('/'); }
function resolveFile(from, spec, files) {
  if (typeof spec !== 'string' || !spec) return null;
  const base = path.isAbsolute(spec) ? path.resolve(spec) : path.resolve(path.dirname(from), spec);
  const candidates = path.extname(base) ? [base] : [base, ...EXT.map(ext => base + ext), ...EXT.map(ext => path.join(base, 'index' + ext))];
  return candidates.find(candidate => files.has(candidate)) || null;
}
function selectPackageConditions(value, mode) {
  if (value === null) return { matched: true, blocked: true, candidates: [] };
  if (typeof value === 'string') return { matched: true, blocked: false, candidates: [value] };
  if (Array.isArray(value)) {
    const candidates = [];
    for (const item of value) {
      const found = selectPackageConditions(item, mode);
      if (!found.matched || found.blocked) continue;
      candidates.push(...found.candidates);
    }
    return candidates.length
      ? { matched: true, blocked: false, candidates }
      : { matched: false, blocked: false, candidates: [] };
  }
  if (value && typeof value === 'object') {
    // Node evaluates active conditional exports in package.json key order.
    // If a nested condition object has no active key, continue to the next
    // outer condition; an explicit null target remains a blocking match.
    const active = new Set([mode, 'node', 'node-addons', 'module-sync', 'default']);
    for (const [condition, target] of Object.entries(value)) {
      if (!active.has(condition)) continue;
      const found = selectPackageConditions(target, mode);
      if (found.matched) return found;
    }
  }
  return { matched: false, blocked: false, candidates: [] };
}
function resolveMappedPackageTarget(target, packageRoot, capture, files, mode, externalTargetsAreValid = false) {
  const selection = selectPackageConditions(target, mode);
  if (!selection.matched || selection.blocked) return null;
  for (const selected of selection.candidates) {
    const rawTargetSpec = selected.includes('*') ? selected.replace(/\*/g, capture) : selected;
    // Encoded path separators are invalid package-map targets even when the
    // decoded path would remain inside the package root.
    if (/%2f|%5c/i.test(rawTargetSpec)) continue;
    let targetSpec;
    try { targetSpec = decodeURIComponent(rawTargetSpec); } catch { continue; }
    if (!targetSpec.startsWith('./')) {
      if (externalTargetsAreValid) return null;
      continue;
    }
    // Node package-map targets are URL-like paths. Validate after percent
    // decoding so encoded separators/dot segments cannot bypass containment.
    // Resolve the decoded path as Node does, while keeping it inside the
    // package root and rejecting node_modules segments.
    if (targetSpec.includes('\\') || targetSpec.includes('\0')) continue;
    const targetSegments = targetSpec.slice(2).split('/');
    if (targetSegments.some(segment => segment === '.' || segment === '..' || segment === 'node_modules')) continue;
    // Package-map targets are exact file paths. Do not apply extension or
    // directory-index probing here: that would turn an invalid target such as
    // "./entry" into an unrelated implicit match for "./entry.js".
    const resolved = path.resolve(path.dirname(packageRoot), targetSpec);
    // Once a syntactically valid target is selected, a missing file is a
    // resolution failure, not permission to try a later array alternative.
    return files.has(resolved) ? resolved : null;
  }
  return null;
}
function matchPackageMap(map, key) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  if (Object.prototype.hasOwnProperty.call(map, key)) return { target: map[key], capture: '' };
  const patterns = Object.keys(map).filter(pattern => pattern.includes('*')).map(pattern => {
    const star = pattern.indexOf('*');
    return { pattern, prefix: pattern.slice(0, star), suffix: pattern.slice(star + 1) };
  }).filter(item => key.startsWith(item.prefix) && key.endsWith(item.suffix) &&
      key.length >= item.prefix.length + item.suffix.length)
    .sort((a, b) => b.prefix.length - a.prefix.length || b.suffix.length - a.suffix.length);
  if (!patterns.length) return null;
  const best = patterns[0];
  return { target: map[best.pattern], capture: key.slice(best.prefix.length, key.length - best.suffix.length) };
}
function resolveLegacyPackageDirectory(packageRoot, files) {
  const manifestPath = path.join(packageRoot, 'package.json');
  let manifest = {};
  if (fs.existsSync(manifestPath)) {
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { return null; }
  }
  for (const entry of [manifest.main, 'index.js', 'index.cjs', 'index.mjs']) {
    if (typeof entry !== 'string') continue;
    const found = resolveFile(manifestPath, entry.startsWith('.') ? entry : './' + entry, files);
    if (found) return found;
  }
  return null;
}
function resolvePackageTarget(packageRoot, subpath, files, mode) {
  const manifestPath = path.join(packageRoot, 'package.json');
  if (!fs.existsSync(manifestPath)) return null;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { return null; }
  const key = subpath ? './' + subpath : '.';
  if (manifest.exports !== undefined) {
    let mapping;
    if (manifest.exports && typeof manifest.exports === 'object' && !Array.isArray(manifest.exports) &&
        Object.keys(manifest.exports).some(item => item.startsWith('.'))) {
      mapping = matchPackageMap(manifest.exports, key);
    } else if (key === '.') mapping = { target: manifest.exports, capture: '' };
    if (!mapping) return null;
    return resolveMappedPackageTarget(mapping.target, manifestPath, mapping.capture, files, mode);
  }
  if (subpath) {
    if (mode === 'import') {
      const exact = path.resolve(path.dirname(manifestPath), './' + subpath);
      return files.has(exact) ? exact : null;
    }
    return resolveFile(manifestPath, './' + subpath, files);
  }
  // Node's package resolver does not honor bundler-specific "module".
  // Legacy package entry resolution uses "main", then index fallbacks.
  return resolveLegacyPackageDirectory(packageRoot, files);
}
function resolvePackageImport(packageRoot, spec, files, mode) {
  const manifestPath = path.join(packageRoot, 'package.json');
  if (!fs.existsSync(manifestPath)) return null;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { return null; }
  const mapping = matchPackageMap(manifest.imports, spec);
  if (!mapping) return null;
  // Local package-import targets are resolved; external targets remain unknown.
  return resolveMappedPackageTarget(mapping.target, manifestPath, mapping.capture, files, mode, true);
}
function nearestPackageRoot(from, root) {
  const boundary = path.resolve(root);
  let directory = path.resolve(path.dirname(from));
  while (directory === boundary || directory.startsWith(boundary + path.sep)) {
    if (fs.existsSync(path.join(directory, 'package.json'))) return directory;
    if (directory === boundary) break;
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return boundary;
}
function resolveModuleFile(from, spec, files, root, mode = 'import') {
  if (typeof spec !== 'string' || !spec) return null;
  // Bare specifiers are package names, never paths relative to the importing
  // file. Resolving them as filesystem paths can invent local edges when a
  // coincidentally named sibling file exists.
  if (spec.startsWith('.') || path.isAbsolute(spec)) {
    const exact = path.resolve(path.dirname(from), spec);
    // Node ESM relative imports (including dynamic import) require the exact
    // file URL and do not probe extensions or directory indexes. CommonJS
    // require retains extension and package-directory resolution.
    if (mode === 'import') return files.has(exact) ? exact : null;
    const direct = resolveFile(from, spec, files);
    if (direct) return direct;
    const directory = path.resolve(path.dirname(from), spec);
    return resolveLegacyPackageDirectory(directory, files);
  }
  if (spec.startsWith('node:')) return null;
  const packageRoot = nearestPackageRoot(from, root);
  if (spec.startsWith('#')) return resolvePackageImport(packageRoot, spec, files, mode);
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')); } catch { pkg = {}; }
  const packageName = pkg.name;
  if (packageName && (spec === packageName || spec.startsWith(packageName + '/'))) {
    return resolvePackageTarget(packageRoot, spec === packageName ? '' : spec.slice(packageName.length + 1), files, mode);
  }
  return null;
}
function staticPrefix(node, constants, bindings, depth = 0) {
  if (!node || depth > 8) return null;
  const exact = staticValue(node, constants, 0, bindings);
  if (typeof exact === 'string') return exact;
  if (node.type === 'TemplateLiteral') return node.quasis[0]?.value?.cooked || '';
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const leftExact = staticValue(node.left, constants, 0, bindings);
    if (typeof leftExact === 'string') return leftExact + (staticPrefix(node.right, constants, bindings, depth + 1) || '');
    return staticPrefix(node.left, constants, bindings, depth + 1);
  }
  return null;
}
function staticMemberPath(node, constants, bindings) {
  const parts = [];
  while (node?.type === 'MemberExpression') {
    const part = node.computed ? staticValue(node.property, constants, 0, bindings) : node.property.name;
    if (part === undefined || part === null) return '';
    parts.unshift(String(part));
    node = node.object;
  }
  if (node?.type === 'Identifier') parts.unshift(node.name);
  return parts.join('.');
}
function staticLoaderSpecifier(node, constants, bindings) {
  if (node?.type === 'NewExpression' && node.callee.type === 'Identifier' && node.callee.name === 'URL' && !bindings.get(node.callee)) {
    const base = node.arguments[1];
    const isImportMetaUrl = base?.type === 'MemberExpression' &&
      base.object?.type === 'MetaProperty' && base.object.meta?.name === 'import' &&
      base.object.property?.name === 'meta' && base.property?.name === 'url';
    // A relative URL is file-relative only when its base is the current
    // module URL. Other bases may point at a page or remote origin.
    if (!isImportMetaUrl) return undefined;
    return staticValue(node.arguments[0], constants, 0, bindings);
  }
  return staticValue(node, constants, 0, bindings);
}
function staticValue(node, constants, depth = 0, bindings = null) {
  if (!node || depth > 8) return undefined;
  if (node.type === 'Literal') return node.value;
  if (node.type === 'ArrayExpression') {
    const values = [];
    for (const element of node.elements) {
      if (!element) return undefined;
      if (element.type === 'SpreadElement') {
        const spread = staticValue(element.argument, constants, depth + 1, bindings);
        if (!Array.isArray(spread)) return undefined;
        values.push(...spread);
      } else {
        const value = staticValue(element, constants, depth + 1, bindings);
        if (value === undefined) return undefined;
        values.push(value);
      }
    }
    return values;
  }
  if (node.type === 'ObjectExpression') {
    const value = {};
    for (const property of node.properties || []) {
      if (property.type !== 'Property' || property.kind !== 'init' || property.method) return undefined;
      const key = property.computed
        ? staticValue(property.key, constants, depth + 1, bindings)
        : property.key.name ?? property.key.value;
      const item = staticValue(property.value, constants, depth + 1, bindings);
      if ((typeof key !== 'string' && typeof key !== 'number') || item === undefined) return undefined;
      value[String(key)] = item;
    }
    return value;
  }
  if (node.type === 'MemberExpression') {
    const object = staticValue(node.object, constants, depth + 1, bindings);
    const property = node.computed
      ? staticValue(node.property, constants, depth + 1, bindings)
      : node.property.name;
    if (typeof property !== 'string' && typeof property !== 'number') return undefined;
    if (Array.isArray(object) && object.length && object.every(item =>
      item && typeof item === 'object' && !Array.isArray(item) &&
      Object.prototype.hasOwnProperty.call(item, String(property)))) {
      const values = object.map(item => item[String(property)]);
      if (values.some(item => item === undefined)) return undefined;
      if (values.every(Array.isArray)) return [...new Set(values.flat())];
      return [...new Set(values)];
    }
    if (object && typeof object === 'object' && !Array.isArray(object) &&
        Object.prototype.hasOwnProperty.call(object, String(property))) return object[String(property)];
  }
  if (node.type === 'ConditionalExpression') {
    const consequent = staticValue(node.consequent, constants, depth + 1, bindings);
    const alternate = staticValue(node.alternate, constants, depth + 1, bindings);
    if (Array.isArray(consequent) && Array.isArray(alternate)) return [...new Set([...consequent, ...alternate])];
    return consequent !== undefined && Object.is(consequent, alternate) ? consequent : undefined;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  if (node.type === 'Identifier') {
    const key = bindings && bindings.get(node);
    return key ? constants.get(key) : constants.get('__globalName:' + node.name);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = staticValue(node.left, constants, depth + 1, bindings), right = staticValue(node.right, constants, depth + 1, bindings);
    if (left !== undefined && right !== undefined && ['string', 'number'].includes(typeof left) && ['string', 'number'].includes(typeof right)) return String(left) + String(right);
  }
  if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
    const method = node.callee.computed ? staticValue(node.callee.property, constants, depth + 1, bindings) : node.callee.property.name;
    if (node.callee.object.type === 'Identifier' && node.callee.object.name === 'path' && ['join', 'resolve'].includes(method)) {
      const parts = node.arguments.map(arg => staticValue(arg, constants, depth + 1, bindings));
      if (parts.every(part => typeof part === 'string')) return method === 'join' ? path.join(...parts) : path.resolve(...parts);
    }
    if (method === 'filter') {
      const candidates = staticValue(node.callee.object, constants, depth + 1, bindings);
      if (Array.isArray(candidates)) return candidates;
    }
  }
  if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && bindings) {
    const binding = bindings.get(node.callee);
    const uniqueTopLevelBinding = constants.get('__uniqueTopLevelFunction:' + node.callee.name);
    if (!binding || binding === uniqueTopLevelBinding) {
      const returnedCandidates = constants.get(uniqueTopLevelBinding || binding);
      if (Array.isArray(returnedCandidates)) return returnedCandidates;
    }
  }
  return undefined;
}
function sourceConstructionForm(node, initializers, bindings, depth = 0, seen = new Set()) {
  if (!node || depth > 8) return 'unresolved-source-expression';
  if (node.type === 'Identifier') {
    const key = bindings.get(node);
    if (!key || seen.has(key) || !initializers.has(key)) return 'unresolved-binding';
    if (initializers.get(key)?.type === 'SourceParameter') return 'function-parameter-source';
    if (initializers.get(key)?.type === 'MutableSourceBinding') return 'mutable-binding-source';
    if (initializers.get(key)?.type === 'MutatedArraySource') return 'mutated-array-source';
    const nextSeen = new Set(seen);
    nextSeen.add(key);
    return sourceConstructionForm(initializers.get(key), initializers, bindings, depth + 1, nextSeen);
  }
  if (node.type === 'Literal') return 'literal-source';
  if (node.type === 'TemplateLiteral') return node.expressions.length ? 'template-generated-source' : 'literal-source';
  if (node.type === 'BinaryExpression' && node.operator === '+') return 'concatenated-source';
  if (node.type === 'ArrayExpression') return 'array-source';
  if (node.type === 'CallExpression') {
    const callee = node.callee;
    const method = callee.type === 'MemberExpression'
      ? (callee.computed ? callee.property.value : callee.property.name) : callee.name;
    if (method === 'readFileSync') return 'file-read-source';
    if (['slice', 'substring', 'substr', 'match', 'replace', 'trim', 'trimStart', 'trimEnd'].includes(method)) return 'extracted-source';
    if (method === 'join') {
      const receiverForm = callee.type === 'MemberExpression'
        ? sourceConstructionForm(callee.object, initializers, bindings, depth + 1, seen)
        : null;
      return receiverForm === 'mutated-array-source' ? 'mutated-array-source' : 'joined-fragments-source';
    }
    return 'call-generated-source';
  }
  return 'other-source-expression';
}
function sourceOriginFiles(node, initializers, bindings, sourceFiles, depth = 0, seen = new Set(), functionSummaries = new Map(), callSeen = new Set(), substitutions = new Map()) {
  if (!node || depth > 8) return [];
  const merge = groups => [...new Set(groups.flat())].sort();
  if (node.type === 'Identifier') {
    const key = bindings.get(node);
    // A single source identifier can be represented by multiple resolved
    // eslint-scope Variable identities (notably function parameters and
    // declaration-name scopes). Apply a call substitution only when every
    // matching identity agrees on the same argument expression.
    const identifierKeys = bindings.allKeysByIdentifier?.get(node) || new Set(key ? [key] : []);
    const mappedArguments = [...new Set([...identifierKeys]
      .filter(identifierKey => substitutions.has(identifierKey))
      .map(identifierKey => substitutions.get(identifierKey)))];
    if (mappedArguments.length === 1) {
      return sourceOriginFiles(mappedArguments[0], initializers, bindings, sourceFiles,
        depth + 1, seen, functionSummaries, callSeen, substitutions);
    }
    // Some FunctionDeclaration parameter references are exposed by
    // eslint-scope through a distinct Variable identity from the parameter
    // declaration. A name-based fallback is safe only for summaries that
    // separately prove the parameter name is unshadowed throughout the
    // function's single return expression.
    const namedArgument = substitutions.get('$source-parameter:' + node.name);
    if (namedArgument) {
      return sourceOriginFiles(namedArgument, initializers, bindings, sourceFiles,
        depth + 1, seen, functionSummaries, callSeen, substitutions);
    }
    if (mappedArguments.length > 1 || !key || seen.has(key)) return [];
    const exact = sourceFiles.get(key);
    if (exact) return [exact];
    const initializer = initializers.get(key);
    if (!initializer || initializer.type === 'SourceParameter') return [];
    const nextSeen = new Set(seen);
    nextSeen.add(key);
    return sourceOriginFiles(initializer, initializers, bindings, sourceFiles, depth + 1, nextSeen, functionSummaries, callSeen, substitutions);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return merge([
      sourceOriginFiles(node.left, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions),
      sourceOriginFiles(node.right, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions)
    ]);
  }
  if (node.type === 'TemplateLiteral') {
    return merge(node.expressions.map(expression =>
      sourceOriginFiles(expression, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions)));
  }
  if (node.type === 'ConditionalExpression') {
    // Either branch may supply the executed source. Preserve every proven
    // origin without treating the conditional result as one exact file.
    return merge([
      sourceOriginFiles(node.consequent, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions),
      sourceOriginFiles(node.alternate, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions)
    ]);
  }
  if (node.type === 'LogicalExpression') {
    // Short-circuit expressions can return either operand; union their
    // proven origins and leave the execution boundary unresolved.
    return merge([
      sourceOriginFiles(node.left, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions),
      sourceOriginFiles(node.right, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions)
    ]);
  }
  if (node.type === 'ArrayExpression') {
    return merge(node.elements.filter(Boolean).map(element =>
      sourceOriginFiles(element, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions)));
  }
  if (node.type === 'CallExpression') {
    const callee = node.callee;
    const method = callee.type === 'MemberExpression'
      ? (callee.computed ? callee.property.value : callee.property.name) : callee.name;
    if (callee.type === 'MemberExpression' &&
        ['slice', 'substring', 'substr', 'match', 'replace', 'join', 'trim', 'trimStart', 'trimEnd'].includes(method)) {
      const inputs = [sourceOriginFiles(callee.object, initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions)];
      // replace() can introduce source through its replacement value, and
      // join() can introduce source through its separator. Trace those inputs
      // as well as the receiver; other arguments are patterns/ranges.
      if (method === 'replace' && node.arguments[1]) {
        inputs.push(sourceOriginFiles(node.arguments[1], initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions));
      }
      if (method === 'join' && node.arguments[0]) {
        inputs.push(sourceOriginFiles(node.arguments[0], initializers, bindings, sourceFiles, depth + 1, seen, functionSummaries, callSeen, substitutions));
      }
      return merge(inputs);
    }
    if (callee.type === 'Identifier') {
      const key = bindings.get(callee);
      // A function declaration can have multiple eslint-scope identities
      // attached to its declaration node. Resolve a call only when its
      // reference identities agree on exactly one proven summary; this
      // recovers declaration/call identity without guessing across overloads.
      const calleeKeys = bindings.allKeysByIdentifier?.get(callee) || new Set(key ? [key] : []);
      const summaries = [...new Set([...calleeKeys]
        .map(calleeKey => functionSummaries.get(calleeKey))
        .filter(Boolean))];
      let summary = summaries.length === 1 ? summaries[0] : null;
      let summaryCallKey = key;
      if (!summary && !key) {
        // An unresolved call identifier has no lexical binding to a nearer
        // declaration. Permit only a uniquely proven top-level declaration
        // summary; duplicate declaration names are removed from this index.
        const named = functionSummaries.byName?.get(callee.name);
        if (named) {
          summary = named.summary;
          summaryCallKey = named.functionKey;
        }
      } else if (!summary && key && key.startsWith(callee.name + '@')) {
        const named = functionSummaries.byName?.get(callee.name);
        if (named && named.functionKey === key) summary = named.summary;
      }
      if (summary && summaryCallKey && !callSeen.has(summaryCallKey) && summary.params.length === node.arguments.length) {
        const mapped = new Map(substitutions);
        summary.params.forEach((parameterKeys, index) => {
          for (const parameterKey of parameterKeys) mapped.set(parameterKey, node.arguments[index]);
        });
        summary.parameterNames?.forEach((parameterName, index) => {
          mapped.set('$source-parameter:' + parameterName, node.arguments[index]);
        });
        const nextCalls = new Set(callSeen);
        nextCalls.add(summaryCallKey);
        return sourceOriginFiles(summary.returnExpression, initializers, bindings, sourceFiles,
          depth + 1, seen, functionSummaries, nextCalls, mapped);
      }
    }
  }
  return [];
}
function markSourceParameterPattern(pattern, bindings, initializers) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') {
    const key = bindings.get(pattern);
    if (key && !initializers.has(key)) initializers.set(key, { type: 'SourceParameter' });
    return;
  }
  if (pattern.type === 'RestElement') {
    markSourceParameterPattern(pattern.argument, bindings, initializers);
    return;
  }
  if (pattern.type === 'AssignmentPattern') {
    markSourceParameterPattern(pattern.left, bindings, initializers);
    return;
  }
  if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements || []) {
      markSourceParameterPattern(element, bindings, initializers);
    }
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties || []) {
      if (property.type === 'RestElement') {
        markSourceParameterPattern(property.argument, bindings, initializers);
      } else {
        markSourceParameterPattern(property.value, bindings, initializers);
      }
    }
  }
}
function sourceConstructionFormForSite(node, initializers, bindings) {
  return sourceConstructionForm(node, initializers || new Map(), bindings || new Map());
}
function bindingMap(ast) {
  const manager = eslintScope.analyze(ast, { ecmaVersion: 2022, sourceType: ast.sourceType || 'script', optimistic: false, ignoreEval: false });
  const ids = new Map();
  const allKeysByIdentifier = new Map();
  const addIdentifierKey = (identifier, key) => {
    if (!identifier || !key) return;
    if (!allKeysByIdentifier.has(identifier)) allKeysByIdentifier.set(identifier, new Set());
    allKeysByIdentifier.get(identifier).add(key);
    if (!ids.has(identifier)) ids.set(identifier, key);
  };
  const variableKeys = new Map();
  for (const scope of manager.scopes) {
    for (const variable of scope.variables || []) {
      const def = variable.identifiers && variable.identifiers[0];
      const key = variable.name + '@' + (def && def.loc ? def.loc.start.line : 0) + ':' + (def && def.loc ? def.loc.start.column : 0);
      variableKeys.set(variable, key);
      // A FunctionDeclaration name can be exposed by both its outer
      // declaration binding and its inner function-name scope. Retain every
      // resolved identity for the shared declaration node; call references
      // use the identity of their own resolved Variable.
      for (const id of variable.identifiers || []) addIdentifierKey(id, key);
      for (const item of variable.defs || []) if (item.name) addIdentifierKey(item.name, key);
    }
  }
  // References must reuse the exact canonical key assigned to their resolved
  // eslint-scope Variable. Reconstructing the key from a reference's view of
  // its declaration can diverge for function-name and parameter bindings.
  for (const scope of manager.scopes) {
    for (const ref of scope.references || []) {
      if (!ref.resolved) continue;
      const key = variableKeys.get(ref.resolved);
      if (key) {
        addIdentifierKey(ref.identifier, key);
        // Parameter references can resolve through multiple eslint-scope
        // Variable identities. Attach each resolved identity to the original
        // declaration so helper-call substitutions cover the actual reads.
        for (const id of ref.resolved.identifiers || []) addIdentifierKey(id, key);
        for (const item of ref.resolved.defs || []) if (item.name) addIdentifierKey(item.name, key);
      }
    }
  }
  ids.allKeysByIdentifier = allKeysByIdentifier;
  // Share the exact scope graph with runtime-flow analysis instead of
  // rebuilding the same eslint-scope model for every source file.
  ids.scopeManager = manager;
  return ids;
}
function directFunctionReturns(functionNode) {
  const returns = [];
  function walk(node, root = false) {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
    if (!root && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
    if (node.type === 'ReturnStatement') returns.push(node);
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'start', 'end', 'range'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(child => walk(child));
      else if (value && typeof value.type === 'string') walk(value);
    }
  }
  walk(functionNode.body, true);
  return returns;
}
function analyze(root = path.resolve(__dirname, '..')) {
  analysisProfile.traversalCalls = 0;
  analysisProfile.traversalNodes = 0;
  analysisProfile.traversalDurationMs = 0;
  analysisProfile.bindingAnalysisCalls = 0;
  analysisProfile.bindingAnalysisDurationMs = 0;
  root = path.resolve(root);
  const files = walk(root), fileSet = new Set(files), asts = new Map(), errors = [];
  for (const file of files) { try { asts.set(file, parse(file)); } catch (error) { errors.push({ file: rel(root, file), error: error.message }); } }
  const edges = [], sites = [], roots = new Set(), uncertainty = [];
  const addEdge = (from, to, kind, file, line, detail) => {
    if (from && to) edges.push({ from: rel(root, from), to: rel(root, to), kind, file: rel(root, file), line, detail: detail || null });
  };
  const addSite = (file, node, kind, spec, target, certainty, rootScope, scopePath = null) => {
    const site = { file: rel(root, file), line: node.loc.start.line, kind, expression: spec == null ? null : String(spec), resolved: target ? rel(root, target) : null, certainty, affectedRoots: rootScope || [], scopePath };
    sites.push(site);
    if (!target && certainty.startsWith('unresolved')) uncertainty.push(site);
    if (target) addEdge(file, target, kind, file, node.loc.start.line, spec);
  };

  // Explicit execution roots: Node package scripts and MV3 manifest entrypoints.
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const addPackageScriptTarget = spec => {
        const normalized = spec.replace(/^\.\//, '');
        if (!normalized.includes('*') && !normalized.includes('?')) {
          const target = resolveFile(pkgPath, normalized, fileSet);
          if (target) roots.add(target);
          return;
        }
        const directory = path.resolve(root, path.dirname(normalized));
        if (!fs.existsSync(directory)) return;
        const pattern = path.basename(normalized);
      const matcher = new RegExp('^' + pattern.replace(/\./g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.') + String.fromCharCode(36));
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          if (!entry.isFile() || !matcher.test(entry.name)) continue;
          const target = resolveFile(pkgPath, path.posix.join(path.dirname(normalized), entry.name), fileSet);
          if (target) roots.add(target);
        }
      };
      for (const command of Object.values(pkg.scripts || {})) {
        const match = /(?:^|&&|\|\||;)\s*(?:node|nodejs)\s+(?:--[^ ]+\s+)*([^\s;&|]+)/g;
        let found;
        while ((found = match.exec(command))) addPackageScriptTarget(found[1]);
      }
    } catch (error) { errors.push({ file: 'package.json', error: error.message }); }
  }
  // Playwright loads its config and test specs as independent execution
  // roots. They are not necessarily imported by the config's static module graph.
  const playwrightConfig = path.join(root, 'playwright.config.js');
  if (fileSet.has(playwrightConfig)) roots.add(playwrightConfig);
  const browserTestsDir = path.join(root, 'tests', 'browser');
  if (fs.existsSync(browserTestsDir)) {
    for (const file of walk(browserTestsDir)) {
      if (/\.(?:spec|test)\.(?:js|cjs|mjs)$/i.test(file)) roots.add(file);
    }
  }
  // CI workflows execute repository scripts directly. Include those commands
  // as roots so test/build tooling is not misreported as unreferenced source.
  const workflowDir = path.join(root, '.github', 'workflows');
  const compositeActionDir = path.join(root, '.github', 'actions');
  function collectWorkflowFiles(dir) {
    const found = [];
    if (!fs.existsSync(dir)) return found;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) found.push(...collectWorkflowFiles(file));
      else if (entry.isFile() && /^(?:action|workflow)\.ya?ml$/i.test(entry.name)) found.push(file);
      else if (entry.isFile() && /\.ya?ml$/i.test(entry.name) && dir === workflowDir) found.push(file);
    }
    return found;
  }
  const addWorkflowTarget = (spec, baseDirectories = [root]) => {
    if (!spec) return;
    const normalized = spec.replace(/^\.\//, '');
    if (!normalized.includes('*') && !normalized.includes('?')) {
      for (const base of baseDirectories) {
        const target = resolveFile(path.join(base, 'package.json'), normalized, fileSet);
        if (target) roots.add(target);
      }
      return;
    }
    // Support simple filename globs used by Node's test runner and shell loops.
    for (const base of baseDirectories) {
      const directory = path.resolve(base, path.dirname(normalized));
      if (!fs.existsSync(directory)) continue;
      const pattern = path.basename(normalized);
      const matcher = new RegExp('^' + pattern.replace(/\./g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.') + String.fromCharCode(36));
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isFile() || !matcher.test(entry.name)) continue;
        const target = resolveFile(path.join(base, 'package.json'), path.posix.join(path.dirname(normalized), entry.name), fileSet);
        if (target) roots.add(target);
      }
    }
  };
  for (const workflowFile of [...collectWorkflowFiles(workflowDir), ...collectWorkflowFiles(compositeActionDir)]) {
    const workflowSource = fs.readFileSync(workflowFile, 'utf8');
    const workingDirectories = [root];
    for (const match of workflowSource.matchAll(/^\s*(?:-\s*)?working-directory:\s*(?:"([^"]+)"|'([^']+)'|([^\s#]+))\s*$/gm)) {
      const value = match[1] || match[2] || match[3];
      if (value && !value.startsWith('$')) workingDirectories.push(path.resolve(root, value));
    }
    const uniqueWorkingDirectories = [...new Set(workingDirectories)];
    const commandPattern = /\bnode(?:js)?\s+(?:--[^\s]+\s+)*(?:\.\/)?((?:[A-Za-z0-9_.*?-]+\/)*[A-Za-z0-9_.*?-]+\.(?:js|cjs|mjs))/g;
    let command;
    while ((command = commandPattern.exec(workflowSource))) addWorkflowTarget(command[1], uniqueWorkingDirectories);
    const shellGlobPattern = /scripts\/test-[A-Za-z0-9_.*?/-]+\.js(?=[;\s]|$)/g;
    while ((command = shellGlobPattern.exec(workflowSource))) addWorkflowTarget(command[0], uniqueWorkingDirectories);
  }
  // Playwright reporter modules are loaded by name from configuration rather than static imports.
  if (fileSet.has(playwrightConfig)) {
    const configSource = fs.readFileSync(playwrightConfig, 'utf8');
    const reporterPattern = /(?:\.\/)?tests\/browser\/[A-Za-z0-9_.-]+\.js/g;
    let reporter;
    while ((reporter = reporterPattern.exec(configSource))) addWorkflowTarget(reporter[0]);
  }

  const manifestPath = path.join(root, 'extension', 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const refs = [manifest.background && manifest.background.service_worker,
        manifest.action && manifest.action.default_popup, manifest.options_page,
        manifest.devtools_page, ...(manifest.content_scripts || []).flatMap(item => item.js || [])].filter(Boolean);
      for (const spec of refs) { const target = resolveFile(manifestPath, spec, fileSet); if (target) roots.add(target); }
    } catch (error) { errors.push({ file: 'extension/manifest.json', error: error.message }); }
  }
  // Every extension-owned HTML page is an executable entrypoint when opened
  // directly or by chrome.runtime.getURL(). This includes the manifest options
  // page and transient handoff pages created by the background worker.
  const htmlEntrypoints = [];
  function collectHtml(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) collectHtml(file);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) htmlEntrypoints.push(file);
    }
  }
  const extensionRoot = path.join(root, 'extension');
  if (fs.existsSync(extensionRoot)) collectHtml(extensionRoot);
  for (const file of htmlEntrypoints) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      const target = resolveFile(file, match[1], fileSet); if (target) roots.add(target);
    }
  }

  const resolveInjected = spec => resolveFile(path.join(root, 'extension', 'manifest.json'), spec, fileSet);
  const bindingByFile = new Map(), constantsByFile = new Map(), sourceFileBindingsByFile = new Map(),
    sourceConstructionBindingsByFile = new Map(), sourceFunctionSummariesByFile = new Map(),
    functionArraySummaries = [];
  for (const [file, ast] of asts) {
    const bindingStarted = process.hrtime.bigint();
    bindingByFile.set(file, bindingMap(ast));
    analysisProfile.bindingAnalysisCalls++;
    analysisProfile.bindingAnalysisDurationMs += Number(process.hrtime.bigint() - bindingStarted) / 1e6;
    const sourceInitializers = new Map();
    const bindings = bindingByFile.get(file);
    visit(ast, (node, parent) => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          parent?.type === 'VariableDeclaration') {
        const key = bindings.get(node.id);
        if (key && parent.kind === 'const' && node.init) {
          sourceInitializers.set(key, node.init);
        } else if (key && parent.kind !== 'const') {
          // Mutable bindings are recorded as a boundary, never followed to
          // their initializer: later writes may change the executed source.
          sourceInitializers.set(key, { type: 'MutableSourceBinding' });
        }
      }
      if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
        for (const parameter of node.params || []) {
          markSourceParameterPattern(parameter, bindings, sourceInitializers);
        }
      }
    });
    // A const array is still mutable. Track direct, binding-resolved mutators
    // and indexed writes so an empty initializer is not mistaken for the
    // complete source later joined for dynamic execution.
    const arrayMutators = new Set(['push', 'unshift', 'splice', 'sort', 'reverse', 'copyWithin', 'fill']);
    visit(ast, node => {
      let target = null;
      if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
          !node.callee.computed && arrayMutators.has(node.callee.property?.name) &&
          node.callee.object?.type === 'Identifier') {
        target = node.callee.object;
      } else if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression' &&
          node.left.object?.type === 'Identifier') {
        target = node.left.object;
      }
      if (!target) return;
      const key = bindings.get(target);
      const initializer = key && sourceInitializers.get(key);
      if (initializer?.type === 'ArrayExpression') {
        sourceInitializers.set(key, { type: 'MutatedArraySource' });
      }
    });
    sourceConstructionBindingsByFile.set(file, sourceInitializers);
    const constants = new Map(), moduleBindings = new Map();
    constants.set('__globalName:__dirname', path.dirname(file));
    constants.set('__globalName:__filename', file);
    // Immutable literal CommonJS module bindings provide receiver identity.
    visit(ast, (node, parent) => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.init?.type === 'CallExpression' && node.init.callee.type === 'Identifier' &&
          node.init.callee.name === 'require' && !bindings.get(node.init.callee) &&
          !ast.body.some(statement =>
            statement.type === 'FunctionDeclaration' && statement.id?.name === 'require') &&
          node.init.arguments[0]?.type === 'Literal' && typeof node.init.arguments[0].value === 'string' &&
          node.init.arguments[0].value && parent?.type === 'VariableDeclaration' && parent.kind === 'const') {
        const key = bindings.get(node.id);
        if (key) moduleBindings.set(key, node.init.arguments[0].value);
      }
      if (node.type === 'ImportDeclaration' && typeof node.source.value === 'string') {
        for (const specifier of node.specifiers || []) {
          if (specifier.type !== 'ImportNamespaceSpecifier') continue;
          const key = bindings.get(specifier.local);
          if (key) moduleBindings.set(key, node.source.value);
        }
      }
    });
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
        const value = staticValue(node.init, constants, 0, bindings), key = bindings.get(node.id);
        if (value !== undefined && key) constants.set(key, value);
      }
    });
    // Summarize functions whose every statically known array return can be
    // enumerated. The union is an over-approximation of possible injected files.
    const topLevelFunctionCounts = new Map();
    visit(ast, (node, parent) => {
      if (node.type === 'FunctionDeclaration' && node.id && parent && parent.type === 'Program') {
        topLevelFunctionCounts.set(node.id.name, (topLevelFunctionCounts.get(node.id.name) || 0) + 1);
      }
    });
    visit(ast, (node, parent) => {
      if (node.type !== 'FunctionDeclaration' || !node.id) return;
      const returns = directFunctionReturns(node);
      if (!returns.length || returns.some(item => !item.argument)) return;
      const returnedArrays = returns.map(item => staticValue(item.argument, constants, 0, bindings));
      // Only summarize when every direct return is a statically enumerable
      // array of non-empty strings. Ignore nested callback returns and mixed
      // or unknown return paths rather than inventing an incomplete target set.
      if (returnedArrays.some(value => !Array.isArray(value) ||
          value.some(item => typeof item !== 'string' || !item))) return;
      const candidates = returnedArrays.flat();
      const key = bindings.get(node.id);
      if (key) {
        const values = [...new Set(candidates)];
        if (values.length) {
          constants.set(key, values);
          functionArraySummaries.push({ file: rel(root, file), name: node.id.name, binding: key, values });
          if (parent && parent.type === 'Program' && topLevelFunctionCounts.get(node.id.name) === 1) {
            constants.set('__uniqueTopLevelFunction:' + node.id.name, key);
          }
        }
      }
    });
    // Re-evaluate declarators after function summaries are available so
    // aliases, conditionals, and filtered file lists inherit bounded targets.
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || !node.init) return;
      const value = staticValue(node.init, constants, 0, bindings), key = bindings.get(node.id);
      if (value !== undefined && key) constants.set(key, value);
    });
    const constInitializers = new Map();
    visit(ast, (node, parent) => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          parent?.type === 'VariableDeclaration' && parent.kind === 'const' && node.init) {
        const key = bindings.get(node.id);
        if (key) constInitializers.set(key, node.init);
      }
    });
    const sourceFileBindings = new Map();
    visit(ast, (node, parent) => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
          parent?.type !== 'VariableDeclaration' || parent.kind !== 'const' || !node.init) return;
      const key = bindings.get(node.id);
      if (!key) return;
      if (node.init.type === 'Identifier') {
        const alias = bindings.get(node.init);
        if (alias && sourceFileBindings.has(alias)) sourceFileBindings.set(key, sourceFileBindings.get(alias));
        return;
      }
      if (node.init.type !== 'CallExpression' || node.init.callee.type !== 'MemberExpression' ||
          node.init.callee.computed || node.init.callee.property.name !== 'readFileSync' ||
          node.init.callee.object.type !== 'Identifier') return;
      const moduleKey = bindings.get(node.init.callee.object);
      const moduleName = moduleKey && moduleBindings.get(moduleKey);
      if (!['fs', 'node:fs'].includes(moduleName)) return;
      const pathArg = node.init.arguments[0];
      const resolveImmutablePathString = (expression, depth = 0, seen = new Set()) => {
        if (!expression || depth > 8) return undefined;
        if (expression.type === 'Literal' && typeof expression.value === 'string') return expression.value;
        if (expression.type === 'Identifier') {
          if (!bindings.get(expression) && expression.name === '__dirname') return path.dirname(file);
          if (!bindings.get(expression) && expression.name === '__filename') return file;
          const key = bindings.get(expression);
          if (!key || seen.has(key)) return undefined;
          const declaration = constInitializers.get(key);
          if (!declaration) return undefined;
          const nextSeen = new Set(seen);
          nextSeen.add(key);
          return resolveImmutablePathString(declaration, depth + 1, nextSeen);
        }
        if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0) {
          return expression.quasis[0]?.value?.cooked;
        }
        if (expression.type === 'BinaryExpression' && expression.operator === '+') {
          const left = resolveImmutablePathString(expression.left, depth + 1, seen);
          const right = resolveImmutablePathString(expression.right, depth + 1, seen);
          return typeof left === 'string' && typeof right === 'string' ? left + right : undefined;
        }
        if (expression.type === 'CallExpression' && expression.callee.type === 'MemberExpression' &&
            !expression.callee.computed && expression.callee.object.type === 'Identifier' &&
            ['join', 'resolve'].includes(expression.callee.property.name)) {
          const pathKey = bindings.get(expression.callee.object);
          if (!['path', 'node:path'].includes(pathKey && moduleBindings.get(pathKey))) return undefined;
          const parts = expression.arguments.map(argument =>
            resolveImmutablePathString(argument, depth + 1, seen));
          if (parts.some(part => typeof part !== 'string')) return undefined;
          return expression.callee.property.name === 'join'
            ? path.join(...parts) : path.resolve(...parts);
        }
        return undefined;
      };
      const spec = resolveImmutablePathString(pathArg);
      if (typeof spec !== 'string') return;
      const target = resolveFile(file, spec, fileSet);
      if (target) sourceFileBindings.set(key, target);
    });
    sourceFileBindingsByFile.set(file, sourceFileBindings);
    const sourceFunctionSummaries = new Map();
    const sourceFunctionSummariesByName = new Map();
    const ambiguousSourceFunctionSummaryNames = new Set();
    const functionNodes = [], declarationKinds = new Map();
    visit(ast, (node, parent) => {
      if (node.type === 'VariableDeclaration') {
        for (const declaration of node.declarations || []) declarationKinds.set(declaration, node.kind);
      }
      if (node.type === 'FunctionDeclaration' && node.id && parent?.type === 'Program') {
        functionNodes.push({ fn: node, bindingIdentifier: node.id });
      } else if (['FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) &&
          parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && declarationKinds.get(parent) === 'const' && !node.id) {
        functionNodes.push({ fn: node, bindingIdentifier: parent.id });
      }
    });
    for (const { fn, bindingIdentifier } of functionNodes) {
      // FunctionDeclaration references resolve against the outer lexical
      // binding. eslint-scope also exposes the declaration identifier in an
      // inner function-name scope, so derive the declaration key from its
      // source identity rather than whichever scope first indexed that node.
      // Immutable const function expressions/arrows retain their variable key.
      const functionKey = fn.type === 'FunctionDeclaration' && fn.id?.loc
        ? fn.id.name + '@' + fn.id.loc.start.line + ':' + fn.id.loc.start.column
        : bindings.get(bindingIdentifier);
      const returns = directFunctionReturns(fn);
      if (!functionKey || returns.length !== 1 || !returns[0].argument ||
          fn.params.some(parameter => parameter.type !== 'Identifier')) continue;
      const parameterKeys = fn.params.map(parameter => {
        const keys = [...(bindings.allKeysByIdentifier?.get(parameter) || [])];
        const primary = bindings.get(parameter);
        if (primary && !keys.includes(primary)) keys.unshift(primary);
        return keys;
      });
      if (parameterKeys.some(keys => keys.length === 0)) continue;
      const parameterBindingKeys = new Set(parameterKeys.flat());
      let safe = true;
      visit(ast, (node, parent) => {
        if (node.type === 'Identifier' && bindings.get(node) === functionKey &&
            node !== bindingIdentifier && !(parent?.type === 'CallExpression' && parent.callee === node)) safe = false;
        if (node.type === 'Identifier' && parameterBindingKeys.has(bindings.get(node))) {
          if ((parent?.type === 'AssignmentExpression' && parent.left === node) ||
              (parent?.type === 'UpdateExpression' && parent.argument === node)) safe = false;
        }
        if (node !== fn && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) &&
            fn.start < node.start && node.end < fn.end) safe = false;
      });
      const parameterNames = fn.params.map(parameter => parameter.name);
      // Name-based parameter fallback is permitted only when each parameter
      // name is unique and every occurrence inside the function is either its
      // declaration or part of the one direct return expression. This rules
      // out block-scoped shadowing and unrelated reads/writes.
      if (new Set(parameterNames).size !== parameterNames.length) safe = false;
      visit(fn, node => {
        if (!safe || node.type !== 'Identifier' || !parameterNames.includes(node.name) ||
            fn.params.includes(node)) return;
        if (node.start < returns[0].argument.start || node.end > returns[0].argument.end) {
          safe = false;
        }
      });
      if (safe) {
        const summary = {
          params: parameterKeys,
          parameterNames,
          returnExpression: returns[0].argument
        };
        sourceFunctionSummaries.set(functionKey, summary);
        // eslint-scope can expose a declaration identifier through distinct
        // outer and inner function-name variables. Call-site references use
        // the resolved reference key, which need not be the declaration key
        // selected above. Index the same proven summary under both identities;
        // no additional function or callsite is admitted by this alias.
        const declarationKeys = bindings.allKeysByIdentifier?.get(bindingIdentifier) || [];
        for (const declarationKey of declarationKeys) {
          sourceFunctionSummaries.set(declarationKey, summary);
        }
        const referenceKey = bindings.get(bindingIdentifier);
        if (referenceKey) sourceFunctionSummaries.set(referenceKey, summary);
        if (fn.type === 'FunctionDeclaration' && ast.body.some(statement => statement === fn)) {
          if (sourceFunctionSummariesByName.has(fn.id.name)) {
            sourceFunctionSummariesByName.delete(fn.id.name);
            ambiguousSourceFunctionSummaryNames.add(fn.id.name);
          } else if (!ambiguousSourceFunctionSummaryNames.has(fn.id.name)) {
            sourceFunctionSummariesByName.set(fn.id.name, { summary, functionKey });
          }
        }
      }
    }
    sourceFunctionSummaries.byName = sourceFunctionSummariesByName;
    sourceFunctionSummariesByFile.set(file, sourceFunctionSummaries);
    constantsByFile.set(file, constants);
  }

  // Tests that evaluate code inside the extension service worker can refer
  // to its global content-script file arrays without declaring local bindings.
  // Import only these explicit shared runtime constants into unresolved global
  // identifier lookups; never override a locally bound identifier.
  const sharedBackgroundFile = path.join(root, 'extension', 'background.js');
  const sharedBackgroundAst = asts.get(sharedBackgroundFile);
  const sharedBackgroundBindings = bindingByFile.get(sharedBackgroundFile);
  const sharedBackgroundConstants = constantsByFile.get(sharedBackgroundFile);
  const sharedRuntimeConstantNames = new Set([
    'BLB_CONTENT_SCRIPT_FILES',
    'SCRIPT_TAGGER_CONTENT_SCRIPT_FILES',
    'BIBLEREF_RANGE_CONTENT_SCRIPT_FILES'
  ]);
  const sharedRuntimeConstants = new Map();
  if (sharedBackgroundAst && sharedBackgroundBindings && sharedBackgroundConstants) {
    for (const statement of sharedBackgroundAst.body) {
      if (statement.type !== 'VariableDeclaration') continue;
      for (const declaration of statement.declarations || []) {
        if (declaration.id.type !== 'Identifier' || !sharedRuntimeConstantNames.has(declaration.id.name)) continue;
        const key = sharedBackgroundBindings.get(declaration.id);
        const value = key && sharedBackgroundConstants.get(key);
        if (Array.isArray(value) && value.every(item => typeof item === 'string' && item.length)) {
          sharedRuntimeConstants.set(declaration.id.name, value);
        }
      }
    }
  }
  for (const constants of constantsByFile.values()) {
    for (const [name, value] of sharedRuntimeConstants) constants.set('__globalName:' + name, value);
  }

  const loopValuesByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file), constants = constantsByFile.get(file), loopValues = new Map();
    const objectLoopBindings = new Set(), objectLoopDeclarations = new Set();
    visit(ast, node => {
      if (node.type !== 'ForOfStatement' || node.left.type !== 'VariableDeclaration' ||
          node.left.declarations.length !== 1 || node.left.declarations[0].id.type !== 'Identifier') return;
      const values = staticValue(node.right, constants, 0, bindings);
      const declaration = node.left.declarations[0].id;
      const key = bindings.get(declaration);
      if (Array.isArray(values) && key) {
        loopValues.set(key, values);
        // A const loop over a finite array of plain object literals gives a
        // bounded property-value set for that iteration binding. The member
        // resolver accepts only properties present on every object.
        if (node.left.kind === 'const' && values.length && values.every(value =>
          value && typeof value === 'object' && !Array.isArray(value))) {
          constants.set(key, values);
          objectLoopBindings.add(key);
          objectLoopDeclarations.add(declaration);
        }
      }
    });
    const unsafeObjectLoopBindings = new Set();
    const rootBinding = expression => {
      let current = expression;
      while (current?.type === 'MemberExpression') current = current.object;
      return current?.type === 'Identifier' ? bindings.get(current) : null;
    };
    const mutatingArrayMethods = new Set(['copyWithin', 'fill', 'pop', 'push', 'reverse', 'shift', 'sort', 'splice', 'unshift']);
    visit(ast, (node, parent) => {
      if (node.type === 'Identifier') {
        const key = bindings.get(node);
        if (objectLoopBindings.has(key) && !objectLoopDeclarations.has(node) &&
            !(parent?.type === 'MemberExpression' && parent.object === node)) {
          unsafeObjectLoopBindings.add(key);
        }
      }
      if (node.type === 'AssignmentExpression' && rootBinding(node.left) &&
          objectLoopBindings.has(rootBinding(node.left))) unsafeObjectLoopBindings.add(rootBinding(node.left));
      if (node.type === 'UpdateExpression' && rootBinding(node.argument) &&
          objectLoopBindings.has(rootBinding(node.argument))) unsafeObjectLoopBindings.add(rootBinding(node.argument));
      if (node.type === 'UnaryExpression' && node.operator === 'delete' && rootBinding(node.argument) &&
          objectLoopBindings.has(rootBinding(node.argument))) unsafeObjectLoopBindings.add(rootBinding(node.argument));
      if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
          mutatingArrayMethods.has(node.callee.property?.name) && rootBinding(node.callee.object) &&
          objectLoopBindings.has(rootBinding(node.callee.object))) unsafeObjectLoopBindings.add(rootBinding(node.callee.object));
    });
    for (const key of unsafeObjectLoopBindings) {
      constants.delete(key);
      loopValues.delete(key);
    }
    loopValuesByFile.set(file, loopValues);
  }

  // A const loop binding over a literal finite key list has a statically
  // bounded value set. Keep this separate from the broader importScripts
  // loop summary: only direct literal arrays qualify, so mutable array aliases
  // and reassigned let/var loop bindings remain uncertain.
  const immutableLiteralLoopValuesByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file), loopValues = new Map();
    visit(ast, node => {
      if (node.type !== 'ForOfStatement' || node.left.type !== 'VariableDeclaration' ||
          node.left.kind !== 'const' || node.left.declarations.length !== 1 ||
          node.left.declarations[0].id.type !== 'Identifier' || node.right.type !== 'ArrayExpression') return;
      const values = node.right.elements.map(element =>
        element && element.type !== 'SpreadElement' && element.type === 'Literal' &&
        (typeof element.value === 'string' || typeof element.value === 'number') ? element.value : undefined);
      if (!values.length || values.some(value => value === undefined)) return;
      const key = bindings.get(node.left.declarations[0].id);
      if (key) loopValues.set(key, [...new Set(values)]);
    });
    immutableLiteralLoopValuesByFile.set(file, loopValues);
  }

  // Propagate finite primitive arguments into a uniquely assigned global-window
  // helper only when every reference is either that one function assignment or
  // a direct call after the assignment. Any extra read, write, or unknown
  // caller keeps the parameter unknown.
  const computedFunctionArgumentValuesByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file), constants = constantsByFile.get(file);
    const helpers = new Map();
    const globalWindowProperty = node => node?.type === 'MemberExpression' &&
      !node.computed && node.object.type === 'Identifier' && node.object.name === 'window' &&
      !bindings.get(node.object) && node.property.type === 'Identifier'
      ? node.property.name : null;
    visit(ast, (node, parent) => {
      if (node.type !== 'MemberExpression') return;
      const name = globalWindowProperty(node);
      if (!name) return;
      if (!helpers.has(name)) helpers.set(name, { assignments: [], calls: [], invalidUse: false });
      const helper = helpers.get(name);
      if (parent?.type === 'AssignmentExpression' && parent.left === node && parent.operator === '=') {
        helper.assignments.push({ node: parent, value: parent.right });
      } else if (parent?.type === 'CallExpression' && parent.callee === node) {
        helper.calls.push(parent);
      } else helper.invalidUse = true;
    });
    const argumentValues = new Map();
    for (const helper of helpers.values()) {
      if (helper.invalidUse || helper.assignments.length !== 1 || !helper.calls.length) continue;
      const assignment = helper.assignments[0];
      const fn = assignment.value;
      if (!['FunctionExpression', 'ArrowFunctionExpression'].includes(fn?.type)) continue;
      if (helper.calls.some(call => call.start <= assignment.node.start)) continue;
      for (let index = 0; index < (fn.params || []).length; index++) {
        const parameter = fn.params[index];
        if (parameter.type !== 'Identifier') continue;
        const key = bindings.get(parameter);
        if (!key) continue;
        const values = helper.calls.map(call => staticValue(call.arguments[index], constants, 0, bindings));
        if (values.some(value => value === undefined ||
            !['string', 'number', 'boolean'].includes(typeof value))) continue;
        argumentValues.set(key, [...new Set(values)]);
      }
    }
    computedFunctionArgumentValuesByFile.set(file, argumentValues);
  }

  // Resolve finite arguments for the two browser callback APIs whose argument
  // contracts are explicit: Playwright page.evaluate(fn, ...args), and
  // chrome.scripting.executeScript({ func, args }). Every observed invocation
  // of the same inline callback must provide a finite primitive value.
  const computedCallbackArgumentValuesByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file), constants = constantsByFile.get(file);
    const callsByFunction = new Map();
    const wrappedExecuteScriptCalls = new WeakSet();
    visit(ast, node => {
      if (node.type !== 'CallExpression' || wrappedExecuteScriptCalls.has(node) ||
          node.callee?.type !== 'MemberExpression' || node.callee.computed ||
          node.callee.property?.type !== 'Identifier') return;
      const method = node.callee.property.name;
      let callback = null, args = null;
      if (method === 'evaluate' && node.callee.object?.type === 'Identifier' &&
          node.callee.object.name === 'page' && bindings.get(node.callee.object)) {
        callback = node.arguments[0];
        args = node.arguments.slice(1);
      } else if (method === 'evaluate' && node.callee.object?.type === 'Identifier' &&
          node.callee.object.name === 'extensionWorker' && bindings.get(node.callee.object)) {
        callback = node.arguments[0];
        args = node.arguments.slice(1);
      } else if (method === 'executeScript' && node.callee.object?.type === 'MemberExpression' &&
          !node.callee.object.computed && node.callee.object.property?.name === 'scripting' &&
          node.callee.object.object?.type === 'Identifier' &&
          node.callee.object.object.name === 'chrome' && !bindings.get(node.callee.object.object)) {
        const options = node.arguments[0];
        if (options?.type === 'ObjectExpression') {
          callback = options.properties.find(property =>
            property.type === 'Property' && !property.computed && property.key?.name === 'func'
          )?.value;
          args = options.properties.find(property =>
            property.type === 'Property' && !property.computed && property.key?.name === 'args'
          )?.value?.elements;
        }
      }
      if (!['FunctionExpression', 'ArrowFunctionExpression'].includes(callback?.type) ||
          !Array.isArray(args)) return;
      // extensionWorker.evaluate is a test-harness wrapper. Its inline callback
      // receives one structured argument; retain finite primitive destructured
      // fields, then inspect nested executeScript calls in that callback body.
      if (method === 'evaluate' && node.callee.object?.name === 'extensionWorker') {
        const wrapperConstants = new Map(constants);
        const supplied = args[0];
        const suppliedValue = staticValue(supplied, constants, 0, bindings);
        const firstParam = callback.params?.[0];
        if (firstParam?.type === 'ObjectPattern' && supplied?.type === 'ObjectExpression') {
          for (const property of firstParam.properties || []) {
            if (property.type !== 'Property' || property.computed || property.key?.type !== 'Identifier' ||
                property.value?.type !== 'Identifier') continue;
            // A direct property literal is authoritative only when the
            // supplied object has no spread and exactly one matching data
            // property. Duplicate keys use last-write-wins semantics; spreads
            // may overwrite an earlier literal from an opaque object.
            const hasSpread = supplied.properties.some(item => item.type === 'SpreadElement');
            const matchingProperties = supplied.properties.filter(item =>
              item.type === 'Property' && item.kind === 'init' && !item.computed &&
              !item.method && item.key?.name === property.key.name);
            const suppliedProperty = !hasSpread && matchingProperties.length === 1
              ? matchingProperties[0] : null;
            const value = suppliedProperty && (
              staticValue(suppliedProperty.value, constants, 0, bindings) ??
              (suppliedProperty.value.type === 'Identifier'
                ? loopValuesByFile.get(file)?.get(bindings.get(suppliedProperty.value))
                : undefined));
            const key = bindings.get(property.value);
            const finitePrimitive = item => ['string', 'number', 'boolean'].includes(typeof item);
            if (key && (finitePrimitive(value) || (Array.isArray(value) && value.length && value.every(finitePrimitive)))) {
              wrapperConstants.set(key, Array.isArray(value) ? value : [value]);
            }
          }
        } else if (firstParam?.type === 'Identifier' && suppliedValue !== undefined) {
          const key = bindings.get(firstParam);
          if (key) wrapperConstants.set(key, suppliedValue);
        }
        visit(callback.body, nested => {
          if (nested.type !== 'CallExpression' || nested.callee?.type !== 'MemberExpression' ||
              nested.callee.computed || nested.callee.property?.name !== 'executeScript' ||
              nested.callee.object?.type !== 'MemberExpression' ||
              nested.callee.object.property?.name !== 'scripting' ||
              nested.callee.object.object?.type !== 'Identifier' ||
              nested.callee.object.object.name !== 'chrome' || bindings.get(nested.callee.object.object)) return;
          const options = nested.arguments[0];
          if (options?.type !== 'ObjectExpression') return;
          const func = options.properties.find(item => item.type === 'Property' && !item.computed && item.key?.name === 'func')?.value;
          const argArray = options.properties.find(item => item.type === 'Property' && !item.computed && item.key?.name === 'args')?.value;
          if (!['FunctionExpression', 'ArrowFunctionExpression'].includes(func?.type) || argArray?.type !== 'ArrayExpression') return;
          wrappedExecuteScriptCalls.add(nested);
          const values = argArray.elements.map(argument => staticValue(argument, wrapperConstants, 0, bindings));
          const nestedObservations = callsByFunction.get(func) || [];
          nestedObservations.push(values);
          callsByFunction.set(func, nestedObservations);
        });
        // Follow one uniquely called local helper from the evaluate callback.
        // This is deliberately limited to primitive parameters used only as
        // direct executeScript args; object aliases, helper escapes, multiple
        // callsites, and mutations stay opaque.
        const helperCallCounts = new Map(), helperCallCountsByName = new Map();
        visit(ast, candidate => {
          if (candidate.type !== 'CallExpression' || candidate.callee?.type !== 'Identifier') return;
          const key = bindings.get(candidate.callee);
          if (key) helperCallCounts.set(key, (helperCallCounts.get(key) || 0) + 1);
          const name = candidate.callee.name;
          helperCallCountsByName.set(name, (helperCallCountsByName.get(name) || 0) + 1);
        });
        visit(callback.body, helperCall => {
          if (helperCall.type !== 'CallExpression' || helperCall.callee?.type !== 'Identifier') return;
          const helperKey = bindings.get(helperCall.callee);
          const helperName = helperCall.callee.name;
          // eslint-scope normally gives declaration and call identifiers the
          // same key. Retain a name-based fallback only when the name has one
          // callsite and exactly one matching local declaration; this handles
          // scope-manager gaps without widening to shadowed or overloaded names.
          if (helperCallCountsByName.get(helperName) !== 1 &&
              (!helperKey || helperCallCounts.get(helperKey) !== 1)) return;
          let helperDefinition = null;
          let matchingDefinitions = 0;
          visit(ast, candidate => {
            if (candidate.type !== 'FunctionDeclaration' || !candidate.id ||
                candidate.id.name !== helperName) return;
            const candidateKey = bindings.get(candidate.id);
            if (helperKey && candidateKey && candidateKey !== helperKey) return;
            matchingDefinitions++;
            helperDefinition = candidate;
          });
          if (matchingDefinitions !== 1 || !helperDefinition ||
              helperDefinition.params.some(param => param.type !== 'Identifier')) return;
          const helperConstants = new Map(wrapperConstants);
          const helperParameterKeys = new Set();
          for (let index = 0; index < helperDefinition.params.length; index++) {
            const parameter = helperDefinition.params[index];
            const key = bindings.get(parameter);
            const value = staticValue(helperCall.arguments[index], wrapperConstants, 0, bindings);
            if (!key || !(['string', 'number', 'boolean'].includes(typeof value) ||
                (Array.isArray(value) && value.length && value.every(item =>
                  ['string', 'number', 'boolean'].includes(typeof item))))) return;
            helperConstants.set(key, value);
            helperParameterKeys.add(key);
          }
          const helperParents = new WeakMap();
          visit(helperDefinition.body, (child, parent) => { if (parent) helperParents.set(child, parent); });
          let unsafeParameterUse = false;
          visit(helperDefinition.body, (child, parent) => {
            if (child.type !== 'Identifier' || !helperParameterKeys.has(bindings.get(child))) return;
            const argsArray = parent;
            const argsProperty = helperParents.get(argsArray);
            const options = helperParents.get(argsProperty);
            const executeCall = helperParents.get(options);
            const directExecuteArgs = argsArray?.type === 'ArrayExpression' &&
              argsProperty?.type === 'Property' && !argsProperty.computed &&
              argsProperty.key?.name === 'args' && argsProperty.value === argsArray &&
              options?.type === 'ObjectExpression' && executeCall?.type === 'CallExpression' &&
              executeCall.callee?.type === 'MemberExpression' &&
              executeCall.callee.property?.name === 'executeScript' &&
              executeCall.callee.object?.type === 'MemberExpression' &&
              executeCall.callee.object.property?.name === 'scripting' &&
              executeCall.callee.object.object?.type === 'Identifier' &&
              executeCall.callee.object.object.name === 'chrome' &&
              !bindings.get(executeCall.callee.object.object);
            if (!directExecuteArgs) unsafeParameterUse = true;
          });
          if (unsafeParameterUse) return;
          visit(helperDefinition.body, nested => {
            if (nested.type !== 'CallExpression' || nested.callee?.type !== 'MemberExpression' ||
                nested.callee.computed || nested.callee.property?.name !== 'executeScript' ||
                nested.callee.object?.type !== 'MemberExpression' ||
                nested.callee.object.property?.name !== 'scripting' ||
                nested.callee.object.object?.type !== 'Identifier' ||
                nested.callee.object.object.name !== 'chrome' || bindings.get(nested.callee.object.object)) return;
            const options = nested.arguments[0];
            if (options?.type !== 'ObjectExpression') return;
            const func = options.properties.find(item => item.type === 'Property' && !item.computed && item.key?.name === 'func')?.value;
            const argArray = options.properties.find(item => item.type === 'Property' && !item.computed && item.key?.name === 'args')?.value;
            if (!['FunctionExpression', 'ArrowFunctionExpression'].includes(func?.type) || argArray?.type !== 'ArrayExpression') return;
            const values = argArray.elements.flatMap(argument => {
              const value = staticValue(argument, helperConstants, 0, bindings);
              // A helper parameter's array here is the bounded set of values
              // proven at its unique callsite, not an array payload being
              // forwarded to executeScript. Keep literal/other array payloads
              // intact; unwrap only the helper parameter's finite value set.
              return argument.type === 'Identifier' &&
                helperParameterKeys.has(bindings.get(argument)) && Array.isArray(value)
                ? value : [value];
            });
            const finitePrimitive = value => ['string', 'number', 'boolean'].includes(typeof value);
            if (values.some(value => !(
              finitePrimitive(value) ||
              (Array.isArray(value) && value.length > 0 && value.every(finitePrimitive))
            ))) return;
            wrappedExecuteScriptCalls.add(nested);
            // The generic executeScript scan may already have recorded this
            // inline callback with unresolved helper parameters. The unique
            // helper transfer is the stronger, bounded callsite evidence, so
            // replace that provisional observation rather than combining it
            // with a false unresolved duplicate.
            callsByFunction.set(func, [values]);
          });
        });
      } else {
        const observations = callsByFunction.get(callback) || [];
        observations.push(args.map(argument => staticValue(argument, constants, 0, bindings)));
        callsByFunction.set(callback, observations);
      }
    });
    const argumentValues = new Map();
    for (const [callback, observations] of callsByFunction) {
      if (!observations.length) continue;
      for (let index = 0; index < (callback.params || []).length; index++) {
        const parameter = callback.params[index];
        if (parameter.type !== 'Identifier') continue;
        const key = bindings.get(parameter);
        if (!key) continue;
        const values = observations.flatMap(args =>
          Array.isArray(args[index]) ? args[index] : [args[index]]);
        if (values.some(value => value === undefined ||
            !['string', 'number', 'boolean'].includes(typeof value))) continue;
        argumentValues.set(key, [...new Set(values)]);
      }
    }
    computedCallbackArgumentValuesByFile.set(file, argumentValues);
  }

  const exportsByFile = new Map();
  const commonJsExportsByFile = new Map();
  const reExportsByFile = new Map();
  const exportStarsByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file), exported = new Map(), commonJsExported = new Map(), reExports = new Map(), exportStars = [];
    const directCommonJsExportAssignments = ast.body.filter(statement =>
      statement.type === 'ExpressionStatement' &&
      statement.expression.type === 'AssignmentExpression' &&
      statement.expression.operator === '=' &&
      statement.expression.left.type === 'MemberExpression' &&
      !statement.expression.left.computed &&
      statement.expression.left.object.type === 'Identifier' &&
      statement.expression.left.object.name === 'module' &&
      statement.expression.left.property.name === 'exports');
    for (const statement of ast.body) {
      // Accept only one direct top-level module.exports object literal. Multiple
      // assignments can replace an earlier export object and invalidate stale
      // property ownership; later resolution still requires a known function.
      if (directCommonJsExportAssignments.length === 1 &&
          statement.type === 'ExpressionStatement' &&
          statement.expression.type === 'AssignmentExpression' &&
          statement.expression.operator === '=' &&
          statement.expression.left.type === 'MemberExpression' &&
          !statement.expression.left.computed &&
          statement.expression.left.object.type === 'Identifier' &&
          statement.expression.left.object.name === 'module' &&
          !bindings.get(statement.expression.left.object) &&
          statement.expression.left.property.name === 'exports' &&
          statement.expression.right.type === 'ObjectExpression') {
        // A spread can replace an earlier property (or be replaced by a later
        // spread); without evaluating the spread source the export owner is
        // ambiguous, so reject the entire object rather than skipping it.
        if ((statement.expression.right.properties || []).some(property => property.type === 'SpreadElement')) continue;
        for (const property of statement.expression.right.properties || []) {
          if (property.type !== 'Property' || property.kind !== 'init' || property.computed ||
              property.method || property.value.type !== 'Identifier') continue;
          const name = property.key.name ?? property.key.value;
          let key = bindings.get(property.value);
          if (!key && typeof name === 'string' && property.value.name === name) {
            // In classic CommonJS script scope eslint-scope can leave the
            // shorthand export reference unresolved even though its unique
            // top-level function declaration has a stable binding. Recover
            // only that exact Program-level declaration; reject competing
            // function or variable declarations rather than using a name-only
            // owner fallback.
            const candidates = ast.body.filter(item =>
              item.type === 'FunctionDeclaration' && item.id?.name === name);
            const competingVariables = ast.body.some(item =>
              item.type === 'VariableDeclaration' && (item.declarations || []).some(declaration => {
                const patternNames = pattern => {
                  if (!pattern) return [];
                  if (pattern.type === 'Identifier') return [pattern.name];
                  if (pattern.type === 'RestElement') return patternNames(pattern.argument);
                  if (pattern.type === 'AssignmentPattern') return patternNames(pattern.left);
                  if (pattern.type === 'ArrayPattern') return pattern.elements.flatMap(patternNames);
                  if (pattern.type === 'ObjectPattern') return pattern.properties.flatMap(property =>
                    property.type === 'RestElement' ? patternNames(property.argument) :
                      patternNames(property.value));
                  return [];
                };
                return patternNames(declaration.id).includes(name);
              }));
            if (candidates.length === 1 && !competingVariables) {
              key = bindings.get(candidates[0].id);
            }
          }
          if (typeof name === 'string' && key) commonJsExported.set(name, key);
        }
      }
      const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : null;
      if (declaration && declaration.type === 'FunctionDeclaration' && declaration.id) {
        const key = bindings.get(declaration.id); if (key) exported.set(declaration.id.name, key);
      }
      if (declaration && declaration.type === 'VariableDeclaration') {
        for (const item of declaration.declarations || []) if (item.id.type === 'Identifier') {
          const key = bindings.get(item.id); if (key) exported.set(item.id.name, key);
        }
      }
      if (statement.type === 'ExportDefaultDeclaration' && statement.declaration?.type === 'FunctionDeclaration' &&
          statement.declaration.id) {
        const key = bindings.get(statement.declaration.id);
        if (key) exported.set('default', key);
      }
      if (statement.type === 'ExportNamedDeclaration') {
        for (const spec of statement.specifiers || []) {
          const name = spec.exported.name || spec.exported.value;
          if (statement.source) {
            const importedName = spec.local.name || spec.local.value;
            if (!reExports.has(name)) reExports.set(name, []);
            reExports.get(name).push({ source: statement.source.value, importedName });
            continue;
          }
          const local = spec.local.name || spec.local.value;
          const key = [...bindings.entries()].find(([identifier]) => identifier.name === local)?.[1];
          if (key) exported.set(name, key);
        }
      }
      if (statement.type === 'ExportAllDeclaration' && statement.source?.value) {
        exportStars.push(statement.source.value);
      }
    }
    exportsByFile.set(file, exported);
    commonJsExportsByFile.set(file, commonJsExported);
    reExportsByFile.set(file, reExports);
    exportStarsByFile.set(file, exportStars);
  }

  const externalCallbackParameterBindings = new Set();
  const functionDefs = new Map();
  // Keep the unresolved-script-global fallback indexed by file and declared
  // name. Scanning every function definition for every callback/callsite made
  // large repository passes quadratic in the number of functions.
  const functionDefsByFileAndName = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file);
    visit(ast, (node, parent) => {
      if (node.type === 'FunctionDeclaration' && node.id) {
        const key = bindings.get(node.id);
        if (key) {
          const definition = { file, node };
          functionDefs.set(file + '::' + key, definition);
          if (!functionDefsByFileAndName.has(file)) functionDefsByFileAndName.set(file, new Map());
          const byName = functionDefsByFileAndName.get(file);
          if (!byName.has(node.id.name)) byName.set(node.id.name, []);
          byName.get(node.id.name).push(definition);
        }
      } else if ((node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') &&
          parent && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') {
        const key = bindings.get(parent.id); if (key) functionDefs.set(file + '::' + key, { file, node });
      }
    });
  }

  // Resolve a callback stored by one direct assignment to a local binding.
  // Only a single syntactic write is accepted; multiple writes, alias writes,
  // and ambiguous reassignment remain unresolved rather than reusing stale
  // function values. This covers startup listeners initialized after a
  // nullable declaration without treating mutable callback slots as stable.
  const assignedFunctionWrites = new Map();
  const assignedFunctionWriteNames = new Set();
  const parentByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file);
    const parents = new WeakMap();
    visit(ast, (node, parent) => { if (parent) parents.set(node, parent); });
    parentByFile.set(file, parents);
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' && node.left.type === 'Identifier'
        ? node.left
        : node.type === 'UpdateExpression' && node.argument.type === 'Identifier'
          ? node.argument
          : (node.type === 'ForInStatement' || node.type === 'ForOfStatement') &&
            node.left.type === 'Identifier' ? node.left : null;
      if (!target) return;
      const key = bindings?.get(target);
      assignedFunctionWriteNames.add(file + '::' + target.name);
      if (!key) return;
      if (!assignedFunctionWrites.has(file + '::' + key)) assignedFunctionWrites.set(file + '::' + key, []);
      const value = node.type === 'AssignmentExpression' && node.operator === '=' ? node.right : null;
      assignedFunctionWrites.get(file + '::' + key).push({
        node,
        value,
        isNullClear: value?.type === 'Literal' && value.value === null
      });
    });
  }
  for (const [identity, writes] of assignedFunctionWrites) {
    const functionWrites = writes.filter(write =>
      ['FunctionExpression', 'ArrowFunctionExpression'].includes(write.value?.type));
    if (functionWrites.length !== 1 ||
        writes.some(write => write !== functionWrites[0] && !write.isNullClear)) continue;
    const write = functionWrites[0];
    if (functionDefs.has(identity)) continue;
    const separator = identity.indexOf('::');
    const file = identity.slice(0, separator);
    functionDefs.set(identity, {
      file,
      node: write.value,
      assignmentNode: write.node,
      nullClearNodes: writes.filter(candidate => candidate.isNullClear).map(candidate => candidate.node)
    });
  }

  // Precompute callback parameters supplied by the exact Chrome runtime
  // message-listener contract before per-file site analysis. This makes the
  // result independent of source-file discovery order.
  const staticApiPath = node => {
    if (!node) return '';
    if (node.type === 'Identifier') return node.name;
    if (node.type !== 'MemberExpression') return '';
    const property = node.computed
      ? (node.property.type === 'Literal' ? String(node.property.value) : '')
      : node.property.name;
    return property ? [staticApiPath(node.object), property].filter(Boolean).join('.') : '';
  };
  for (const [registeredFile, registeredAst] of asts) {
    const registeredBindings = bindingByFile.get(registeredFile);
    const reassignedBindings = new Set();
    visit(registeredAst, node => {
      const target = node.type === 'AssignmentExpression' && node.left.type === 'Identifier'
        ? node.left
        : node.type === 'UpdateExpression' && node.argument.type === 'Identifier'
          ? node.argument
          : (node.type === 'ForInStatement' || node.type === 'ForOfStatement') &&
            node.left.type === 'Identifier' ? node.left : null;
      const key = target && registeredBindings?.get(target);
      if (key) reassignedBindings.add(key);
    });
    visit(registeredAst, node => {
      if (node.type !== 'CallExpression' ||
          !['chrome.runtime.onMessage.addListener', 'browser.runtime.onMessage.addListener']
            .includes(staticApiPath(node.callee))) return;
      let apiRoot = node.callee;
      while (apiRoot?.type === 'MemberExpression') apiRoot = apiRoot.object;
      if (apiRoot?.type !== 'Identifier' || registeredBindings?.get(apiRoot)) return;
      const callback = node.arguments[0];
      const definition = callback?.type === 'Identifier'
        ? functionDefs.get(registeredFile + '::' + registeredBindings?.get(callback)) : null;
      const registeredFunction = definition?.node || callback;
      const parameter = registeredFunction?.params?.[2];
      const key = parameter?.type === 'Identifier' ? registeredBindings?.get(parameter) : null;
      if (key && !reassignedBindings.has(key)) {
        externalCallbackParameterBindings.add(registeredFile + '::' + key);
      }
    });
  }

  // Resolve callback parameters through direct callsites. A wrapper such as
  // register(handler) { api.addListener(handler); } owns no local function
  // declaration for handler; its callers provide the actual callback.
  // Resolve only when all observed callsites agree on one owner.
  const importedFunctionsByFile = new Map();
  const functionAliasesByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file);
    const imported = new Map();
    const aliases = new Map();
    visit(ast, node => {
      if (node.type === 'ImportDeclaration' && node.source.value) {
        const target = resolveModuleFile(file, node.source.value, fileSet, root, 'import');
        if (!target) return;
        for (const spec of node.specifiers || []) {
          const importedName = spec.imported ? (spec.imported.name || spec.imported.value) : 'default';
          const localKey = bindings.get(spec.local);
          if (localKey) imported.set(localKey, { file: target, importedName });
        }
      }
      // CommonJS named imports are accepted only from an immutable object
      // destructuring declaration whose source is a literal relative require.
      if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' &&
          node.init?.type === 'CallExpression' && node.init.callee.type === 'Identifier' &&
          node.init.callee.name === 'require' && !bindings.get(node.init.callee) &&
          !ast.body.some(statement => statement.type === 'FunctionDeclaration' && statement.id?.name === 'require') &&
          node.init.arguments[0]?.type === 'Literal' &&
          typeof node.init.arguments[0].value === 'string' &&
          parentByFile.get(file)?.get(node)?.kind === 'const') {
        const target = resolveModuleFile(file, node.init.arguments[0].value, fileSet, root, 'require');
        if (target) for (const property of node.id.properties || []) {
          if (property.type !== 'Property' || property.kind !== 'init' || property.computed ||
              property.value.type !== 'Identifier' || property.value.type === 'AssignmentPattern') continue;
          const importedName = property.key.name ?? property.key.value;
          const localKey = bindings.get(property.value);
          if (typeof importedName === 'string' && localKey) imported.set(localKey, { file: target, importedName });
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
        const target = bindings.get(node.id);
        let source = node.init.type === 'Identifier' ? bindings.get(node.init) : null;
        if (!source && node.init.type === 'CallExpression' && node.init.callee.type === 'MemberExpression' &&
            node.init.callee.property.type === 'Identifier' && node.init.callee.property.name === 'bind' &&
            node.init.callee.object.type === 'Identifier') {
          source = bindings.get(node.init.callee.object);
        }
        if (target && source) aliases.set(target, source);
      }
    });
    importedFunctionsByFile.set(file, imported);
    functionAliasesByFile.set(file, aliases);
  }
  const resolveExportedFunction = (file, name, seen = new Set()) => {
    const identity = file + '::' + name;
    if (seen.has(identity)) return null;
    seen.add(identity);
    const localKey = exportsByFile.get(file)?.get(name) || commonJsExportsByFile.get(file)?.get(name);
    const localDefinition = localKey && functionDefs.get(file + '::' + localKey);
    if (localDefinition) return { file, key: localKey, node: localDefinition.node };
    const candidates = [];
    for (const item of reExportsByFile.get(file)?.get(name) || []) {
      const target = resolveModuleFile(file, item.source, fileSet, root, 'import');
      const resolved = target && resolveExportedFunction(target, item.importedName, new Set(seen));
      if (resolved) candidates.push(resolved);
    }
    // ECMAScript export-star never forwards a module's default export.
    if (name !== 'default') for (const source of exportStarsByFile.get(file) || []) {
      const target = resolveModuleFile(file, source, fileSet, root, 'import');
      const resolved = target && resolveExportedFunction(target, name, new Set(seen));
      if (resolved) candidates.push(resolved);
    }
    const unique = new Map(candidates.map(item => [item.file + '::' + item.key, item]));
    return unique.size === 1 ? [...unique.values()][0] : null;
  };
  const objectMethodDefsByFile = new Map();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file), methods = new Map();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
          node.init?.type !== 'ObjectExpression') return;
      const objectKey = bindings.get(node.id);
      if (!objectKey) return;
      for (const property of node.init.properties || []) {
        if (property.type !== 'Property' || !['FunctionExpression', 'ArrowFunctionExpression'].includes(property.value?.type)) continue;
        const name = property.computed
          ? (property.key.type === 'Literal' ? String(property.key.value) : null)
          : (property.key.name || String(property.key.value));
        if (name !== null) methods.set(objectKey + '::' + name, {
          file, key: objectKey + '.' + name + '@' + property.loc.start.line, node: property.value
        });
      }
    });
    objectMethodDefsByFile.set(file, methods);
  }
  const nearestStaticBlock = (file, node) => {
    const parents = parentByFile.get(file);
    let current = node;
    while (current) {
      if (current.type === 'BlockStatement' || current.type === 'Program') return current;
      current = parents?.get(current);
    }
    return null;
  };
  const resolveFunctionOwner = (file, identifier) => {
    const bindings = bindingByFile.get(file);
    let key = bindings && bindings.get(identifier);
    const aliases = functionAliasesByFile.get(file);
    const seen = new Set();
    while (key && aliases && aliases.has(key) && !seen.has(key)) { seen.add(key); key = aliases.get(key); }
    let definition = key && functionDefs.get(file + '::' + key);
    if (definition?.assignmentNode) {
      const useBlock = nearestStaticBlock(file, identifier);
      const invalidatedBeforeUse = (definition.nullClearNodes || []).some(clearNode =>
        nearestStaticBlock(file, clearNode) === useBlock &&
        clearNode.start > definition.assignmentNode.start && clearNode.start < identifier.start);
      if (definition.assignmentNode.start >= identifier.start ||
          nearestStaticBlock(file, definition.assignmentNode) !== useBlock ||
          invalidatedBeforeUse) definition = null;
    }
    if (definition) return { file: definition.file, key, node: definition.node };
    // Script/global scopes can leave same-file function references unresolved.
    // Use an exact local function name only when it has one definition.
    const localMatches = functionDefsByFileAndName.get(file)?.get(identifier.name) || [];
    if (localMatches.length === 1) {
      const candidate = localMatches[0];
      const candidateKey = bindingByFile.get(file)?.get(candidate.node.id);
      return { file: candidate.file, key: candidateKey, node: candidate.node };
    }
    const imported = key && importedFunctionsByFile.get(file).get(key);
    if (imported) return resolveExportedFunction(imported.file, imported.importedName);
    return null;
  };
  const resolveCallableOwner = (file, callee) => {
    if (callee.type === 'Identifier') return resolveFunctionOwner(file, callee);
    if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier') return null;
    const property = callee.computed
      ? (callee.property.type === 'Literal' ? String(callee.property.value) : null)
      : callee.property.name;
    if (property === null) return null;
    let objectKey = bindingByFile.get(file)?.get(callee.object);
    const aliases = functionAliasesByFile.get(file), seen = new Set();
    while (objectKey && aliases?.has(objectKey) && !seen.has(objectKey)) {
      seen.add(objectKey);
      objectKey = aliases.get(objectKey);
    }
    return objectKey && objectMethodDefsByFile.get(file)?.get(objectKey + '::' + property) || null;
  };
  // Propagate statically known string arguments through local and imported
  // function wrappers until the call graph reaches a fixed point. Any unknown
  // or disagreeing callsite keeps the target parameter unresolved.
  const parameterReassignmentCache = new Map();
  const parameterIsReassigned = (file, functionNode, parameterKey) => {
    const identity = file + '::' + parameterKey;
    if (parameterReassignmentCache.has(identity)) return parameterReassignmentCache.get(identity);
    const bindings = bindingByFile.get(file);
    const writesBinding = pattern => {
      if (!pattern) return false;
      if (pattern.type === 'Identifier') return bindings?.get(pattern) === parameterKey;
      if (pattern.type === 'RestElement') return writesBinding(pattern.argument);
      if (pattern.type === 'AssignmentPattern') return writesBinding(pattern.left);
      if (pattern.type === 'ArrayPattern') return pattern.elements.some(writesBinding);
      if (pattern.type === 'ObjectPattern') return pattern.properties.some(property =>
        property.type === 'RestElement'
          ? writesBinding(property.argument)
          : writesBinding(property.value)
      );
      return false;
    };
    let reassigned = false;
    const inspect = node => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string' || reassigned) return;
      if ((node.type === 'AssignmentExpression' && writesBinding(node.left)) ||
          (node.type === 'UpdateExpression' && writesBinding(node.argument)) ||
          ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && writesBinding(node.left))) {
        reassigned = true;
        return;
      }
      // Direct eval can mutate a function parameter in non-module script
      // scopes. A shadowed eval binding is not treated as the global API.
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' &&
          node.callee.name === 'eval' && !bindings?.get(node.callee)) {
        reassigned = true;
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'start', 'end', 'range'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(inspect);
        else if (value && typeof value.type === 'string') inspect(value);
      }
    };
    inspect(functionNode.body);
    parameterReassignmentCache.set(identity, reassigned);
    return reassigned;
  };
  const parameterMutationCache = new Map();
  const parameterIsMutated = (file, functionNode, parameterKey) => {
    const identity = file + '::' + parameterKey;
    if (parameterMutationCache.has(identity)) return parameterMutationCache.get(identity);
    const bindings = bindingByFile.get(file);
    const aliases = new Set([parameterKey]);
    let aliasesChanged = true;
    while (aliasesChanged) {
      aliasesChanged = false;
      visit(functionNode.body, node => {
        if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
            node.init?.type !== 'Identifier' || !aliases.has(bindings?.get(node.init))) return;
        const aliasKey = bindings?.get(node.id);
        if (aliasKey && !aliases.has(aliasKey)) {
          aliases.add(aliasKey);
          aliasesChanged = true;
        }
      });
    }
    const isParameterReference = node => node?.type === 'Identifier' &&
      aliases.has(bindings?.get(node));
    const mutatingArrayMethods = new Set([
      'copyWithin', 'fill', 'pop', 'push', 'reverse', 'shift', 'sort', 'splice', 'unshift'
    ]);
    let mutated = false;
    const inspect = node => {
      if (!node || typeof node !== 'object' || typeof node.type !== 'string' || mutated) return;
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
          isParameterReference(node.left.object)) {
        mutated = true;
        return;
      }
      if (node.type === 'UpdateExpression' && node.argument.type === 'MemberExpression' &&
          isParameterReference(node.argument.object)) {
        mutated = true;
        return;
      }
      if (node.type === 'UnaryExpression' && node.operator === 'delete' &&
          node.argument.type === 'MemberExpression' && isParameterReference(node.argument.object)) {
        mutated = true;
        return;
      }
      if (node.type === 'CallExpression') {
        const callee = node.callee;
        if (callee.type === 'MemberExpression' && isParameterReference(callee.object)) {
          const method = callee.computed
            ? (callee.property.type === 'Literal' ? String(callee.property.value) : null)
            : callee.property.name;
          if (mutatingArrayMethods.has(method)) {
            mutated = true;
            return;
          }
        }
        // A value passed to an unknown function may be mutated. Known local
        // callees are analyzed through their own parameter bindings.
        const calleeObjectName = node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' && !bindings?.get(node.callee.object)
            ? node.callee.object.name : '';
        const calleePropertyName = node.callee.type === 'MemberExpression'
          ? (node.callee.computed
            ? (node.callee.property.type === 'Literal' ? String(node.callee.property.value) : null)
            : node.callee.property.name)
          : null;
        const isUnshadowedReadOnlyBuiltinCall =
          (calleeObjectName === 'JSON' && calleePropertyName === 'stringify') ||
          (calleeObjectName === 'Array' && calleePropertyName === 'isArray');
        if (node.arguments.some(isParameterReference) &&
            !resolveCallableOwner(file, node.callee) && !isUnshadowedReadOnlyBuiltinCall) {
          mutated = true;
          return;
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'start', 'end', 'range'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(inspect);
        else if (value && typeof value.type === 'string') inspect(value);
      }
    };
    inspect(functionNode.body);
    parameterMutationCache.set(identity, mutated);
    return mutated;
  };

  // Propagate statically known scalar strings and bounded string arrays through
  // local/imported wrappers. Array values are unioned across all known callers
  // because this pass models reachability targets, not execution order.
  const inferredStaticArguments = new Map();
  const maxStaticArgumentPasses = Math.max(
    1,
    functionDefs.size + [...objectMethodDefsByFile.values()].reduce((sum, methods) => sum + methods.size, 0) + 1
  );
  const isStaticStringArray = value => Array.isArray(value) &&
    value.every(item => typeof item === 'string' && item.length > 0);
  const sameStaticValue = (left, right) =>
    Array.isArray(left) && Array.isArray(right)
      ? JSON.stringify(left) === JSON.stringify(right)
      : Object.is(left, right);
  for (let pass = 0; pass < maxStaticArgumentPasses; pass++) {
    const effectiveConstantsByFile = new Map();
    for (const [file, constants] of constantsByFile) {
      const effective = new Map(constants);
      for (const [slot, value] of inferredStaticArguments) {
        const separator = slot.indexOf('::');
        if (slot.slice(0, separator) === file) effective.set(slot.slice(separator + 2), value);
      }
      effectiveConstantsByFile.set(file, effective);
    }

    const callsitesByParameter = new Map();
    for (const [callerFile, callerAst] of asts) {
      const callerBindings = bindingByFile.get(callerFile);
      const callerConstants = effectiveConstantsByFile.get(callerFile);
      visit(callerAst, node => {
        if (node.type !== 'CallExpression') return;
        const target = resolveCallableOwner(callerFile, node.callee);
        if (!target) return;
        const targetBindings = bindingByFile.get(target.file);
        const targetConstants = effectiveConstantsByFile.get(target.file);
        for (let index = 0; index < target.node.params.length; index++) {
          const parameterNode = target.node.params[index];
          const parameter = parameterNode.type === 'AssignmentPattern'
            ? parameterNode.left : parameterNode;
          if (parameter.type !== 'Identifier') continue;
          const parameterKey = targetBindings?.get(parameter);
          if (!parameterKey) continue;
          const slot = target.file + '::' + parameterKey;
          if (!callsitesByParameter.has(slot)) {
            callsitesByParameter.set(slot, {
              file: target.file,
              functionNode: target.node,
              parameterKey,
              values: [],
              callerParameterSlots: []
            });
          }
          let value;
          if (index < node.arguments.length) {
            value = staticValue(node.arguments[index], callerConstants, 0, callerBindings);
            const argument = node.arguments[index];
            const callerParameterKey = argument.type === 'Identifier'
              ? callerBindings?.get(argument) : null;
            if (callerParameterKey) {
              callsitesByParameter.get(slot).callerParameterSlots.push(
                callerFile + '::' + callerParameterKey
              );
            }
          } else if (parameterNode.type === 'AssignmentPattern') {
            value = staticValue(parameterNode.right, targetConstants, 0, targetBindings);
          }
          callsitesByParameter.get(slot).values.push(value);
        }
      });
    }

    // A wrapper parameter is also unsafe to infer when it is forwarded to a
    // known local callee whose corresponding parameter mutates the array.
    const mutatedParameterSlots = new Set();
    for (const [slot, callsites] of callsitesByParameter) {
      if (parameterIsMutated(callsites.file, callsites.functionNode, callsites.parameterKey)) {
        mutatedParameterSlots.add(slot);
      }
    }
    let mutationPropagationChanged = true;
    while (mutationPropagationChanged) {
      mutationPropagationChanged = false;
      for (const [targetSlot, callsites] of callsitesByParameter) {
        if (!mutatedParameterSlots.has(targetSlot)) continue;
        for (const callerSlot of callsites.callerParameterSlots) {
          if (!mutatedParameterSlots.has(callerSlot)) {
            mutatedParameterSlots.add(callerSlot);
            mutationPropagationChanged = true;
          }
        }
      }
    }

    const nextInferred = new Map();
    for (const [slot, callsites] of callsitesByParameter) {
      const values = callsites.values;
      if (!values.length || values.some(value => value === undefined)) continue;
      let inferred;
      if (values.every(value => typeof value === 'string' && value.length > 0)) {
        const unique = [...new Set(values)];
        if (unique.length !== 1) continue;
        inferred = unique[0];
      } else if (values.every(isStaticStringArray)) {
        if (mutatedParameterSlots.has(slot)) continue;
        inferred = [...new Set(values.flat())].sort();
      } else {
        continue;
      }
      if (parameterIsReassigned(callsites.file, callsites.functionNode, callsites.parameterKey)) continue;
      nextInferred.set(slot, inferred);
    }
    const changed = nextInferred.size !== inferredStaticArguments.size ||
      [...nextInferred].some(([slot, value]) =>
        !sameStaticValue(inferredStaticArguments.get(slot), value));
    inferredStaticArguments.clear();
    for (const [slot, value] of nextInferred) inferredStaticArguments.set(slot, value);
    if (!changed) break;
  }

  for (const [slot, value] of inferredStaticArguments) {
    const separator = slot.indexOf('::');
    const targetFile = slot.slice(0, separator);
    const parameterKey = slot.slice(separator + 2);
    constantsByFile.get(targetFile)?.set(parameterKey, value);
  }

  // Resolve callback factories whose direct return values are functions.
  // This covers factories imported from another module as well as local ones,
  // while refusing to guess when distinct return paths produce different owners.
  const resolveReturnedCallbackOwner = (file, expression, seen = new Set()) => {
    if (!expression) return null;
    if (expression.type === 'Identifier') return resolveFunctionOwner(file, expression);
    if (expression.type === 'ArrowFunctionExpression' || expression.type === 'FunctionExpression') {
      return { file, key: 'function@' + expression.loc.start.line, node: expression };
    }
    if (expression.type !== 'CallExpression') return null;
    if (expression.callee.type === 'MemberExpression' &&
        expression.callee.property.type === 'Identifier' && expression.callee.property.name === 'bind' &&
        expression.callee.object.type === 'Identifier') {
      return resolveFunctionOwner(file, expression.callee.object);
    }
    const target = resolveCallableOwner(file, expression.callee);
    if (!target) return null;
    const identity = target.file + '::' + target.key;
    if (seen.has(identity)) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(identity);
    const returned = [];
    const collectReturns = (node, root = false) => {
      if (!node || typeof node !== 'object') return;
      if (!root && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
      if (node.type === 'ReturnStatement' && node.argument) {
        const owner = resolveReturnedCallbackOwner(target.file, node.argument, nextSeen);
        if (owner) returned.push(owner);
        else returned.push({ unresolved: true });
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'start', 'end', 'range'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(child => collectReturns(child));
        else if (value && typeof value.type === 'string') collectReturns(value);
      }
    };
    if (target.node.body?.type === 'BlockStatement') collectReturns(target.node.body, true);
    else if (target.node.body) returned.push(resolveReturnedCallbackOwner(target.file, target.node.body, nextSeen) || { unresolved: true });
    if (!returned.length || returned.some(owner => owner.unresolved)) return null;
    const unique = new Map(returned.map(owner => [owner.file + '::' + owner.key, owner]));
    return unique.size === 1 ? [...unique.values()][0] : null;
  };

  const handleEventOwner = (file, expression) => {
    if (expression?.type !== 'ObjectExpression') return null;
    const handler = expression.properties.find(property => {
      const key = property.computed
        ? (property.key?.type === 'Literal' ? property.key.value : null)
        : property.key?.name || property.key?.value;
      return key === 'handleEvent' &&
        (property.type === 'ObjectMethod' ||
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(property.value?.type));
    });
    return handler ? { file, key: 'function@' + handler.loc.start.line, node: handler } : null;
  };
  // Resolve named listener objects before callback registration sites are
  // visited, so declaration order does not affect the result. Mutable bindings
  // are excluded rather than assuming their original object survives.
  // Cross-script initializer transfer is accepted only through one published
  // classic-script initializer, one later manifest-ordered callsite, exact
  // object-property mapping, and immutable caller provenance.
  const crossScriptInitializerPromiseParameters = new Map();
  const crossScriptInitializerFunctionOwners = new Map();
  const contentScriptOrder = new Map();
  const contentScriptFilesForMapIntrinsics = new Set();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
    const groups = manifest.content_scripts || [];
    for (const group of groups) {
      for (const script of group.js || []) {
        contentScriptFilesForMapIntrinsics.add(path.resolve(root, 'extension', script));
      }
    }
    // Cross-group execution ordering is not inferred. The classic-script
    // sequence is usable only when the manifest supplies one ordered group.
    if (groups.length === 1) {
      for (let index = 0; index < (groups[0].js || []).length; index++) {
        const script = path.resolve(root, 'extension', groups[0].js[index]);
        if (!contentScriptOrder.has(script)) contentScriptOrder.set(script, index);
      }
    }
  } catch {}
  const nativeMapConstructorAliasesByFile = new Map();
  const hasMutatedNativeMapIntrinsics = (file, ast) => {
    const bindings = bindingByFile.get(file), constants = constantsByFile.get(file);
    const parents = parentByFile.get(file);
    // Resolve immutable local aliases of the intrinsic Map constructor. The
    // alias is usable for `new Alias()` only while it remains local; passing it
    // elsewhere or reaching a mutating prototype method invalidates inference.
    const mapConstructorAliases = new Set();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'Identifier') return;
      const declaration = parents?.get(node);
      if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
      const targetKey = bindings.get(node.id);
      if (targetKey && node.init.name === 'Map' && !bindings.get(node.init)) {
        mapConstructorAliases.add(targetKey);
      }
    });
    let mapAliasesChanged = true;
    while (mapAliasesChanged) {
      mapAliasesChanged = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
            node.init?.type !== 'Identifier') return;
        const declaration = parents?.get(node);
        if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
        const targetKey = bindings.get(node.id), sourceKey = bindings.get(node.init);
        if (targetKey && mapConstructorAliases.has(sourceKey) && !mapConstructorAliases.has(targetKey)) {
          mapConstructorAliases.add(targetKey);
          mapAliasesChanged = true;
        }
      });
    }
    const mapConstructorPrototypeAliases = new Set();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'MemberExpression' || node.init.object?.type !== 'Identifier') return;
      const declaration = parents?.get(node);
      if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const' ||
          !mapConstructorAliases.has(bindings.get(node.init.object))) return;
      const property = node.init.computed
        ? staticValue(node.init.property, constants, 0, bindings) : node.init.property?.name;
      const targetKey = bindings.get(node.id);
      if (property === 'prototype' && targetKey) mapConstructorPrototypeAliases.add(targetKey);
    });
    let prototypeAliasesChanged = true;
    while (prototypeAliasesChanged) {
      prototypeAliasesChanged = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
            node.init?.type !== 'Identifier') return;
        const declaration = parents?.get(node);
        if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
        const targetKey = bindings.get(node.id), sourceKey = bindings.get(node.init);
        if (targetKey && mapConstructorPrototypeAliases.has(sourceKey) &&
            !mapConstructorPrototypeAliases.has(targetKey)) {
          mapConstructorPrototypeAliases.add(targetKey);
          prototypeAliasesChanged = true;
        }
      });
    }
    nativeMapConstructorAliasesByFile.set(file, mapConstructorAliases);
    const globalRoots = new Set(['globalThis', 'window', 'self']);
    const reflectiveWriters = new Set([
      'Object.defineProperty', 'Object.defineProperties', 'Object.assign',
      'Object.setPrototypeOf', 'Reflect.set', 'Reflect.defineProperty'
    ]);
    const isGlobalRoot = expression => expression?.type === 'Identifier' &&
      globalRoots.has(expression.name) && !bindings.get(expression);
    const isMapPrototypePath = value => value === 'Map.prototype' ||
      value?.startsWith('Map.prototype.') ||
      ['globalThis', 'window', 'self'].some(root =>
        value === root + '.Map.prototype' || value?.startsWith(root + '.Map.prototype.'));
    // Immutable aliases of Map.prototype still expose mutating native
    // methods. Resolve only const identifier aliases within this file; if a
    // prototype or one of its methods escapes through such an alias, disable
    // Promise-Map inference for this file rather than guessing at callsites.
    const mapPrototypeAliases = new Set();
    const mapPrototypeMethodAliases = new Set();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier') return;
      const declaration = parents?.get(node);
      if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
      const targetKey = bindings.get(node.id);
      if (!targetKey) return;
      const initPath = staticMemberPath(node.init, constants, bindings);
      if (initPath === 'Map.prototype') mapPrototypeAliases.add(targetKey);
      if (/^Map\\.prototype\\.(?:set|delete|clear)$/.test(initPath || '')) mapPrototypeMethodAliases.add(targetKey);
    });
    let aliasesChanged = true;
    while (aliasesChanged) {
      aliasesChanged = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier') return;
        const declaration = parents?.get(node);
        if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
        const targetKey = bindings.get(node.id);
        if (!targetKey) return;
        if (node.init?.type === 'Identifier') {
          const sourceKey = bindings.get(node.init);
          if (mapPrototypeAliases.has(sourceKey) && !mapPrototypeAliases.has(targetKey)) {
            mapPrototypeAliases.add(targetKey);
            aliasesChanged = true;
          }
          if (mapPrototypeMethodAliases.has(sourceKey) && !mapPrototypeMethodAliases.has(targetKey)) {
            mapPrototypeMethodAliases.add(targetKey);
            aliasesChanged = true;
          }
        }
        if (node.init?.type === 'MemberExpression' && node.init.object?.type === 'Identifier' &&
            (mapPrototypeAliases.has(bindings.get(node.init.object)) ||
              mapConstructorPrototypeAliases.has(bindings.get(node.init.object))) &&
            ['set', 'delete', 'clear'].includes(node.init.computed
              ? staticValue(node.init.property, constants, 0, bindings)
              : node.init.property?.name) && !mapPrototypeMethodAliases.has(targetKey)) {
          mapPrototypeMethodAliases.add(targetKey);
          aliasesChanged = true;
        }
      });
    }
    const reflectApplyAliases = new Set();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier') return;
      const declaration = parents?.get(node);
      if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
      if (staticMemberPath(node.init, constants, bindings) === 'Reflect.apply') {
        const key = bindings.get(node.id);
        if (key) reflectApplyAliases.add(key);
      }
    });
    let reflectAliasesChanged = true;
    while (reflectAliasesChanged) {
      reflectAliasesChanged = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
            node.init?.type !== 'Identifier') return;
        const declaration = parents?.get(node);
        if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
        const targetKey = bindings.get(node.id), sourceKey = bindings.get(node.init);
        if (targetKey && reflectApplyAliases.has(sourceKey) && !reflectApplyAliases.has(targetKey)) {
          reflectApplyAliases.add(targetKey);
          reflectAliasesChanged = true;
        }
      });
    }
    let mutated = mapPrototypeMethodAliases.size > 0;
    visit(ast, node => {
      if (node.type !== 'Identifier' || !mapConstructorAliases.has(bindings.get(node))) return;
      const parent = parents?.get(node);
      if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
      if (parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && mapConstructorAliases.has(bindings.get(parent.id)) &&
          parents?.get(parent)?.kind === 'const') return;
      if (parent?.type === 'NewExpression' && parent.callee === node) return;
      if (parent?.type === 'MemberExpression' && parent.object === node &&
          (parent.computed ? staticValue(parent.property, constants, 0, bindings) : parent.property?.name) === 'prototype') return;
      mutated = true;
    });
    visit(ast, node => {
      if (node.type !== 'MemberExpression' || node.object?.type !== 'Identifier' ||
          !mapConstructorAliases.has(bindings.get(node.object))) return;
      const property = node.computed
        ? staticValue(node.property, constants, 0, bindings) : node.property?.name;
      if (property !== 'prototype') return;
      const parent = parents?.get(node);
      if (parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && mapConstructorPrototypeAliases.has(bindings.get(parent.id)) &&
          parents?.get(parent)?.kind === 'const') return;
      if (parent?.type === 'MemberExpression' && parent.object === node) {
        const method = parent.computed
          ? staticValue(parent.property, constants, 0, bindings) : parent.property?.name;
        if (['get', 'has', 'entries', 'keys', 'values', 'forEach'].includes(method) &&
            !(parents?.get(parent)?.type === 'AssignmentExpression' && parents.get(parent).left === parent)) return;
      }
      mutated = true;
    });
    visit(ast, node => {
      if (node.type !== 'Identifier' || !mapConstructorPrototypeAliases.has(bindings.get(node))) return;
      const parent = parents?.get(node);
      if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
      if (parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && mapConstructorPrototypeAliases.has(bindings.get(parent.id)) &&
          parents?.get(parent)?.kind === 'const') return;
      if (parent?.type === 'MemberExpression' && parent.object === node) {
        const property = parent.computed
          ? staticValue(parent.property, constants, 0, bindings) : parent.property?.name;
        if (['get', 'has', 'entries', 'keys', 'values', 'forEach'].includes(property)) return;
      }
      mutated = true;
    });
    visit(ast, node => {
      if (node.type !== 'MemberExpression' || node.object?.type !== 'MemberExpression' ||
          node.object.object?.type !== 'Identifier' ||
          !mapConstructorAliases.has(bindings.get(node.object.object))) return;
      const prototype = node.object;
      const prototypeProperty = prototype.computed
        ? staticValue(prototype.property, constants, 0, bindings) : prototype.property?.name;
      if (prototypeProperty !== 'prototype') return;
      const method = node.computed
        ? staticValue(node.property, constants, 0, bindings) : node.property?.name;
      const parent = parents?.get(node);
      const safeRead = ['get', 'has', 'entries', 'keys', 'values', 'forEach'].includes(method);
      if (!safeRead || parent?.type === 'AssignmentExpression' && parent.left === node ||
          parent?.type === 'UpdateExpression' || parent?.type === 'UnaryExpression' && parent.operator === 'delete') mutated = true;
    });
    visit(ast, node => {
      if (node.type !== 'Identifier' || !mapPrototypeAliases.has(bindings.get(node))) return;
      const parent = parents?.get(node);
      if (parent?.type === 'VariableDeclarator' && parent.id === node &&
          parents?.get(parent)?.kind === 'const') return;
      if (parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && mapPrototypeAliases.has(bindings.get(parent.id)) &&
          parents?.get(parent)?.kind === 'const') return;
      if (parent?.type === 'MemberExpression' && parent.object === node) {
        const property = parent.computed
          ? staticValue(parent.property, constants, 0, bindings)
          : parent.property?.name;
        if (['set', 'delete', 'clear'].includes(property)) mutated = true;
        else if (['get', 'has', 'entries', 'keys', 'values', 'forEach'].includes(property)) return;
        else mutated = true;
        return;
      }
      mutated = true;
    });
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UpdateExpression' ? node.argument :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target) {
        if (target.type === 'Identifier' && target.name === 'Map' && !bindings.get(target)) mutated = true;
        const targetPath = staticMemberPath(target, constants, bindings);
        if (targetPath === 'Map.prototype' || targetPath?.startsWith('Map.prototype.') ||
            ['globalThis', 'window', 'self'].some(root =>
              targetPath === root + '.Map' || targetPath?.startsWith(root + '.Map.prototype'))) mutated = true;
      }
      if (node.type === 'CallExpression') {
        const calleePath = staticMemberPath(node.callee, constants, bindings);
        const first = node.arguments[0], firstPath = staticMemberPath(first, constants, bindings);
        const directNativeMapPrototype = first?.type === 'MemberExpression' &&
          !first.computed && first.object?.type === 'Identifier' &&
          first.object.name === 'Map' && !bindings.get(first.object) &&
          first.property?.name === 'prototype';
        const reflectiveMapMethodWrite = reflectiveWriters.has(calleePath) &&
          (isMapPrototypePath(firstPath) || directNativeMapPrototype) &&
          (calleePath === 'Object.defineProperty' || calleePath === 'Reflect.set'
            ? typeof node.arguments[1]?.value === 'string' &&
              ['set', 'get', 'has', 'delete', 'clear', 'entries', 'keys', 'values', 'forEach'].includes(node.arguments[1].value)
            : true);
        if (reflectiveMapMethodWrite) mutated = true;
        if (['Object.defineProperty', 'Object.defineProperties', 'Reflect.set', 'Reflect.defineProperty'].includes(calleePath) &&
            isGlobalRoot(first) && node.arguments[1]?.type === 'Literal' &&
            node.arguments[1].value === 'Map') mutated = true;
        if (calleePath === 'Object.assign' && isGlobalRoot(first) &&
            node.arguments[1]?.type === 'ObjectExpression' &&
            node.arguments[1].properties.some(property =>
              property.type === 'Property' && (property.key?.name ?? property.key?.value) === 'Map')) mutated = true;
      }
      if (node.type === 'Identifier' && node.name === 'Map' && !bindings.get(node)) {
        const parent = parents?.get(node);
        if ((parent?.type === 'CallExpression' && parent.arguments.includes(node)) ||
            (parent?.type === 'VariableDeclarator' && parent.init === node &&
              !(parent.id?.type === 'Identifier' && mapConstructorAliases.has(bindings.get(parent.id)))) ||
            parent?.type === 'ReturnStatement' ||
            (parent?.type === 'Property' && parent.value === node)) mutated = true;
      }
      if (node.type === 'MemberExpression' &&
          staticMemberPath(node, constants, bindings) === 'Map.prototype') {
        const parent = parents?.get(node);
        if ((parent?.type === 'CallExpression' && parent.arguments.includes(node)) ||
            parent?.type === 'ReturnStatement' ||
            (parent?.type === 'Property' && parent.value === node) ||
            (parent?.type === 'VariableDeclarator' && parent.init === node &&
              !mapPrototypeAliases.has(bindings.get(parent.id)))) mutated = true;
      }
    });
    return mutated;
  };
  const mutatedNativeMapIntrinsicFiles = new Set();
  for (const [candidateFile, candidateAst] of asts) {
    if (hasMutatedNativeMapIntrinsics(candidateFile, candidateAst)) {
      mutatedNativeMapIntrinsicFiles.add(candidateFile);
    }
  }
  const contentScriptMapIntrinsicsMutated = [...contentScriptFilesForMapIntrinsics]
    .some(file => mutatedNativeMapIntrinsicFiles.has(file));
  // Promise identity is not sufficient when the native constructor or its
  // chaining methods can be replaced. Keep this separate from Map intrinsic
  // mutation because either boundary can independently invalidate a queue.
  const hasMutatedNativePromiseIntrinsics = (file, ast) => {
    const bindings = bindingByFile.get(file), constants = constantsByFile.get(file);
    const parents = parentByFile.get(file);
    const globalRoots = new Set(['globalThis', 'window', 'self']);
    const reflectiveWriters = new Set([
      'Object.defineProperty', 'Object.defineProperties', 'Object.assign',
      'Object.setPrototypeOf', 'Reflect.set', 'Reflect.defineProperty'
    ]);
    const isGlobalPromise = expression =>
      expression?.type === 'Identifier' && expression.name === 'Promise' && !bindings.get(expression);
    const isGlobalPromiseObjectPath = value => value === 'Promise' ||
      [...globalRoots].some(root => value === root + '.Promise');
    const isPromisePrototypePath = value => value === 'Promise.prototype' ||
      value?.startsWith('Promise.prototype.') ||
      [...globalRoots].some(root => value === root + '.Promise.prototype' ||
        value?.startsWith(root + '.Promise.prototype.'));
    const promiseStaticMethods = new Set(['resolve', 'reject', 'all', 'allSettled', 'race', 'any']);
    const isPromiseStaticMethodPath = value =>
      [...promiseStaticMethods].some(method => value === 'Promise.' + method ||
        value?.startsWith('Promise.' + method + '.') ||
        [...globalRoots].some(root => value === root + '.Promise.' + method ||
          value?.startsWith(root + '.Promise.' + method + '.')));
    let mutated = false;
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UpdateExpression' ? node.argument :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target) {
        if (isGlobalPromise(target)) mutated = true;
        const targetPath = staticMemberPath(target, constants, bindings);
        if (isPromisePrototypePath(targetPath) ||
            isPromiseStaticMethodPath(targetPath) ||
            isGlobalPromiseObjectPath(targetPath)) mutated = true;
      }
      if (node.type === 'CallExpression') {
        const calleePath = staticMemberPath(node.callee, constants, bindings);
        const first = node.arguments[0], firstPath = staticMemberPath(first, constants, bindings);
        // Reflection against the Promise constructor itself can replace static
        // factories (resolve/reject/all/etc.), while prototype writes can
        // replace chaining methods. Treat either target as an intrinsic
        // mutation; do not rely on the reflective property name being literal.
        if (reflectiveWriters.has(calleePath) &&
            (isPromisePrototypePath(firstPath) || isGlobalPromiseObjectPath(firstPath))) mutated = true;
        if (['Object.defineProperty', 'Object.defineProperties', 'Reflect.set', 'Reflect.defineProperty'].includes(calleePath) &&
            globalRoots.has(first?.name) && first?.type === 'Identifier' && !bindings.get(first) &&
            node.arguments[1]?.type === 'Literal' && node.arguments[1].value === 'Promise') mutated = true;
        if (['Object.assign', 'Object.defineProperties'].includes(calleePath) &&
            first?.type === 'Identifier' && globalRoots.has(first.name) && !bindings.get(first) &&
            node.arguments[1]?.type === 'ObjectExpression' &&
            node.arguments[1].properties.some(property =>
              property.type === 'Property' && (property.key?.name ?? property.key?.value) === 'Promise')) mutated = true;
      }
      if (isGlobalPromise(node)) {
        const parent = parents?.get(node);
        if ((parent?.type === 'CallExpression' && parent.arguments.includes(node)) ||
            (parent?.type === 'VariableDeclarator' && parent.init === node) ||
            parent?.type === 'ReturnStatement' ||
            (parent?.type === 'Property' && parent.value === node)) mutated = true;
      }
      if (node.type === 'MemberExpression' && isPromisePrototypePath(
        staticMemberPath(node, constants, bindings))) {
        const parent = parents?.get(node);
        if ((parent?.type === 'CallExpression' && parent.arguments.includes(node)) ||
            (parent?.type === 'VariableDeclarator' && parent.init === node) ||
            parent?.type === 'ReturnStatement' ||
            (parent?.type === 'Property' && parent.value === node)) mutated = true;
      }
    });
    return mutated;
  };
  const mutatedNativePromiseIntrinsicFiles = new Set();
  for (const [candidateFile, candidateAst] of asts) {
    if (hasMutatedNativePromiseIntrinsics(candidateFile, candidateAst)) {
      mutatedNativePromiseIntrinsicFiles.add(candidateFile);
    }
  }
  const contentScriptPromiseIntrinsicsMutated = [...contentScriptFilesForMapIntrinsics]
    .some(file => mutatedNativePromiseIntrinsicFiles.has(file));
  const nativePromiseIntrinsicsSafeForFile = file =>
    !mutatedNativePromiseIntrinsicFiles.has(file) &&
    (!contentScriptFilesForMapIntrinsics.has(file) || !contentScriptPromiseIntrinsicsMutated);
  // The binding index can omit references to top-level classic-script
  // function declarations in some script-global cases. Recover only immutable
  // aliases declared in the same Program scope as exactly one top-level
  // declaration; never bridge files or infer identity from a shared name alone.
  for (const [callerFile, callerAst] of asts) {
    if (!contentScriptOrder.has(callerFile)) continue;
    const bindings = bindingByFile.get(callerFile);
    const parents = parentByFile.get(callerFile);
    const aliases = functionAliasesByFile.get(callerFile);
    visit(callerAst, (node, parent) => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'Identifier' || parent?.type !== 'VariableDeclaration' ||
          parent.kind !== 'const' || parents?.get(parent) !== callerAst) return;
      const targetKey = bindings.get(node.id);
      if (!targetKey || aliases.has(targetKey) ||
          (assignedFunctionWrites.get(callerFile + '::' + targetKey) || []).length ||
          assignedFunctionWriteNames.has(callerFile + '::' + node.id.name)) return;
      const candidates = (functionDefsByFileAndName.get(callerFile)?.get(node.init.name) || [])
        .filter(candidate => parents?.get(candidate.node) === callerAst);
      if (candidates.length !== 1) return;
      const sourceKey = bindings.get(candidates[0].node.id);
      if (!sourceKey || !functionDefs.has(callerFile + '::' + sourceKey) ||
          (assignedFunctionWrites.get(callerFile + '::' + sourceKey) || []).length ||
          assignedFunctionWriteNames.has(callerFile + '::' + node.init.name)) return;
      aliases.set(targetKey, sourceKey);
    });
  }
  const nativeObjectFreezeSafeForFile = file => {
    const targetOrder = contentScriptOrder.get(file);
    if (!Number.isInteger(targetOrder)) return false;
    const objectRoots = new Set(['Object', 'globalThis.Object', 'window.Object', 'self.Object']);
    const freezePaths = new Set([...objectRoots].map(root => root + '.freeze'));
    const reflectiveWriters = new Set([
      'Object.defineProperty', 'Object.defineProperties', 'Object.assign',
      'Reflect.set', 'Reflect.defineProperty'
    ]);
    for (const [candidateFile, candidateAst] of asts) {
      const candidateOrder = contentScriptOrder.get(candidateFile);
      if (!Number.isInteger(candidateOrder) || candidateOrder > targetOrder) continue;
      const bindings = bindingByFile.get(candidateFile);
      const parents = parentByFile.get(candidateFile);
      const constants = constantsByFile.get(candidateFile);
      let mutated = false;
      visit(candidateAst, node => {
        const target = node.type === 'AssignmentExpression' ? node.left :
          node.type === 'UpdateExpression' ? node.argument :
          node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
        if (target) {
          const targetPath = staticMemberPath(target, constants, bindings);
          if (objectRoots.has(targetPath) || freezePaths.has(targetPath)) mutated = true;
        }
        if (node.type === 'CallExpression') {
          const calleePath = staticMemberPath(node.callee, constants, bindings);
          if (reflectiveWriters.has(calleePath)) {
            const firstPath = staticMemberPath(node.arguments[0], constants, bindings);
            const property = staticValue(node.arguments[1], constants, 0, bindings);
            if (objectRoots.has(firstPath) &&
                (property === 'freeze' ||
                  (calleePath === 'Object.assign' &&
                    node.arguments[1]?.type === 'ObjectExpression' &&
                    node.arguments[1].properties.some(item =>
                      item.type === 'Property' && (item.key?.name ?? item.key?.value) === 'freeze')))) {
              mutated = true;
            }
          }
        }
        if (node.type === 'MemberExpression' &&
            freezePaths.has(staticMemberPath(node, constants, bindings))) {
          const parent = parents?.get(node);
          // A direct call reads the intrinsic; storing, returning, or passing
          // the function can create an untracked mutation path.
          if (parent?.type !== 'CallExpression' || parent.callee !== node) mutated = true;
        }
        if (node.type === 'Identifier' && node.name === 'Object' && !bindings.get(node)) {
          const parent = parents?.get(node);
          if ((parent?.type === 'VariableDeclarator' && parent.init === node) ||
              parent?.type === 'ReturnStatement' ||
              (parent?.type === 'CallExpression' && parent.arguments.includes(node)) ||
              (parent?.type === 'Property' && parent.value === node)) mutated = true;
        }
      });
      if (mutated) return false;
    }
    return true;
  };
  const initializerPublications = [];
  for (const [moduleFile, moduleAst] of asts) {
    if (!contentScriptOrder.has(moduleFile)) continue;
    const moduleBindings = bindingByFile.get(moduleFile);
    visit(moduleAst, call => {
      if (call.type !== 'CallExpression' ||
          !['FunctionExpression', 'ArrowFunctionExpression'].includes(call.callee?.type) ||
          call.arguments.length !== 1 || call.arguments[0]?.type !== 'Identifier' ||
          call.arguments[0].name !== 'globalThis' || moduleBindings.get(call.arguments[0])) return;
      const moduleParents = parentByFile.get(moduleFile);
      // Only a top-level, immediately executed IIFE can publish an initializer
      // during classic-script evaluation. Do not treat a nested/deferred IIFE
      // or conditional call as a publication that necessarily happened.
      const callStatement = moduleParents?.get(call);
      if (callStatement?.type !== 'ExpressionStatement' ||
          moduleParents?.get(callStatement)?.type !== 'Program') return;
      const globalParameter = call.callee.params?.[0];
      if (globalParameter?.type !== 'Identifier') return;
      visit(call.callee.body, assignment => {
        if (assignment.type !== 'AssignmentExpression' || assignment.operator !== '=' ||
            assignment.left?.type !== 'MemberExpression' || assignment.left.computed ||
            assignment.left.object?.type !== 'Identifier' ||
            moduleBindings.get(assignment.left.object) !== moduleBindings.get(globalParameter)) return;
        // Accept a literal module object or the exact Object.freeze({ initialize })
        // wrapper used by immutable feature modules. A shadowed Object is opaque.
        let initializerObject = assignment.right;
        if (initializerObject?.type === 'CallExpression' &&
            initializerObject.callee?.type === 'MemberExpression' &&
            !initializerObject.callee.computed &&
            initializerObject.callee.object?.type === 'Identifier' &&
            initializerObject.callee.object.name === 'Object' &&
            !moduleBindings.get(initializerObject.callee.object) &&
            nativeObjectFreezeSafeForFile(moduleFile) &&
            initializerObject.callee.property?.name === 'freeze' &&
            initializerObject.arguments.length === 1 &&
            initializerObject.arguments[0]?.type === 'ObjectExpression') {
          initializerObject = initializerObject.arguments[0];
        }
        if (initializerObject?.type !== 'ObjectExpression') return;
        // The assignment must be a direct expression statement in the IIFE
        // body. A nested function, branch, loop, or try block is not guaranteed
        // to execute and therefore cannot establish cross-script publication.
        const assignmentStatement = moduleParents?.get(assignment);
        if (assignmentStatement?.type !== 'ExpressionStatement' ||
            moduleParents?.get(assignmentStatement) !== call.callee.body) return;
        const moduleName = assignment.left.property?.name;
        const initialize = initializerObject.properties.filter(property =>
          property.type === 'Property' && !property.computed && property.key?.name === 'initialize');
        if (!moduleName || initialize.length !== 1 || initialize[0].value?.type !== 'Identifier') return;
        const ownerKey = moduleBindings.get(initialize[0].value);
        const owner = ownerKey && functionDefs.get(moduleFile + '::' + ownerKey);
        if (owner?.node?.type === 'FunctionDeclaration') {
          initializerPublications.push({ file: moduleFile, moduleName, owner, order: contentScriptOrder.get(moduleFile), assignment });
        }
      });
    });
    // Some classic-script modules publish a frozen initializer directly on
    // globalThis rather than through an immediately invoked wrapper. Accept
    // only a top-level assignment to an unshadowed globalThis property, a
    // native Object.freeze call, and one statically declared initialize method.
    // The later manifest-ordered callsite and immutable Promise-source checks
    // below still apply before any cross-script Promise identity is accepted.
    const directParents = parentByFile.get(moduleFile);
    visit(moduleAst, assignment => {
      if (assignment.type !== 'AssignmentExpression' || assignment.operator !== '=' ||
          assignment.left?.type !== 'MemberExpression' || assignment.left.computed ||
          assignment.left.object?.type !== 'Identifier' ||
          assignment.left.object.name !== 'globalThis' ||
          moduleBindings.get(assignment.left.object) ||
          assignment.left.property?.type !== 'Identifier') return;
      const statement = directParents?.get(assignment);
      if (statement?.type !== 'ExpressionStatement' ||
          directParents?.get(statement)?.type !== 'Program') return;
      const frozen = assignment.right;
      if (frozen?.type !== 'CallExpression' ||
          frozen.callee?.type !== 'MemberExpression' || frozen.callee.computed ||
          frozen.callee.object?.type !== 'Identifier' || frozen.callee.object.name !== 'Object' ||
          moduleBindings.get(frozen.callee.object) ||
          frozen.callee.property?.name !== 'freeze' ||
          frozen.arguments.length !== 1 || frozen.arguments[0]?.type !== 'ObjectExpression' ||
          !nativeObjectFreezeSafeForFile(moduleFile)) return;
      const initialize = frozen.arguments[0].properties.filter(property =>
        property.type === 'Property' && property.kind === 'init' &&
        !property.computed && (property.key?.name ?? property.key?.value) === 'initialize');
      if (initialize.length !== 1 || initialize[0].method !== true ||
          initialize[0].value?.type !== 'FunctionExpression') return;
      const moduleName = assignment.left.property.name;
      const owner = {
        file:moduleFile,
        key:'frozen-initializer-method@' + initialize[0].loc.start.line,
        node:initialize[0].value
      };
      initializerPublications.push({
        file:moduleFile,
        moduleName,
        owner,
        order:contentScriptOrder.get(moduleFile),
        assignment
      });
    });
  }
  const stableNativePromiseSource = (sourceFile, identifier, seen = new Set()) => {
    if (!nativePromiseIntrinsicsSafeForFile(sourceFile) || identifier?.type !== 'Identifier') return false;
    const sourceBindings = bindingByFile.get(sourceFile);
    const sourceKey = sourceBindings?.get(identifier);
    if (!sourceKey || seen.has(sourceKey)) return false;
    seen.add(sourceKey);
    const sourceAst = asts.get(sourceFile), sourceParents = parentByFile.get(sourceFile);
    let declaration = null, unsafeWrite = false;
    visit(sourceAst, node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          sourceBindings.get(node.id) === sourceKey) {
        const parent = sourceParents?.get(node);
        if (parent?.type !== 'VariableDeclaration' || parent.kind !== 'const' || declaration) unsafeWrite = true;
        else declaration = node;
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' &&
          sourceBindings.get(node.left) === sourceKey) unsafeWrite = true;
      if (node.type === 'UpdateExpression' && node.argument?.type === 'Identifier' &&
          sourceBindings.get(node.argument) === sourceKey) unsafeWrite = true;
    });
    if (unsafeWrite) return false;
    if (!declaration) {
      // Follow nested helper parameters only when each hop has one direct,
      // non-spread caller and the helper binding itself is not reassigned.
      const owners = [];
      for (const [identity, candidate] of functionDefs) {
        if (!identity.startsWith(sourceFile + '::')) continue;
        const index = (candidate.node?.params || []).findIndex(parameter =>
          parameter?.type === 'Identifier' && sourceBindings.get(parameter) === sourceKey);
        if (index >= 0) owners.push({ key: identity.slice(sourceFile.length + 2), index, candidate });
      }
      if (owners.length !== 1) return false;
      const owner = owners[0], functionName = owner.candidate.node.id?.name || '';
      if ((assignedFunctionWrites.get(sourceFile + '::' + owner.key) || []).length ||
          (functionName && assignedFunctionWriteNames.has(sourceFile + '::' + functionName))) return false;
      // A single syntactic callsite is not a closed caller set when the
      // parameter-owning function escapes. Require every function/alias use
      // to be either its declaration, an immutable local alias, or a direct
      // call. Returning/passing/storing the helper leaves external callers
      // possible and must not transfer Promise identity to its parameters.
      const resolveFunctionAliasForEscape = key => {
        const seen = new Set();
        while (key && functionAliasesByFile.get(sourceFile)?.has(key) && !seen.has(key)) {
          seen.add(key);
          if ((assignedFunctionWrites.get(sourceFile + '::' + key) || []).length) return null;
          key = functionAliasesByFile.get(sourceFile).get(key);
        }
        return seen.has(key) ? null : key;
      };
      const localFunctionFamily = new Set([owner.key]);
      for (const aliasKey of functionAliasesByFile.get(sourceFile)?.keys() || []) {
        if (resolveFunctionAliasForEscape(aliasKey) === owner.key) localFunctionFamily.add(aliasKey);
      }
      let functionEscapes = false;
      visit(sourceAst, use => {
        if (use.type !== 'Identifier' || !localFunctionFamily.has(sourceBindings.get(use))) return;
        const parent = sourceParents?.get(use);
        const key = sourceBindings.get(use);
        if (key === owner.key && owner.candidate.node?.id === use) return;
        if (parent?.type === 'VariableDeclarator' && parent.id === use &&
            localFunctionFamily.has(key) && sourceParents?.get(parent)?.kind === 'const') return;
        if (parent?.type === 'VariableDeclarator' && parent.init === use &&
            parent.id?.type === 'Identifier' &&
            resolveFunctionAliasForEscape(sourceBindings.get(parent.id)) === owner.key &&
            sourceParents?.get(parent)?.kind === 'const') return;
        if (parent?.type === 'CallExpression' && parent.callee === use) return;
        functionEscapes = true;
      });
      if (functionEscapes) return false;
      const calls = [];
      const resolveFunctionAlias = key => {
        const seen = new Set();
        while (key && functionAliasesByFile.get(sourceFile)?.has(key) && !seen.has(key)) {
          seen.add(key);
          if ((assignedFunctionWrites.get(sourceFile + '::' + key) || []).length) return null;
          key = functionAliasesByFile.get(sourceFile).get(key);
        }
        return key;
      };
      visit(sourceAst, node => {
        if (node.type === 'CallExpression' && node.callee?.type === 'Identifier') {
          const rawKey = sourceBindings.get(node.callee);
          const resolvedKey = resolveFunctionAlias(rawKey);
          if (resolvedKey === owner.key) calls.push(node);
        }
      });
      if (calls.length !== 1 || calls[0].arguments.some(argument => argument?.type === 'SpreadElement')) return false;
      const forwarded = calls[0].arguments[owner.index];
      return forwarded?.type === 'Identifier' && stableNativePromiseSource(sourceFile, forwarded, seen);
    }
    if (!declaration.init) return false;
    const isPromiseExpression = expression => {
      if (!expression) return false;
      if (expression.type === 'NewExpression' && expression.callee?.type === 'Identifier' &&
          expression.callee.name === 'Promise' && !sourceBindings.get(expression.callee)) return true;
      if (expression.type === 'CallExpression' && expression.callee?.type === 'MemberExpression') {
        const method = expression.callee.computed
          ? staticValue(expression.callee.property, constantsByFile.get(sourceFile), 0, sourceBindings)
          : expression.callee.property?.name;
        if (['then', 'catch', 'finally'].includes(method)) return isPromiseExpression(expression.callee.object);
        if (expression.callee.object?.type === 'Identifier' &&
            expression.callee.object.name === 'Promise' && !sourceBindings.get(expression.callee.object) &&
            ['resolve', 'reject', 'all', 'allSettled', 'race', 'any'].includes(method)) return true;
        if (staticMemberPath(expression.callee, constantsByFile.get(sourceFile), sourceBindings) === 'chrome.storage.local.get') {
          let rootNode = expression.callee;
          while (rootNode?.type === 'MemberExpression') rootNode = rootNode.object;
          if (rootNode?.type !== 'Identifier' || rootNode.name !== 'chrome' || sourceBindings.get(rootNode)) return false;
          let mutated = false;
          visit(sourceAst, node => {
            if (node.type === 'AssignmentExpression' &&
                staticMemberPath(node.left, constantsByFile.get(sourceFile), sourceBindings) === 'chrome.storage.local.get') mutated = true;
            if (node.type === 'UpdateExpression' &&
                staticMemberPath(node.argument, constantsByFile.get(sourceFile), sourceBindings) === 'chrome.storage.local.get') mutated = true;
          });
          return !mutated;
        }
      }
      if (expression.type === 'Identifier') return stableNativePromiseSource(sourceFile, expression, seen);
      return false;
    };
    return isPromiseExpression(declaration.init);
  };
  const initializerCallSites = new Map();
  const initializerUnknownCallers = new Set();
  const unknownGlobalInitializerAccessFiles = new Set();
  const unknownGlobalInitializerAccessSites = [];
  const recordUnknownGlobalInitializerAccess = (file, node, reason) => {
    unknownGlobalInitializerAccessFiles.add(rel(root, file));
    unknownGlobalInitializerAccessSites.push({ file: rel(root, file), line: node?.loc?.start?.line || null, column: node?.loc?.start?.column ?? null, reason });
  };
  const initializerGlobalRoots = new Set(['globalThis', 'window', 'self']);
  for (const [callerFile, callerAst] of asts) {
    if (!contentScriptOrder.has(callerFile)) continue;
    const callerBindings = bindingByFile.get(callerFile);
    const callerParents = parentByFile.get(callerFile);
    const globalRootAliases = new Map();
    const reassignedRootAliases = new Set();
    visit(callerAst, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UpdateExpression' ? node.argument : null;
      if (target?.type === 'Identifier') {
        const key = callerBindings.get(target);
        if (key) reassignedRootAliases.add(key);
      }
    });
    const resolveGlobalRoot = identifier => {
      if (identifier?.type !== 'Identifier') return null;
      const key = callerBindings.get(identifier);
      if (!key && initializerGlobalRoots.has(identifier.name)) return identifier.name;
      return key && !reassignedRootAliases.has(key) ? globalRootAliases.get(key) || null : null;
    };
    // Track only immutable aliases of the actual global object, including
    // immediately-invoked function parameters. A passed/returned/reassigned
    // global object is opaque and blocks cross-script initializer attribution.
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      visit(callerAst, (node, parent) => {
        if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
            node.init?.type === 'Identifier' && parent?.type === 'VariableDeclaration' &&
            parent.kind === 'const') {
          const targetKey = callerBindings.get(node.id);
          const sourceRoot = resolveGlobalRoot(node.init);
          if (sourceRoot && targetKey) {
            if (reassignedRootAliases.has(targetKey)) recordUnknownGlobalInitializerAccess(callerFile, node, 'reassigned-global-root-alias');
            else if (!globalRootAliases.has(targetKey)) {
              globalRootAliases.set(targetKey, sourceRoot);
              changed = true;
            }
          }
        }
        if (node.type === 'CallExpression' &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.callee?.type)) {
          for (let index = 0; index < (node.callee.params || []).length; index++) {
            const parameter = node.callee.params[index], argument = node.arguments[index];
            if (parameter?.type !== 'Identifier' || argument?.type !== 'Identifier') continue;
            const targetKey = callerBindings.get(parameter), sourceRoot = resolveGlobalRoot(argument);
            if (!targetKey || !sourceRoot) continue;
            if (reassignedRootAliases.has(targetKey)) recordUnknownGlobalInitializerAccess(callerFile, node, 'global-object-escape-or-indirect-access');
            else if (!globalRootAliases.has(targetKey)) {
              globalRootAliases.set(targetKey, sourceRoot);
              changed = true;
            }
          }
        }
      });
      if (!changed) break;
    }
    const rootIdentifier = expression => {
      let current = expression;
      while (current?.type === 'MemberExpression') current = current.object;
      return current?.type === 'Identifier' ? current : null;
    };
    // Passing or otherwise escaping the global object can hide an indirect
    // module lookup. IIFE arguments are the one bounded forwarding case above.
    visit(callerAst, node => {
      if (node.type !== 'Identifier' || !resolveGlobalRoot(node)) return;
      const parent = callerParents?.get(node);
      if (parent?.type === 'MemberExpression' && parent.object === node) return;
      if (parent?.type === 'VariableDeclarator' &&
          (parent.id === node || (parent.init === node &&
            callerParents?.get(parent)?.kind === 'const'))) return;
      if (['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration'].includes(parent?.type) &&
          (parent.params || []).includes(node)) return;
      if (parent?.type === 'CallExpression' && parent.arguments.includes(node) &&
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(parent.callee?.type)) return;
      // MouseEvent's standard view option is a bounded Window reference,
      // not an escape that can conceal another initializer-module lookup.
      const viewProperty = parent?.type === 'Property' && parent.value === node &&
        !parent.computed && (parent.key?.name ?? parent.key?.value) === 'view';
      const optionsObject = viewProperty ? callerParents?.get(parent) : null;
      const construction = optionsObject?.type === 'ObjectExpression'
        ? callerParents?.get(optionsObject) : null;
      const mouseEventConstruction = construction?.type === 'NewExpression' &&
        construction.arguments.includes(optionsObject) &&
        construction.callee?.type === 'Identifier' && construction.callee.name === 'MouseEvent' &&
        !callerBindings.get(construction.callee);
      if (viewProperty && mouseEventConstruction) return;
      recordUnknownGlobalInitializerAccess(callerFile, node, 'global-root-reference-not-bounded');
    });
    // Any published module-object or initialize-function escape can hide an
    // additional caller. Only direct, statically named calls are attributed.
    visit(callerAst, node => {
      if (node.type !== 'MemberExpression') return;
      const root = resolveGlobalRoot(rootIdentifier(node));
      if (!root) return;
      const memberPath = staticMemberPath(node, constantsByFile.get(callerFile), callerBindings);
      if (!memberPath) {
        const parent = callerParents?.get(node);
        if (node.computed && parent?.type === 'MemberExpression' &&
            parent.property?.name === 'initialize') recordUnknownGlobalInitializerAccess(callerFile, node, 'global-root-reference-not-bounded');
        return;
      }
      const parts = memberPath.split('.');
      const moduleName = parts[1];
      if (!moduleName) return;
      if (parts.length === 2) {
        const parent = callerParents?.get(node);
        const knownPublication = parent?.type === 'AssignmentExpression' && parent.left === node &&
          initializerPublications.some(publication => publication.file === callerFile &&
            publication.moduleName === moduleName && publication.assignment === parent);
        const immutableModuleAlias = parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && callerParents?.get(parent)?.kind === 'const';
        if (knownPublication || immutableModuleAlias) return;
        const initializeMember = parent;
        const call = initializeMember?.type === 'MemberExpression' &&
          !initializeMember.computed && initializeMember.property?.name === 'initialize'
          ? callerParents.get(initializeMember) : null;
        const direct = call?.type === 'CallExpression' && call.callee === initializeMember &&
          call.arguments.length === 1 && call.arguments[0]?.type === 'ObjectExpression';
        if (!direct) initializerUnknownCallers.add(moduleName);
      } else if (parts.length === 3 && parts[2] === 'initialize') {
        const parent = callerParents?.get(node);
        const direct = parent?.type === 'CallExpression' && parent.callee === node &&
          parent.arguments.length === 1 && parent.arguments[0]?.type === 'ObjectExpression';
        const immutableInitializerAlias = parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier' && callerParents?.get(parent)?.kind === 'const';
        if (!direct && !immutableInitializerAlias) initializerUnknownCallers.add(moduleName);
      } else if (parts.length > 2) {
        initializerUnknownCallers.add(moduleName);
      }
    });
    visit(callerAst, call => {
      if (call.type !== 'CallExpression' || call.arguments.length !== 1 ||
          call.arguments[0]?.type !== 'ObjectExpression') return;
      const calleePath = staticMemberPath(call.callee, constantsByFile.get(callerFile), callerBindings);
      const calleeRoot = rootIdentifier(call.callee);
      const root = resolveGlobalRoot(calleeRoot);
      if (!root || typeof calleePath !== 'string') return;
      const parts = calleePath.split('.');
      if (parts.length !== 3 || parts[2] !== 'initialize') return;
      const moduleName = parts[1];
      if (!moduleName) return;
      if (!initializerCallSites.has(moduleName)) initializerCallSites.set(moduleName, []);
      initializerCallSites.get(moduleName).push({ file: callerFile, call });
    });
    // Count immutable aliases of a published module object and its initialize
    // function as real caller paths. Otherwise a second opaque alias call could
    // be missed while one direct call incorrectly appears to be the sole caller.
    const publishedModuleNames = new Set(initializerPublications.map(item => item.moduleName));
    const moduleAliases = new Map();
    const initializerAliases = new Map();
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      visit(callerAst, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier') return;
        const declaration = callerParents?.get(node);
        if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
        const targetKey = callerBindings.get(node.id);
        if (!targetKey) return;
        let moduleName = null;
        let initializerName = null;
        if (node.init?.type === 'Identifier') {
          const sourceKey = callerBindings.get(node.init);
          moduleName = moduleAliases.get(sourceKey) || null;
          initializerName = initializerAliases.get(sourceKey) || null;
        } else if (node.init?.type === 'MemberExpression') {
          const property = node.init.computed
            ? staticValue(node.init.property, constantsByFile.get(callerFile), 0, callerBindings)
            : node.init.property?.name;
          if (node.init.object?.type === 'Identifier') {
            const sourceKey = callerBindings.get(node.init.object);
            const aliasedModule = moduleAliases.get(sourceKey);
            if (aliasedModule && property === 'initialize') initializerName = aliasedModule;
          }
          if (!moduleName && !initializerName) {
            const parts = [];
            let memberRoot = node.init;
            while (memberRoot?.type === 'MemberExpression') {
              const property = memberRoot.computed
                ? staticValue(memberRoot.property, constantsByFile.get(callerFile), 0, callerBindings)
                : memberRoot.property?.name;
              if (typeof property !== 'string') { parts.length = 0; break; }
              parts.unshift(property);
              memberRoot = memberRoot.object;
            }
            const root = resolveGlobalRoot(memberRoot);
            if (root && parts.length === 1 && publishedModuleNames.has(parts[0])) {
              moduleName = parts[0];
            } else if (root && parts.length === 2 && parts[1] === 'initialize' &&
                publishedModuleNames.has(parts[0])) {
              initializerName = parts[0];
            }
          }
        }
        if (moduleName && !moduleAliases.has(targetKey)) {
          moduleAliases.set(targetKey, moduleName);
          changed = true;
        }
        if (initializerName && !initializerAliases.has(targetKey)) {
          initializerAliases.set(targetKey, initializerName);
          changed = true;
        }
      });
      if (!changed) break;
    }
    visit(callerAst, node => {
      if (node.type !== 'CallExpression') return;
      let moduleName = null;
      if (node.callee?.type === 'MemberExpression' && node.callee.object?.type === 'Identifier') {
        const property = node.callee.computed
          ? staticValue(node.callee.property, constantsByFile.get(callerFile), 0, callerBindings)
          : node.callee.property?.name;
        if (property === 'initialize') moduleName = moduleAliases.get(callerBindings.get(node.callee.object)) || null;
      } else if (node.callee?.type === 'Identifier') {
        moduleName = initializerAliases.get(callerBindings.get(node.callee)) || null;
      }
      if (!moduleName) return;
      if (node.arguments.length !== 1 || node.arguments[0]?.type !== 'ObjectExpression') {
        initializerUnknownCallers.add(moduleName);
        return;
      }
      if (!initializerCallSites.has(moduleName)) initializerCallSites.set(moduleName, []);
      initializerCallSites.get(moduleName).push({ file: callerFile, call: node });
    });
    visit(callerAst, node => {
      if (node.type !== 'Identifier') return;
      const key = callerBindings.get(node);
      const moduleName = moduleAliases.get(key);
      const initializerName = initializerAliases.get(key);
      if (!moduleName && !initializerName) return;
      const parent = callerParents?.get(node);
      if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
      if (parent?.type === 'VariableDeclarator' && parent.init === node &&
          parent.id?.type === 'Identifier') {
        const targetKey = callerBindings.get(parent.id);
        if (moduleName && moduleAliases.get(targetKey) === moduleName) return;
        if (initializerName && initializerAliases.get(targetKey) === initializerName) return;
      }
      if (moduleName && parent?.type === 'MemberExpression' && parent.object === node) {
        const property = parent.computed
          ? staticValue(parent.property, constantsByFile.get(callerFile), 0, callerBindings)
          : parent.property?.name;
        const next = callerParents?.get(parent);
        if (property === 'initialize' && next?.type === 'CallExpression' && next.callee === parent &&
            next.arguments.length === 1 && next.arguments[0]?.type === 'ObjectExpression') return;
        if (property === 'initialize' && next?.type === 'VariableDeclarator' && next.init === parent &&
            next.id?.type === 'Identifier' &&
            initializerAliases.has(callerBindings.get(next.id))) return;
      }
      if (initializerName && parent?.type === 'CallExpression' && parent.callee === node &&
          parent.arguments.length === 1 && parent.arguments[0]?.type === 'ObjectExpression') return;
      initializerUnknownCallers.add(moduleName || initializerName);
    });
  }  for (const publication of initializerPublications) {
    const callSites = initializerCallSites.get(publication.moduleName) || [];
    const publications = initializerPublications.filter(item => item.moduleName === publication.moduleName);
    if (unknownGlobalInitializerAccessFiles.size || initializerUnknownCallers.has(publication.moduleName) ||
        publications.length !== 1 || callSites.length !== 1 ||
        callSites[0].file === publication.file ||
        contentScriptOrder.get(callSites[0].file) <= publication.order) continue;
    const callerFile = callSites[0].file, call = callSites[0].call;
    const callerBindings = bindingByFile.get(callerFile);
    const params = publication.owner.node.params || [];
    if (params.length !== 1 || params[0]?.type !== 'ObjectPattern' ||
        params[0].properties.some(property => property.type !== 'Property' || property.computed)) continue;
    const suppliedProperties = call.arguments[0].properties;
    if (suppliedProperties.some(property => property.type !== 'Property' || property.computed) ||
        suppliedProperties.some((property, index) =>
          suppliedProperties.findIndex(other => (other.key?.name ?? other.key?.value) ===
            (property.key?.name ?? property.key?.value)) !== index)) continue;
    for (const targetProperty of params[0].properties) {
      const name = targetProperty.key?.name ?? targetProperty.key?.value;
      const targetIdentifier = targetProperty.value;
      if (typeof name !== 'string' || targetIdentifier?.type !== 'Identifier') continue;
      const supplied = suppliedProperties.filter(property =>
        (property.key?.name ?? property.key?.value) === name);
      if (supplied.length !== 1 || supplied[0].value?.type !== 'Identifier') continue;
      const targetKey = bindingByFile.get(publication.file)?.get(targetIdentifier);
      if (!targetKey) continue;
      if (stableNativePromiseSource(callerFile, supplied[0].value)) {
        if (!crossScriptInitializerPromiseParameters.has(publication.file)) {
          crossScriptInitializerPromiseParameters.set(publication.file, new Set());
        }
        crossScriptInitializerPromiseParameters.get(publication.file).add(targetKey);
      }
      let sourceKey = callerBindings.get(supplied[0].value);
      const seenFunctionAliases = new Set();
      let stableFunctionAlias = Boolean(sourceKey);
      while (sourceKey && functionAliasesByFile.get(callerFile)?.has(sourceKey) &&
          !seenFunctionAliases.has(sourceKey)) {
        seenFunctionAliases.add(sourceKey);
        if ((assignedFunctionWrites.get(callerFile + '::' + sourceKey) || []).length) {
          stableFunctionAlias = false;
          break;
        }
        sourceKey = functionAliasesByFile.get(callerFile).get(sourceKey);
      }
      const sourceOwner = stableFunctionAlias && sourceKey && functionDefs.get(callerFile + '::' + sourceKey);
      if (sourceOwner?.node?.type === 'FunctionDeclaration' &&
          !assignedFunctionWriteNames.has(callerFile + '::' + supplied[0].value.name)) {
        if (!crossScriptInitializerFunctionOwners.has(publication.file)) {
          crossScriptInitializerFunctionOwners.set(publication.file, new Map());
        }
        crossScriptInitializerFunctionOwners.get(publication.file).set(targetKey, sourceOwner);
      }
    }
  }

  const listenerObjectOwners = new Map();
  const reassignedListenerObjects = new Set();
  for (const [file, ast] of asts) {
    const bindings = bindingByFile.get(file);
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const key = bindings?.get(node.id);
        const owner = handleEventOwner(file, node.init);
        if (key && owner) listenerObjectOwners.set(file + '::' + key, owner);
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const key = bindings?.get(node.left);
        if (key) reassignedListenerObjects.add(file + '::' + key);
      }
      if (node.type === 'UpdateExpression' && node.argument.type === 'Identifier') {
        const key = bindings?.get(node.argument);
        if (key) reassignedListenerObjects.add(file + '::' + key);
      }
    });
  }
  for (const key of reassignedListenerObjects) listenerObjectOwners.delete(key);

  const packagePublicEntrypointFiles = new Set();
  try {
    const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const packagePath = path.join(root, 'package.json');
    const collectPackageEntrypoints = value => {
      if (typeof value === 'string') {
        if (value.startsWith('./') || !path.isAbsolute(value)) {
          const target = resolveFile(packagePath, value, fileSet);
          if (target) packagePublicEntrypointFiles.add(target);
        }
      } else if (Array.isArray(value)) {
        for (const item of value) collectPackageEntrypoints(item);
      } else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) collectPackageEntrypoints(item);
      }
    };
    for (const field of ['main', 'module', 'browser', 'exports']) {
      collectPackageEntrypoints(packageJson[field]);
    }
  } catch {}
  const callbackParameterOwners = new Map();
  const callbackParameterFlows = new Map();
  const parameterSlots = new Set();
  for (const [file, ast] of asts) {
    visit(ast, node => {
      if (!['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
      for (const parameter of node.params || []) {
        if (parameter.type !== 'Identifier') continue;
        const key = bindingByFile.get(file)?.get(parameter);
        if (key) parameterSlots.add(file + '::' + key);
      }
    });
  }
  const addCallbackOwner = (slot, key, owner) => {
    if (!callbackParameterOwners.has(slot)) callbackParameterOwners.set(slot, new Map());
    callbackParameterOwners.get(slot).set(key, owner);
  };

  // The ScriptTagger browser harness evaluates an exact source slice from
  // background.js in a VM and injects a local Promise-queue adapter. Bridge
  // only that adapter's operation parameter to the one async callback passed
  // by openScriptTaggerDestination, after proving the extraction boundaries,
  // VM context property, queue initializer, and complete queue write shape.
  const scriptTaggerVmNativePromiseQueueBindings = new Set();
  const proveScriptTaggerVmAdapter = (testFile, testAst) => {
    if (rel(root, testFile) !== 'tests/browser/scripttagger-global-injection.spec.js' ||
        !nativePromiseIntrinsicsSafeForFile(testFile)) return;
    const testBindings = bindingByFile.get(testFile);
    const testParents = parentByFile.get(testFile);
    const testSource = fs.readFileSync(testFile, 'utf8');
    const backgroundFile = [...asts.keys()].find(candidate =>
      rel(root, candidate) === 'extension/background.js');
    const backgroundAst = backgroundFile && asts.get(backgroundFile);
    if (!backgroundFile || !backgroundAst) return;
    const backgroundSource = fs.readFileSync(backgroundFile, 'utf8');
    const literal = node => node?.type === 'Literal' && typeof node.value === 'string'
      ? node.value : null;
    const propertyName = property => {
      if (property?.type === 'MemberExpression') {
        return property.computed ? literal(property.property) : property.property?.name;
      }
      return property?.computed
        ? literal(property.key) : property?.key?.name || literal(property?.key);
    };
    const moduleBindings = new Map();
    visit(testAst, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'CallExpression' || node.init.callee?.type !== 'Identifier' ||
          node.init.callee.name !== 'require' || node.init.arguments?.length !== 1) return;
      const moduleName = literal(node.init.arguments[0]);
      if (['node:fs', 'node:path', 'node:vm'].includes(moduleName)) {
        moduleBindings.set(node.id.name, testBindings.get(node.id));
      }
    });
    const fsKey = moduleBindings.get('fs');
    const pathKey = moduleBindings.get('path');
    const vmKey = moduleBindings.get('vm');
    if (!fsKey || !pathKey || !vmKey) return;
    const backgroundDeclarators = [];
    visit(testAst, node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          node.id.name === 'background' && node.init?.type === 'CallExpression' &&
          node.init.callee?.type === 'MemberExpression' &&
          node.init.callee.object?.type === 'Identifier' &&
          testBindings.get(node.init.callee.object) === fsKey &&
          propertyName(node.init.callee) === 'readFileSync' &&
          node.init.arguments?.[0]?.type === 'CallExpression' &&
          node.init.arguments[0].callee?.type === 'MemberExpression' &&
          node.init.arguments[0].callee.object?.type === 'Identifier' &&
          testBindings.get(node.init.arguments[0].callee.object) === pathKey &&
          propertyName(node.init.arguments[0].callee) === 'resolve' &&
          node.init.arguments[0].arguments?.some(argument =>
            literal(argument) === '../../extension/background.js')) {
        backgroundDeclarators.push(node);
      }
    });
    if (backgroundDeclarators.length !== 1 ||
        testParents.get(backgroundDeclarators[0])?.kind !== 'const') return;
    const backgroundKey = testBindings.get(backgroundDeclarators[0].id);
    if (!backgroundKey) return;
    const functionNodes = [];
    visit(backgroundAst, node => {
      if (node.type === 'FunctionDeclaration' && node.id?.name === 'openScriptTaggerDestination') {
        functionNodes.push(node);
      }
    });
    if (functionNodes.length !== 1) return;
    const destinationFunction = functionNodes[0];
    const startMarker = '// ScriptTagger has a stricter destination identity';
    const endMarker = 'async function openBlbDestination(';
    if (!backgroundSource.includes(startMarker) || !backgroundSource.includes(endMarker)) return;
    const startOffset = backgroundSource.indexOf(startMarker);
    const endOffset = backgroundSource.indexOf(endMarker, startOffset);
    if (startOffset < 0 || endOffset <= startOffset ||
        destinationFunction.start < startOffset || destinationFunction.end > endOffset) return;
    const enqueueCalls = [];
    visit(destinationFunction, node => {
      if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' &&
          node.callee.name === 'enqueueBlbTabCreation' &&
          node.arguments?.[0]?.type === 'ArrowFunctionExpression' &&
          node.arguments[0].async === true) enqueueCalls.push(node);
    });
    if (enqueueCalls.length !== 1) return;
    const workerOperation = enqueueCalls[0].arguments[0];
    const workerOwner = {
      file: backgroundFile,
      key: 'function@' + workerOperation.loc.start.line,
      node: workerOperation
    };
    const vmCalls = [];
    visit(testAst, node => {
      if (node.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression' ||
          node.callee.object?.type !== 'Identifier' ||
          testBindings.get(node.callee.object) !== vmKey ||
          propertyName(node.callee) !== 'runInNewContext' || node.arguments?.length !== 2) return;
      const sourceSlice = node.arguments[0];
      if (sourceSlice.type !== 'CallExpression' || sourceSlice.callee?.type !== 'MemberExpression' ||
          sourceSlice.callee.object?.type !== 'Identifier' ||
          testBindings.get(sourceSlice.callee.object) !== backgroundKey ||
          propertyName(sourceSlice.callee) !== 'slice' ||
          sourceSlice.arguments?.length !== 2) return;
      const startArg = sourceSlice.arguments[0], endArg = sourceSlice.arguments[1];
      if (startArg.type !== 'Identifier' || endArg.type !== 'Identifier') return;
      const startDecls = [], endDecls = [];
      visit(testAst, candidate => {
        if (candidate.type !== 'VariableDeclarator' || candidate.id?.type !== 'Identifier') return;
        if (testBindings.get(candidate.id) === testBindings.get(startArg)) startDecls.push(candidate);
        if (testBindings.get(candidate.id) === testBindings.get(endArg)) endDecls.push(candidate);
      });
      const isIndexOf = (declaration, expected, secondArgument) =>
        declaration?.init?.type === 'CallExpression' &&
        declaration.init.callee?.type === 'MemberExpression' &&
        declaration.init.callee.object?.type === 'Identifier' &&
        testBindings.get(declaration.init.callee.object) === backgroundKey &&
        propertyName(declaration.init.callee) === 'indexOf' &&
        literal(declaration.init.arguments?.[0]) === expected &&
        (secondArgument
          ? declaration.init.arguments?.[1]?.type === 'Identifier' &&
            testBindings.get(declaration.init.arguments[1]) === testBindings.get(startArg)
          : declaration.init.arguments?.length === 1);
      if (startDecls.length !== 1 || endDecls.length !== 1 ||
          !isIndexOf(startDecls[0], startMarker, false) ||
          !isIndexOf(endDecls[0], endMarker, true)) return;
      const contextArg = node.arguments[1];
      if (contextArg.type !== 'Identifier') return;
      const contextKey = testBindings.get(contextArg);
      if (!contextKey) return;
      const contextDeclarations = [];
      visit(testAst, candidate => {
        if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
            testBindings.get(candidate.id) === contextKey && candidate.init?.type === 'ObjectExpression') {
          contextDeclarations.push(candidate);
        }
      });
      if (contextDeclarations.length !== 1) return;
      const contextObject = contextDeclarations[0].init;
      const adapters = contextObject.properties.filter(property =>
        property.type === 'Property' && propertyName(property) === 'enqueueBlbTabCreation' &&
        property.value?.type === 'ArrowFunctionExpression');
      if (adapters.length !== 1) return;
      const adapter = adapters[0].value;
      if (adapter.params.length !== 1 || adapter.params[0].type !== 'Identifier' ||
          adapter.body.type !== 'BlockStatement' || adapter.body.body.length !== 3) return;
      const [resultDeclaration, queueAssignment, returnStatement] = adapter.body.body;
      if (resultDeclaration.type !== 'VariableDeclaration' || resultDeclaration.kind !== 'const' ||
          resultDeclaration.declarations.length !== 1 ||
          resultDeclaration.declarations[0].id.type !== 'Identifier') return;
      const resultId = resultDeclaration.declarations[0].id;
      const resultKey = testBindings.get(resultId);
      const operationId = adapter.params[0];
      const operationKey = testBindings.get(operationId);
      const resultInit = resultDeclaration.declarations[0].init;
      const queueCall = resultInit?.type === 'CallExpression' &&
        resultInit.callee?.type === 'MemberExpression' ? resultInit : null;
      const queueId = queueCall?.callee.object;
      if (!resultKey || !operationKey || queueId?.type !== 'Identifier' ||
          propertyName(queueCall.callee) !== 'then' || queueCall.arguments.length !== 2 ||
          queueCall.arguments.some(argument =>
            argument.type !== 'Identifier' || testBindings.get(argument) !== operationKey)) return;
      if (queueAssignment.type !== 'ExpressionStatement' ||
          queueAssignment.expression?.type !== 'AssignmentExpression' ||
          queueAssignment.expression.operator !== '=' ||
          queueAssignment.expression.left?.type !== 'Identifier' ||
          testBindings.get(queueAssignment.expression.left) !== testBindings.get(queueId)) return;
      const replacement = queueAssignment.expression.right;
      if (replacement?.type !== 'CallExpression' || replacement.callee?.type !== 'MemberExpression' ||
          replacement.callee.object?.type !== 'Identifier' ||
          testBindings.get(replacement.callee.object) !== resultKey ||
          propertyName(replacement.callee) !== 'catch' || replacement.arguments.length !== 1 ||
          !['ArrowFunctionExpression', 'FunctionExpression'].includes(replacement.arguments[0]?.type)) return;
      if (returnStatement.type !== 'ReturnStatement' ||
          returnStatement.argument?.type !== 'Identifier' ||
          testBindings.get(returnStatement.argument) !== resultKey) return;
      const queueKey = testBindings.get(queueId);
      const queueDeclarations = [];
      const queueWrites = [];
      const queueReferences = [];
      visit(testAst, candidate => {
        if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
            testBindings.get(candidate.id) === queueKey) queueDeclarations.push(candidate);
        if (candidate.type === 'AssignmentExpression' && candidate.left?.type === 'Identifier' &&
            testBindings.get(candidate.left) === queueKey) queueWrites.push(candidate);
        if (candidate.type === 'Identifier' && testBindings.get(candidate) === queueKey) queueReferences.push(candidate);
      });
      const queueInit = queueDeclarations.length === 1 ? queueDeclarations[0].init : null;
      const nativeQueueInit = queueInit?.type === 'CallExpression' &&
        queueInit.callee?.type === 'MemberExpression' &&
        queueInit.callee.object?.type === 'Identifier' &&
        queueInit.callee.object.name === 'Promise' && !testBindings.get(queueInit.callee.object) &&
        propertyName(queueInit.callee) === 'resolve' && queueInit.arguments.length === 0;
      if (queueDeclarations.length !== 1 || queueWrites.length !== 1 || !nativeQueueInit ||
          testParents.get(queueDeclarations[0])?.kind !== 'let' ||
          queueWrites[0] !== queueAssignment.expression ||
          queueReferences.length !== 3) return;
      const contextReferences = [];
      visit(testAst, candidate => {
        if (candidate.type === 'Identifier' && testBindings.get(candidate) === contextKey &&
            candidate !== contextDeclarations[0].id) contextReferences.push(candidate);
      });
      const contextVmUses = contextReferences.filter(reference => reference === contextArg);
      const contextReturnUses = contextReferences.filter(reference => {
        const parent = testParents.get(reference);
        if (parent?.type !== 'ReturnStatement' || parent.argument !== reference) return false;
        let owner = testParents.get(reference);
        while (owner && !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(owner.type)) {
          owner = testParents.get(owner);
        }
        let vmOwner = testParents.get(node);
        while (vmOwner && !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(vmOwner.type)) {
          vmOwner = testParents.get(vmOwner);
        }
        return owner && owner === vmOwner;
      });
      const contextDestinationReads = contextReferences.filter(reference => {
        const parent = testParents.get(reference);
        return parent?.type === 'MemberExpression' && parent.object === reference &&
          propertyName(parent) === 'openScriptTaggerDestination';
      });
      if (contextVmUses.length !== 1 || contextReturnUses.length > 1 ||
          contextVmUses.length + contextReturnUses.length + contextDestinationReads.length !== contextReferences.length) return;
      const operationReferences = [];
      visit(testAst, candidate => {
        if (candidate.type === 'Identifier' && testBindings.get(candidate) === operationKey &&
            candidate !== operationId) operationReferences.push(candidate);
      });
      if (operationReferences.length !== 2 ||
          operationReferences.some(reference => !queueCall.arguments.includes(reference))) return;
      const vmScope = testParents.get(node);
      if (!vmScope) return;
      vmCalls.push({ adapter, operationKey, queueKey });
    });
    for (const proof of vmCalls) {
      scriptTaggerVmNativePromiseQueueBindings.add(testFile + '::' + proof.queueKey);
      addCallbackOwner(testFile + '::' + proof.operationKey,
        workerOwner.file + '::' + workerOwner.key, workerOwner);
    }
  };
  for (const [testFile, testAst] of asts) proveScriptTaggerVmAdapter(testFile, testAst);
  // Exported/global function boundaries admit callers outside the repository's
  // statically observed call graph. Preserve that unknown caller alongside
  // known local callback arguments rather than treating the local set as closed.
  const markUnknownCallbackCallers = (file, functionNode) => {
    if (!functionNode || !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(functionNode.type)) return;
    for (const parameter of functionNode.params || []) {
      if (parameter.type !== 'Identifier') continue;
      const key = bindingByFile.get(file)?.get(parameter);
      if (key) addCallbackOwner(file + '::' + key, '[unresolved-external-caller]', { unresolved: true });
    }
  };
  const markUnknownReturnedCallbackCallers = (file, exportedFunction) => {
    const returnedExpressions = [];
    const collectReturns = node => {
      if (!node || typeof node !== 'object') return;
      if (node !== exportedFunction &&
          ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
      if (node.type === 'ReturnStatement' && node.argument) {
        returnedExpressions.push(node.argument);
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'start', 'end', 'range'].includes(key)) continue;
        if (Array.isArray(value)) value.forEach(collectReturns);
        else if (value && typeof value.type === 'string') collectReturns(value);
      }
    };
    collectReturns(exportedFunction.body);
    for (const expression of returnedExpressions) {
      const owner = resolveReturnedCallbackOwner(file, expression);
      if (owner && !owner.unresolved) markUnknownCallbackCallers(owner.file, owner.node);
    }
  };
  for (const [file, ast] of asts) {
    const parents = parentByFile.get(file);
    visit(ast, node => {
      if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
        const parent = parents?.get(node);
        if (packagePublicEntrypointFiles.has(file) &&
            (parent?.type === 'ExportNamedDeclaration' || parent?.type === 'ExportDefaultDeclaration')) {
          markUnknownCallbackCallers(file, node);
          // A public factory can return a nested callback-taking function.
          // Its parameter callers are just as open-ended as the factory's
          // callers, even when this repository also shows one local invocation.
          markUnknownReturnedCallbackCallers(file, node);
        }
      }
      if (node.type === 'AssignmentExpression') {
        const right = node.right;
        const leftPath = staticMemberPath(node.left, constantsByFile.get(file), bindingByFile.get(file)) || '';
        const publishedGlobally = ['globalThis', 'window', 'self'].some(root => leftPath.startsWith(root + '.'));
        const publishedAsPackage = packagePublicEntrypointFiles.has(file) &&
          (leftPath === 'module.exports' || leftPath.startsWith('module.exports.') ||
            leftPath === 'exports' || leftPath.startsWith('exports.'));
        const exportedTarget = publishedGlobally || publishedAsPackage;
        if (!exportedTarget) return;
        if (['FunctionExpression', 'ArrowFunctionExpression'].includes(right.type)) {
          markUnknownCallbackCallers(file, right);
        } else if (right.type === 'Identifier') {
          const owner = resolveFunctionOwner(file, right);
          if (owner) markUnknownCallbackCallers(owner.file, owner.node);
        }
      }
    });
  }
  for (const [file, ast] of asts) {
    visit(ast, node => {
      if (node.type !== 'CallExpression') return;
      const target = resolveCallableOwner(file, node.callee);
      if (!target) return;
      const targetBindings = bindingByFile.get(target.file);
      for (let index = 0; index < Math.min(node.arguments.length, target.node.params.length); index++) {
        const parameter = target.node.params[index];
        if (parameter.type !== 'Identifier') continue;
        const parameterKey = targetBindings.get(parameter);
        if (!parameterKey) continue;
        const destinationSlot = target.file + '::' + parameterKey;
        const argument = node.arguments[index];
        let owner = null;
        if (argument.type === 'Identifier') owner = resolveFunctionOwner(file, argument);
        else if (argument.type === 'ArrowFunctionExpression' || argument.type === 'FunctionExpression') {
          owner = { file, key: 'function@' + argument.loc.start.line, node: argument };
        }
        if (owner) {
          addCallbackOwner(destinationSlot, owner.file + '::' + owner.key, owner);
          continue;
        }
        if (argument.type === 'Identifier') {
          let sourceKey = bindingByFile.get(file)?.get(argument);
          const aliases = functionAliasesByFile.get(file);
          const seen = new Set();
          while (sourceKey && aliases?.has(sourceKey) && !seen.has(sourceKey)) {
            seen.add(sourceKey);
            sourceKey = aliases.get(sourceKey);
          }
          const sourceSlot = sourceKey && file + '::' + sourceKey;
          if (sourceSlot && parameterSlots.has(sourceSlot)) {
            if (!callbackParameterFlows.has(destinationSlot)) callbackParameterFlows.set(destinationSlot, new Set());
            callbackParameterFlows.get(destinationSlot).add(sourceSlot);
            continue;
          }
        }
        addCallbackOwner(destinationSlot, '[unresolved-callsite]', { unresolved: true });
      }
    });
  }
  // Propagate callback identities through arbitrarily nested wrapper parameters
  // until stable. Unknown source parameters remain unknown; they are never
  // silently discarded in favor of a different, apparently unique caller.
  let callbackFlowChanged = true;
  while (callbackFlowChanged) {
    callbackFlowChanged = false;
    for (const [destinationSlot, sources] of callbackParameterFlows) {
      const destinationOwners = callbackParameterOwners.get(destinationSlot) || new Map();
      for (const sourceSlot of sources) {
        const sourceOwners = callbackParameterOwners.get(sourceSlot);
        if (!sourceOwners) {
          // A source parameter with its own incoming flow may resolve in a
          // later fixed-point pass. Only a parameter with no observed caller
          // and no further forwarding path is immediately unknown.
          if (!callbackParameterFlows.has(sourceSlot) && !destinationOwners.has('[unresolved-callsite]')) {
            destinationOwners.set('[unresolved-callsite]', { unresolved: true });
            callbackFlowChanged = true;
          }
          continue;
        }
        for (const [ownerKey, owner] of sourceOwners) {
          if (!destinationOwners.has(ownerKey)) {
            destinationOwners.set(ownerKey, owner);
            callbackFlowChanged = true;
          }
        }
      }
      if (destinationOwners.size) callbackParameterOwners.set(destinationSlot, destinationOwners);
    }
  }
  // Any remaining ownerless forwarding cycle has no statically known source.
  // Mark it uncertain, then propagate that uncertainty through the cycle.
  for (const [slot] of callbackParameterFlows) {
    if (!callbackParameterOwners.has(slot)) addCallbackOwner(slot, '[unresolved-callsite]', { unresolved: true });
  }
  let callbackUncertaintyChanged = true;
  while (callbackUncertaintyChanged) {
    callbackUncertaintyChanged = false;
    for (const [destinationSlot, sources] of callbackParameterFlows) {
      const destinationOwners = callbackParameterOwners.get(destinationSlot) || new Map();
      for (const sourceSlot of sources) {
        const sourceOwners = callbackParameterOwners.get(sourceSlot);
        if (!sourceOwners && !destinationOwners.has('[unresolved-callsite]')) {
          destinationOwners.set('[unresolved-callsite]', { unresolved: true });
          callbackUncertaintyChanged = true;
        } else if (sourceOwners?.has('[unresolved-callsite]') && !destinationOwners.has('[unresolved-callsite]')) {
          destinationOwners.set('[unresolved-callsite]', { unresolved: true });
          callbackUncertaintyChanged = true;
        }
      }
      if (destinationOwners.size) callbackParameterOwners.set(destinationSlot, destinationOwners);
    }
  }

  // Carry listener-object identities through direct helper arguments.
  // Multiple distinct incoming objects remain unresolved; no caller is chosen
  // merely because it appears first in the source.
  const listenerObjectParameterOwners = new Map();
  const listenerParameterSlots = new Set();
  const listenerParameterDefinitions = new Map();
  for (const [file, ast] of asts) {
    visit(ast, node => {
      if (!['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
      for (const parameter of node.params || []) {
        if (parameter.type !== 'Identifier') continue;
        const key = bindingByFile.get(file)?.get(parameter);
        if (key) {
          const slot = file + '::' + key;
          listenerParameterSlots.add(slot);
          listenerParameterDefinitions.set(slot, { file, functionNode: node, parameterKey: key });
        }
      }
    });
  }
  // Iterate parameter-to-parameter forwarding to a fixed point. This supports
  // helper chains in either declaration/call order without choosing among
  // conflicting callers. Every known or unknown callsite contributes evidence.
  const listenerFlowCalls = [];
  for (const [file, ast] of asts) {
    visit(ast, node => {
      if (node.type !== 'CallExpression') return;
      const target = resolveCallableOwner(file, node.callee);
      if (!target) return;
      const targetBindings = bindingByFile.get(target.file);
      for (let index = 0; index < Math.min(node.arguments.length, target.node.params.length); index++) {
        const parameter = target.node.params[index];
        if (parameter.type !== 'Identifier') continue;
        const parameterKey = targetBindings?.get(parameter);
        if (!parameterKey) continue;
        const argument = node.arguments[index];
        const targetSlot = target.file + '::' + parameterKey;
        let sourceSlot = null;
        if (argument.type === 'Identifier') {
          const sourceKey = bindingByFile.get(file)?.get(argument);
          if (sourceKey && listenerParameterSlots.has(file + '::' + sourceKey)) {
            sourceSlot = file + '::' + sourceKey;
          }
        }
        listenerFlowCalls.push({
          file, argument, targetSlot, sourceSlot,
          targetDefinition: listenerParameterDefinitions.get(targetSlot)
        });
      }
    });
  }
  const maxListenerFlowPasses = Math.max(1, listenerParameterSlots.size + 1);
  for (let pass = 0; pass < maxListenerFlowPasses; pass++) {
    const nextOwners = new Map();
    const add = (slot, key, owner) => {
      if (!nextOwners.has(slot)) nextOwners.set(slot, new Map());
      nextOwners.get(slot).set(key, owner);
    };
    for (const call of listenerFlowCalls) {
      let owner = handleEventOwner(call.file, call.argument);
      let sourceOwners = null;
      const targetReassigned = call.targetDefinition &&
        parameterIsReassigned(call.targetDefinition.file, call.targetDefinition.functionNode,
          call.targetDefinition.parameterKey);
      const sourceDefinition = call.sourceSlot && listenerParameterDefinitions.get(call.sourceSlot);
      const sourceReassigned = sourceDefinition &&
        parameterIsReassigned(sourceDefinition.file, sourceDefinition.functionNode,
          sourceDefinition.parameterKey);
      if (!owner && call.argument.type === 'Identifier') {
        const sourceKey = bindingByFile.get(call.file)?.get(call.argument);
        if (sourceKey) owner = listenerObjectOwners.get(call.file + '::' + sourceKey) || null;
      }
      if (call.sourceSlot && !sourceReassigned) sourceOwners = listenerObjectParameterOwners.get(call.sourceSlot);
      if (targetReassigned) {
        add(call.targetSlot, '[unresolved-reassigned-parameter]', { unresolved: true });
      } else if (owner) add(call.targetSlot, owner.file + '::' + owner.key, owner);
      else if (sourceOwners?.size) {
        for (const [key, value] of sourceOwners) add(call.targetSlot, key, value);
      } else {
        let argumentKey = call.argument.type === 'Identifier'
          ? bindingByFile.get(call.file)?.get(call.argument) : null;
        const aliases = functionAliasesByFile.get(call.file);
        const seenAliases = new Set();
        while (argumentKey && aliases?.has(argumentKey) && !seenAliases.has(argumentKey)) {
          seenAliases.add(argumentKey);
          argumentKey = aliases.get(argumentKey);
        }
        const callbackOwners = argumentKey
          ? callbackParameterOwners.get(call.file + '::' + argumentKey) : null;
        const knownFunctionArgument =
          ['ArrowFunctionExpression', 'FunctionExpression'].includes(call.argument.type) ||
          (call.argument.type === 'Identifier' && Boolean(resolveFunctionOwner(call.file, call.argument))) ||
          (callbackOwners?.size && [...callbackOwners.values()].every(owner => owner && !owner.unresolved));
        // Function callbacks are not listener objects. Do not create a false
        // unresolved handleEvent owner just because this separate listener
        // object pass cannot resolve a normal function argument.
        if (!knownFunctionArgument) add(call.targetSlot, '[unresolved-callsite]', { unresolved: true });
      }
    }
    const changed = JSON.stringify([...nextOwners].map(([slot, owners]) => [slot, [...owners.keys()].sort()]).sort()) !==
      JSON.stringify([...listenerObjectParameterOwners].map(([slot, owners]) => [slot, [...owners.keys()].sort()]).sort());
    listenerObjectParameterOwners.clear();
    for (const [slot, owners] of nextOwners) listenerObjectParameterOwners.set(slot, owners);
    if (!changed) break;
  }

  const promiseResolverBindings = new Set();
  const promiseHandlerBindings = new Set();
  for (const [promiseFile, promiseAst] of asts) {
    const promiseBindings = bindingByFile.get(promiseFile);
    visit(promiseAst, node => {
      if (node.type !== 'NewExpression' || node.callee.type !== 'Identifier' ||
          node.callee.name !== 'Promise' || promiseBindings?.get(node.callee)) return;
      const executor = node.arguments[0];
      if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(executor?.type)) return;
      for (const parameter of (executor.params || []).slice(0, 2)) {
        if (parameter.type !== 'Identifier') continue;
        const key = promiseBindings?.get(parameter);
        if (key) promiseResolverBindings.add(promiseFile + '::' + key);
      }
    });
  }

  // Exact manifest-worker Map names whose complete local write set is proven native-Promise-only.
  // This is populated while analyzing the worker file and consumed only by verified serialized evaluate callbacks.
  const manifestWorkerNativePromiseMapNames = new Set();
  const manifestWorkerNativePromiseBindingNames = new Set();
  const manifestWorkerNativePromiseFunctionNames = new Set();

  for (const [file, ast] of asts) {
    const constants = constantsByFile.get(file), bindings = bindingByFile.get(file);
    const sourceText = fs.readFileSync(file, 'utf8');
    const loopValues = loopValuesByFile.get(file);
    // eslint-scope does not consistently resolve script-global function
    // declarations as lexical bindings. Conservatively detect any local
    // declaration named importScripts and keep its callsites uncertain rather
    // than interpreting a same-named local function as the worker API.
    let hasLocalImportScriptsBinding = false;
    visit(ast, node => {
      if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
           node.type === 'ClassDeclaration') && node.id?.name === 'importScripts') {
        hasLocalImportScriptsBinding = true;
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.id.name === 'importScripts') hasLocalImportScriptsBinding = true;
      if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) &&
          (node.params || []).some(parameter => parameter.type === 'Identifier' && parameter.name === 'importScripts')) {
        hasLocalImportScriptsBinding = true;
      }
      if (node.type === 'ImportDeclaration' && (node.specifiers || []).some(specifier => specifier.local?.name === 'importScripts')) {
        hasLocalImportScriptsBinding = true;
      }
    });
    // Track only immutable lexical aliases of the native worker importScripts global.
    // Calls through these aliases remain unresolved: their argument provenance
    // is not promoted to a local file edge by this narrow alias recognition.
    const importScriptsAliasBindings = new Set();
    const mutableImportScriptsAliasBindings = new Set();
    if (!hasLocalImportScriptsBinding) {
      visit(ast, (node, parent) => {
        if (node.type === 'VariableDeclarator' && parent?.type === 'VariableDeclaration' &&
            node.id?.type === 'Identifier' && node.init?.type === 'Identifier' &&
            node.init.name === 'importScripts' && !bindings.get(node.init)) {
          const aliasBinding = bindings.get(node.id);
          if (aliasBinding) {
            importScriptsAliasBindings.add(aliasBinding);
            if (parent.kind !== 'const') mutableImportScriptsAliasBindings.add(aliasBinding);
          }
        }
        // Also retain a loader capability assigned after declaration. Mutable
        // aliases are never used to resolve a payload into a local file edge.
        if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' &&
            node.right?.type === 'Identifier' && node.right.name === 'importScripts' &&
            !bindings.get(node.right)) {
          const aliasBinding = bindings.get(node.left);
          if (aliasBinding) {
            importScriptsAliasBindings.add(aliasBinding);
            mutableImportScriptsAliasBindings.add(aliasBinding);
          }
        }
      });
    }
    // Propagate only immutable const aliases of an already proven native
    // importScripts capability. Fixed-point iteration supports nested aliases
    // independent of declaration order; mutable aliases stay unresolved.
    if (!hasLocalImportScriptsBinding) {
      for (let pass = 0; pass < bindings.size + 1; pass++) {
        let changed = false;
        visit(ast, (node, parent) => {
          if (node.type !== 'VariableDeclarator' || parent?.type !== 'VariableDeclaration' ||
              parent.kind !== 'const' || node.id?.type !== 'Identifier' ||
              node.init?.type !== 'Identifier') return;
          const target = bindings.get(node.id), source = bindings.get(node.init);
          if (!target || !source || !importScriptsAliasBindings.has(source) ||
              mutableImportScriptsAliasBindings.has(source) ||
              importScriptsAliasBindings.has(target)) return;
          importScriptsAliasBindings.add(target);
          changed = true;
        });
        if (!changed) break;
      }
    }
    // Identify lexical aliases of the CommonJS loader and createRequire factory.
    // Bindings are scope-aware, so locally shadowed require/module names do not
    // become loader capabilities.
    const requireFunctionBindings = new Set();
    const moduleNamespaceBindings = new Set();
    const createRequireFactoryBindings = new Set();
    const createRequireFactorySources = new Map();
    const createRequireResultBindings = new Map();
    const createRequireResultFactories = new Map();
    const createRequireBaseFile = node => {
      if (!node) return null;
      if (node.type === 'MemberExpression' && node.object.type === 'MetaProperty' &&
          node.object.meta.name === 'import' && node.object.property.name === 'meta' &&
          !node.computed && node.property.name === 'url') return file;
      const value = staticValue(node, constants, 0, bindings);
      if (typeof value !== 'string') return null;
      if (path.isAbsolute(value)) return path.resolve(value);
      if (value.startsWith('file://')) {
        try { return path.resolve(decodeURIComponent(new URL(value).pathname)); } catch { return null; }
      }
      return null;
    };
    const loaderWrapperBindings = new Set();
    const loaderWrapperBaseFiles = new Map();
    const initializedLoaderBindings = new Set();
    const isSingleArgumentRequireWrapper = fn => {
      const parameter = fn.params && fn.params.length === 1 ? fn.params[0] : null;
      if (!parameter || parameter.type !== 'Identifier') return false;
      const parameterKey = bindings.get(parameter);
      if (!parameterKey) return false;
      // Deliberately accept only a single direct forwarding expression. This
      // avoids mistaking nested callbacks or unrelated loader calls for a
      // transparent wrapper.
      const body = fn.body;
      const call = body.type === 'CallExpression' ? body :
        body.type === 'BlockStatement' && body.body.length === 1 &&
          body.body[0].type === 'ReturnStatement' ? body.body[0].argument : null;
      if (!call || call.type !== 'CallExpression' || call.arguments.length !== 1) return false;
      const callee = call.callee;
      const direct = isUnshadowedRequire(callee) ||
        (callee?.type === 'Identifier' && (requireFunctionBindings.has(bindings.get(callee)) ||
          createRequireResultBindings.has(bindings.get(callee)))) ||
        (callee?.type === 'MemberExpression' && callee.object.type === 'Identifier' &&
         callee.object.name === 'module' && !bindings.get(callee.object) &&
         (callee.computed ? staticValue(callee.property, constants, 0, bindings) : callee.property.name) === 'require');
      if (!direct || call.arguments[0]?.type !== 'Identifier') return false;
      const argument = call.arguments[0];
      const argumentKey = bindings.get(argument);
      return argumentKey ? argumentKey === parameterKey : argument.name === parameter.name;
    };
    const isUnshadowedRequire = node => node?.type === 'Identifier' &&
      node.name === 'require' && !bindings.get(node);
    const memberName = node => node?.type === 'MemberExpression'
      ? (node.computed ? staticValue(node.property, constants, 0, bindings) :
        node.property.type === 'Identifier' ? node.property.name : null) : null;
    const isNodeModuleLoad = node => node?.type === 'CallExpression' &&
      isUnshadowedRequire(node.callee) && node.arguments.length === 1 &&
      ['module', 'node:module'].includes(staticValue(node.arguments[0], constants, 0, bindings));
    const isModuleNamespaceCreateRequire = node => node?.type === 'MemberExpression' &&
      node.object.type === 'Identifier' && moduleNamespaceBindings.has(bindings.get(node.object)) &&
      memberName(node) === 'createRequire';
    const isRequireModuleCreateRequire = node => node?.type === 'MemberExpression' &&
      isNodeModuleLoad(node.object) && memberName(node) === 'createRequire';
    const isCreateRequireFactoryExpression = node =>
      (node?.type === 'Identifier' && createRequireFactoryBindings.has(bindings.get(node))) ||
      isModuleNamespaceCreateRequire(node) || isRequireModuleCreateRequire(node);
    visit(ast, node => {
      if (node.type === 'FunctionDeclaration' && node.id && isSingleArgumentRequireWrapper(node)) {
        loaderWrapperBindings.add(node.id.name);
        const wrapperBinding = bindings.get(node.id);
        if (wrapperBinding) loaderWrapperBindings.add(wrapperBinding);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.init && node.init.type === 'ArrowFunctionExpression' && isSingleArgumentRequireWrapper(node.init)) {
        loaderWrapperBindings.add(node.id.name);
        const wrapperBinding = bindings.get(node.id);
        if (wrapperBinding) loaderWrapperBindings.add(wrapperBinding);
      }
      if (node.type === 'ImportDeclaration') {
        for (const specifier of node.specifiers || []) {
          const key = bindings.get(specifier.local);
          if (key) initializedLoaderBindings.add(key);
        }
      }
      if (node.type === 'ImportDeclaration' && ['module', 'node:module'].includes(node.source.value)) {
        for (const specifier of node.specifiers || []) {
          const key = bindings.get(specifier.local);
          if (specifier.type === 'ImportNamespaceSpecifier' && key) moduleNamespaceBindings.add(key);
          if (specifier.type === 'ImportSpecifier' &&
              (specifier.imported.name || specifier.imported.value) === 'createRequire' && key) {
            createRequireFactoryBindings.add(key);
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.init) {
        if (node.id.type === 'ObjectPattern' &&
            (isNodeModuleLoad(node.init) ||
             (node.init.type === 'Identifier' && moduleNamespaceBindings.has(bindings.get(node.init))))) {
          for (const property of node.id.properties || []) {
            if (property.type !== 'Property' || memberName({ type: 'MemberExpression', object: {}, property: property.key, computed: property.computed }) !== 'createRequire') continue;
            const local = property.value?.type === 'AssignmentPattern' ? property.value.left : property.value;
            if (local?.type === 'Identifier') {
              const key = bindings.get(local);
              if (key) {
                initializedLoaderBindings.add(key);
                createRequireFactoryBindings.add(key);
                const sourceKey = node.init.type === 'Identifier' ? bindings.get(node.init) : null;
                if (sourceKey) createRequireFactorySources.set(key, sourceKey);
              }
            }
          }
          return;
        }
        if (node.id.type !== 'Identifier') return;
        const key = bindings.get(node.id);
        if (!key) return;
        initializedLoaderBindings.add(key);
        if (isNodeModuleLoad(node.init)) moduleNamespaceBindings.add(key);
        if (isUnshadowedRequire(node.init) || (node.init.type === 'MemberExpression' &&
            node.init.object.type === 'Identifier' && node.init.object.name === 'module' &&
            !bindings.get(node.init.object) &&
            memberName(node.init) === 'require')) {
          requireFunctionBindings.add(key);
        }
        if (node.init.type === 'Identifier') {
          const sourceKey = bindings.get(node.init);
          if (sourceKey && moduleNamespaceBindings.has(sourceKey)) moduleNamespaceBindings.add(key);
          if (sourceKey && requireFunctionBindings.has(sourceKey)) requireFunctionBindings.add(key);
          if (sourceKey && createRequireFactoryBindings.has(sourceKey)) {
            createRequireFactoryBindings.add(key);
            if (createRequireFactorySources.has(sourceKey)) createRequireFactorySources.set(key, createRequireFactorySources.get(sourceKey));
          }
          if (sourceKey && createRequireResultBindings.has(sourceKey)) {
            createRequireResultBindings.set(key, createRequireResultBindings.get(sourceKey));
            if (createRequireResultFactories.has(sourceKey)) createRequireResultFactories.set(key, createRequireResultFactories.get(sourceKey));
          }
        }
        if (isModuleNamespaceCreateRequire(node.init) || isRequireModuleCreateRequire(node.init)) {
          createRequireFactoryBindings.add(key);
          if (isModuleNamespaceCreateRequire(node.init)) createRequireFactorySources.set(key, bindings.get(node.init.object));
        }
        if (node.init.type === 'CallExpression' && isCreateRequireFactoryExpression(node.init.callee)) {
          createRequireResultBindings.set(key, createRequireBaseFile(node.init.arguments[0]));
          const factoryKey = node.init.callee.type === 'Identifier'
            ? bindings.get(node.init.callee)
            : node.init.callee.type === 'MemberExpression' && node.init.callee.object.type === 'Identifier'
              ? bindings.get(node.init.callee.object) : null;
          if (factoryKey) createRequireResultFactories.set(key,
            createRequireFactorySources.get(factoryKey) || factoryKey);
        }
      }
      if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left.type === 'Identifier' && node.right.type === 'Identifier') {
        const target = bindings.get(node.left), source = bindings.get(node.right);
        if (target && source && moduleNamespaceBindings.has(source)) moduleNamespaceBindings.add(target);
        if (target && source && requireFunctionBindings.has(source)) requireFunctionBindings.add(target);
        if (target && source && createRequireFactoryBindings.has(source)) {
          createRequireFactoryBindings.add(target);
          if (createRequireFactorySources.has(source)) createRequireFactorySources.set(target, createRequireFactorySources.get(source));
        }
        if (target && source && createRequireResultBindings.has(source)) {
          createRequireResultBindings.set(target, createRequireResultBindings.get(source));
          if (createRequireResultFactories.has(source)) createRequireResultFactories.set(target, createRequireResultFactories.get(source));
        }
      }
    });
    // A mutable loader alias is trustworthy only while its binding has not
    // been written after initialization. Preserve a captured alias when a
    // different binding is reassigned; invalidate only the written binding.
    const loaderAliasWrites = new Map();
    visit(ast, node => {
      if (node.type !== 'AssignmentExpression' || node.left.type !== 'Identifier') return;
      const key = bindings.get(node.left);
      if (!key) return;
      if (moduleNamespaceBindings.has(key) || requireFunctionBindings.has(key) ||
          createRequireFactoryBindings.has(key) || createRequireResultBindings.has(key)) {
        loaderAliasWrites.set(key, (loaderAliasWrites.get(key) || 0) + 1);
      }
    });
    const invalidatedLoaderBindings = new Set();
    for (const [key, writes] of loaderAliasWrites) {
      if (initializedLoaderBindings.has(key) || writes > 1) {
        invalidatedLoaderBindings.add(key);
        moduleNamespaceBindings.delete(key);
        requireFunctionBindings.delete(key);
        createRequireFactoryBindings.delete(key);
        createRequireResultBindings.delete(key);
      }
    }
    // A createRequire result is only trustworthy while the factory binding
    // that produced it remains intact. Propagate factory invalidation through
    // result aliases without invalidating independently captured results.
    let invalidatedResult = true;
    while (invalidatedResult) {
      invalidatedResult = false;
      for (const [factoryKey, namespaceKey] of createRequireFactorySources) {
        if (invalidatedLoaderBindings.has(namespaceKey) && !invalidatedLoaderBindings.has(factoryKey)) {
          invalidatedLoaderBindings.add(factoryKey);
          createRequireFactoryBindings.delete(factoryKey);
          invalidatedResult = true;
        }
      }
      for (const [resultKey, factoryKey] of createRequireResultFactories) {
        if (invalidatedLoaderBindings.has(factoryKey) && !invalidatedLoaderBindings.has(resultKey)) {
          invalidatedLoaderBindings.add(resultKey);
          createRequireResultBindings.delete(resultKey);
          invalidatedResult = true;
        }
      }
    }
    // Rebuild wrapper identities after loader aliases have been invalidated;
    // wrappers over a reassigned createRequire/require alias are not transparent.
    loaderWrapperBindings.clear();
    loaderWrapperBaseFiles.clear();
    // The first pass discovers require aliases in source order. Revisit wrappers
    // after that pass so a wrapper declared before its aliased loader is still
    // recognized, without treating shadowed identifiers as loader capabilities.
    visit(ast, node => {
      if (node.type === 'FunctionDeclaration' && node.id && isSingleArgumentRequireWrapper(node)) {
        const key = bindings.get(node.id);
        if (key) {
          loaderWrapperBindings.add(key);
          loaderWrapperBindings.add(node.id.name);
          const body = node.body.type === 'BlockStatement' ? node.body.body[0]?.argument : node.body;
          const call = body?.type === 'CallExpression' ? body : null;
          const calleeKey = call?.callee?.type === 'Identifier' ? bindings.get(call.callee) : null;
          loaderWrapperBaseFiles.set(key, createRequireResultBindings.has(calleeKey)
            ? createRequireResultBindings.get(calleeKey) : file);
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.init && node.init.type === 'ArrowFunctionExpression' && isSingleArgumentRequireWrapper(node.init)) {
        const key = bindings.get(node.id);
        if (key) {
          loaderWrapperBindings.add(key);
          const body = node.init.body.type === 'BlockStatement' ? node.init.body.body[0]?.argument : node.init.body;
          const call = body?.type === 'CallExpression' ? body : null;
          const calleeKey = call?.callee?.type === 'Identifier' ? bindings.get(call.callee) : null;
          loaderWrapperBaseFiles.set(key, createRequireResultBindings.has(calleeKey)
            ? createRequireResultBindings.get(calleeKey) : file);
        }
      }
    });
    const reassignedLoaderWrapperBindings = new Set();
    visit(ast, node => {
      let target = null;
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') target = node.left;
      if (node.type === 'UpdateExpression' && node.argument.type === 'Identifier') target = node.argument;
      if (target) {
        const key = bindings.get(target);
        if (key && loaderWrapperBindings.has(key)) reassignedLoaderWrapperBindings.add(key);
        // Some script/global references are unresolved by eslint-scope. The
        // call-site fallback is name-based, so invalidate that fallback too.
        if (loaderWrapperBindings.has(target.name)) reassignedLoaderWrapperBindings.add(target.name);
      }
    });
    for (const key of reassignedLoaderWrapperBindings) loaderWrapperBindings.delete(key);
    const imported = new Map(), scriptElementBindings = new Set(), documentNamespaceBindings = new Set(), createElementMethodBindings = new Set(), appendChildMethodBindings = new Set(), workerConstructorBindings = new Set(), sharedWorkerConstructorBindings = new Set(), serviceWorkerContainerBindings = new Set(), workletBindings = new Set();
    // Loader capabilities are valid only while their binding is immutable.
    // Pre-scan writes so later uses cannot inherit a capability from an earlier
    // initializer or from an alias that is reassigned anywhere in this scope.
    const mutableLoaderCapabilityBindings = new Set();
    visit(ast, (node, parent) => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          parent?.type === 'VariableDeclaration' && parent.kind !== 'const') {
        const key = bindings.get(node.id);
        if (key) mutableLoaderCapabilityBindings.add(key);
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        const key = bindings.get(node.left);
        if (key) mutableLoaderCapabilityBindings.add(key);
      }
      if ((node.type === 'UpdateExpression' || node.type === 'UnaryExpression' && node.operator === 'delete') &&
          node.argument?.type === 'Identifier') {
        const key = bindings.get(node.argument);
        if (key) mutableLoaderCapabilityBindings.add(key);
      }
    });
    const parents = new Map(), aliases = new Map(), computedValueBindings = new Map();
    const generatedWorkerInstanceBindings = new Set();
    const calledBindings = new Set(), constructedBindings = new Set(), callbackBindings = new Set();
    const dynamicCallableBindings = new Map(), vmNamespaceBindings = new Set(), vmMethodBindings = new Map();
    const scriptingNamespaceBindings = new Set(), scriptingLoaderMethodBindings = new Map();
    const extensionApiPathBindings = new Map();
    const proxyConstructorBindings = new Set(), reflectNamespaceBindings = new Set(), objectNamespaceBindings = new Set();
    const reflectMethodBindings = new Map(), objectMethodBindings = new Map(), proxyRevocableBindings = new Set();
    const vmMethods = new Set(['runInContext', 'runInNewContext', 'runInThisContext', 'compileFunction', 'Script', 'SourceTextModule', 'SyntheticModule']);
    const observerConstructors = new Set(['MutationObserver', 'IntersectionObserver', 'ResizeObserver', 'PerformanceObserver']);
    const observerConstructorBindings = new Set();
    // Chrome/Firefox extension APIs expose callback-style overloads across
    // many namespaces (bookmarks, identity, downloads, tabs, runtime, etc.).
    // Treat a callable final argument as an externally owned callback rather
    // than relying on a brittle method-name allowlist. For one-argument calls,
    // require an inline callable or a locally resolved function binding so
    // ordinary object/data arguments are not mistaken for callbacks.
    const memberPath = node => {
      if (!node) return '';
      if (node.type === 'Identifier') {
        const key = bindings.get(node);
        if (key && extensionApiPathBindings.has(key)) return extensionApiPathBindings.get(key);
        return key && scriptingNamespaceBindings.has(key) ? 'chrome.scripting' : node.name;
      }
      if (node.type === 'ThisExpression') return 'this';
      if (node.type === 'MemberExpression') {
        const key = node.computed ? staticValue(node.property, constants, 0, bindings) :
          node.property.type === 'Identifier' ? node.property.name : null;
        return key === null ? '' : memberPath(node.object) + '.' + key;
      }
      if (node.type === 'SequenceExpression' && node.expressions.length) return memberPath(node.expressions[node.expressions.length - 1]);
      return '';
    };
    const createObjectUrlMethodBindings = new Set();
    const blobValueBindings = new Set();
    const generatedBlobUrlBindings = new Set();
    let globalCreateObjectUrlMutated = false;
    let globalUrlConstructorMutated = false;
    let globalBlobConstructorMutated = false;
    const fileParents = parentByFile.get(file);
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target?.type === 'Identifier' && !bindings.get(target)) {
        if (target.name === 'URL') globalUrlConstructorMutated = true;
        if (target.name === 'Blob') globalBlobConstructorMutated = true;
      }
      if (target?.type === 'MemberExpression') {
        const targetPath = memberPath(target);
        let root = target;
        while (root?.type === 'MemberExpression') root = root.object;
        const globalRoot = root?.type === 'Identifier' &&
          ['window', 'globalThis', 'self'].includes(root.name) && !bindings.get(root);
        if (targetPath === 'URL.createObjectURL' &&
            root?.type === 'Identifier' && root.name === 'URL' && !bindings.get(root)) {
          globalCreateObjectUrlMutated = true;
        }
        if (globalRoot && /^(?:window|globalThis|self)\.URL$/.test(targetPath)) {
          globalUrlConstructorMutated = true;
        }
        if (globalRoot && /^(?:window|globalThis|self)\.Blob$/.test(targetPath)) {
          globalBlobConstructorMutated = true;
        }
      }
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || !node.init) return;
      const declaration = fileParents?.get(node);
      if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') return;
      const key = bindings.get(node.id);
      if (!key) return;
      if (node.init.type === 'MemberExpression' && memberPath(node.init) === 'URL.createObjectURL') {
        let root = node.init;
        while (root?.type === 'MemberExpression') root = root.object;
        if (root?.type === 'Identifier' && root.name === 'URL' && !bindings.get(root)) {
          createObjectUrlMethodBindings.add(key);
        }
      }
      if (node.init.type === 'NewExpression' && node.init.callee?.type === 'Identifier' &&
          node.init.callee.name === 'Blob' && !bindings.get(node.init.callee) && !globalBlobConstructorMutated) {
        blobValueBindings.add(key);
      }
    });
    const isBlobObjectExpression = node =>
      node?.type === 'NewExpression' && node.callee?.type === 'Identifier' &&
        node.callee.name === 'Blob' && !bindings.get(node.callee) && !globalBlobConstructorMutated ||
      node?.type === 'Identifier' && blobValueBindings.has(bindings.get(node));
    const isCreateObjectUrlCall = node => {
      if (globalCreateObjectUrlMutated || globalUrlConstructorMutated || node?.type !== 'CallExpression') return false;
      const callee = node.callee;
      if (callee?.type === 'MemberExpression' && memberPath(callee) === 'URL.createObjectURL') {
        let root = callee;
        while (root?.type === 'MemberExpression') root = root.object;
        return root?.type === 'Identifier' && root.name === 'URL' && !bindings.get(root);
      }
      return callee?.type === 'Identifier' &&
        createObjectUrlMethodBindings.has(bindings.get(callee));
    };
    const isGeneratedBlobUrlExpression = node => {
      if (globalCreateObjectUrlMutated || globalUrlConstructorMutated || globalBlobConstructorMutated) return false;
      if (node?.type === 'Identifier' && generatedBlobUrlBindings.has(bindings.get(node))) return true;
      return isCreateObjectUrlCall(node) && isBlobObjectExpression(node.arguments[0]);
    };
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
          !node.init || !isCreateObjectUrlCall(node.init) ||
          !isBlobObjectExpression(node.init.arguments[0])) return;
      const declaration = fileParents?.get(node);
      const key = bindings.get(node.id);
      if (declaration?.type === 'VariableDeclaration' && declaration.kind === 'const' && key) {
        generatedBlobUrlBindings.add(key);
      }
    });
    const runtimeMetaPath = node => {
      if (!node) return '';
      if (node.type === 'Identifier') {
        const key = bindings.get(node);
        if (key && proxyConstructorBindings.has(key)) return 'Proxy';
        if (key && reflectNamespaceBindings.has(key)) return 'Reflect';
        if (key && objectNamespaceBindings.has(key)) return 'Object';
        if (key && reflectMethodBindings.has(key)) return 'Reflect.' + reflectMethodBindings.get(key);
        if (key && objectMethodBindings.has(key)) return 'Object.' + objectMethodBindings.get(key);
        if (key && proxyRevocableBindings.has(key)) return 'Proxy.revocable';
        // A resolved lexical binding shadows the corresponding global name.
        return key ? 'local:' + node.name : node.name;
      }
      if (node.type === 'MemberExpression') {
        const property = node.computed ? staticValue(node.property, constants, 0, bindings) :
          node.property.type === 'Identifier' ? node.property.name : null;
        return property === null || property === undefined ? '' : runtimeMetaPath(node.object) + '.' + String(property);
      }
      return '';
    };
    const addMetaUncertainty = (node, kind, detail) => uncertainty.push({
      file: rel(root, file), line: node.loc.start.line, kind,
      certainty: 'unresolved-runtime-metaprogramming', expression: sourceText.slice(node.start, node.end).slice(0, 240),
      detail, affectedRoots: []
    });
    const requireVm = node => node?.type === 'CallExpression' &&
      node.callee.type === 'Identifier' && node.callee.name === 'require' &&
      ['vm', 'node:vm'].includes(node.arguments[0]?.value);
    // Custom-element lifecycle methods are invoked by the browser after a
    // registered HTMLElement subclass is defined. Treat only statically
    // registered, locally declared HTMLElement subclasses as callback roots.
    const customElementLifecycleMethods = new Set([
      'connectedCallback', 'disconnectedCallback', 'adoptedCallback', 'attributeChangedCallback'
    ]);
    const customElementClasses = new Map();
    visit(ast, node => {
      if (node.type !== 'ClassDeclaration' || !node.id || node.superClass?.type !== 'Identifier' ||
          node.superClass.name !== 'HTMLElement' || bindings.get(node.superClass)) return;
      const classKey = bindings.get(node.id);
      if (!classKey) return;
      const methods = new Map();
      for (const element of node.body.body || []) {
        if (element.type !== 'MethodDefinition' || element.computed ||
            !customElementLifecycleMethods.has(element.key?.name || element.key?.value) ||
            element.static || element.kind !== 'method') continue;
        methods.set(element.key.name || element.key.value, element.value);
      }
      if (methods.size) customElementClasses.set(classKey, methods);
    });
    // Resolve callbacks stored in static local object/array registries when
    // later passed directly as a callback (for example handlers.ready or
    // handlers[0]). Any reassignment or visible mutation invalidates the
    // registry rather than assuming the original function is still present.
    const storedCallbackOwners = new Map();
    const invalidStoredCallbackBindings = new Set();
    const globalStoredCallbackWrites = new Map();
    let globalStoredCallbackMutationUnknown = false;
    const globalCallbackRoots = new Set(['globalThis', 'window', 'self']);

    const storedCallbackOwner = (value) => {
      if (value?.type === 'Identifier') return resolveFunctionOwner(file, value);
      if (value?.type === 'ArrowFunctionExpression' || value?.type === 'FunctionExpression') {
        return { file, key: 'function@' + value.loc.start.line, node: value };
      }
      return null;
    };
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          (node.init?.type === 'ObjectExpression' || node.init?.type === 'ArrayExpression')) {
        const binding = bindings.get(node.id);
        if (!binding) return;
        const entries = node.init.type === 'ArrayExpression'
          ? node.init.elements.map((value, index) => [String(index), value])
          : node.init.properties.filter(property => property.type === 'Property' && !property.method)
            .map(property => {
              const key = property.computed ? staticValue(property.key, constants, 0, bindings)
                : property.key?.name ?? property.key?.value;
              return [key === undefined || key === null ? null : String(key), property.value];
            });
        for (const [key, value] of entries) {
          if (key === null || !value || value.type === 'SpreadElement') continue;
          const owner = storedCallbackOwner(value);
          if (owner) storedCallbackOwners.set(binding + '::' + key, owner);
        }
      }
      if (node.type === 'AssignmentExpression' &&
          node.left.type === 'MemberExpression' &&
          node.left.object.type === 'Identifier' &&
          globalCallbackRoots.has(node.left.object.name) &&
          !bindings.get(node.left.object)) {
        const property = node.left.computed
          ? staticValue(node.left.property, constants, 0, bindings)
          : node.left.property.name;
        if (property === undefined || property === null) {
          globalStoredCallbackMutationUnknown = true;
        } else {
          const key = node.left.object.name + '::' + String(property);
          const writes = globalStoredCallbackWrites.get(key) || [];
          writes.push({node, owner:storedCallbackOwner(node.right)});
          globalStoredCallbackWrites.set(key, writes);
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = node.callee.computed
          ? staticValue(node.callee.property, constants, 0, bindings)
          : node.callee.property.name;
        const root = node.callee.object;
        if (['assign', 'set'].includes(method) &&
            root?.type === 'Identifier' &&
            ['Object', 'Reflect'].includes(root.name) &&
            !bindings.get(root) &&
            node.arguments.some(argument => argument?.type === 'Identifier' &&
              globalCallbackRoots.has(argument.name) && !bindings.get(argument))) {
          globalStoredCallbackMutationUnknown = true;
        }
      }
      if (node.type === 'AssignmentExpression') {
        if (node.left.type === 'Identifier') {
          const binding = bindings.get(node.left);
          if (binding) invalidStoredCallbackBindings.add(binding);
        } else if (node.left.type === 'MemberExpression' && node.left.object.type === 'Identifier') {
          const binding = bindings.get(node.left.object);
          if (binding) invalidStoredCallbackBindings.add(binding);
        }
      }
      if (node.type === 'UpdateExpression' && node.argument.type === 'Identifier') {
        const binding = bindings.get(node.argument);
        if (binding) invalidStoredCallbackBindings.add(binding);
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier') {
        const method = node.callee.computed
          ? staticValue(node.callee.property, constants, 0, bindings)
          : node.callee.property.name;
        if (['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'delete', 'clear'].includes(method)) {
          const binding = bindings.get(node.callee.object);
          if (binding) invalidStoredCallbackBindings.add(binding);
        }
      }
    });
    for (const binding of invalidStoredCallbackBindings) {
      for (const key of storedCallbackOwners.keys()) {
        if (key.startsWith(binding + '::')) storedCallbackOwners.delete(key);
      }
    }
    // Build parent links before callback sites are visited so assignment-
    // initialized callbacks can be checked for same-block, prior assignment.
    visit(ast, (node, parent) => { if (parent) parents.set(node, parent); });
    const nearestCallbackBlock = node => {
      let current = node;
      while (current) {
        if (current.type === 'BlockStatement' || current.type === 'Program') return current;
        current = parents.get(current);
      }
      return null;
    };
    const boundCallbackOwners = new Map();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || !node.init) return;
      const targetKey = bindings.get(node.id);
      if (!targetKey) return;
      if (node.init.type === 'CallExpression' && node.init.callee.type === 'MemberExpression' &&
          node.init.callee.property.type === 'Identifier' && node.init.callee.property.name === 'bind' &&
          node.init.callee.object.type === 'Identifier') {
        const owner = resolveFunctionOwner(file, node.init.callee.object);
        if (owner) boundCallbackOwners.set(targetKey, owner);
        else boundCallbackOwners.delete(targetKey);
      } else if (node.init.type === 'Identifier') {
        const sourceKey = bindings.get(node.init);
        if (sourceKey && boundCallbackOwners.has(sourceKey)) boundCallbackOwners.set(targetKey, boundCallbackOwners.get(sourceKey));
        else boundCallbackOwners.delete(targetKey);
      } else boundCallbackOwners.delete(targetKey);
    });
    // Track only locally proven native Promise values. Seeds must be direct,
    // unshadowed Promise factories; aliases and reassigned chains are admitted
    // only while every observed write preserves native Promise identity.
    const nativeMapIntrinsicsSafe = !mutatedNativeMapIntrinsicFiles.has(file) &&
      (!contentScriptFilesForMapIntrinsics.has(file) || !contentScriptMapIntrinsicsMutated);
    const promiseQueueFallbackMapCandidates = new Set();
    const promiseQueueFallbackMapFamilies = [];
    const promiseQueueMapParents = parentByFile.get(file);
    visit(ast, node => {
      if (!nativeMapIntrinsicsSafe || node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'NewExpression' || node.init.callee?.type !== 'Identifier' ||
          !(node.init.callee.name === 'Map' && !bindings.get(node.init.callee)) &&
            !nativeMapConstructorAliasesByFile.get(file)?.has(bindings.get(node.init.callee)) ||
          (node.init.arguments.length > 1 ||
          (node.init.arguments.length === 1 &&
            (node.init.arguments[0]?.type !== 'ArrayExpression' ||
              node.init.arguments[0].elements.some(entry =>
                entry?.type !== 'ArrayExpression' || entry.elements.length !== 2 ||
                entry.elements.some(value => value?.type === 'SpreadElement')))))) return;
      const key = bindings.get(node.id), declaration = promiseQueueMapParents?.get(node);
      if (!key || declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const' ||
          (assignedFunctionWrites.get(file + '::' + key) || []).length) return;
      // Include immutable const aliases, but only when every alias use stays
      // within this Map's bounded get/set/delete protocol. Returning, passing,
      // destructuring, or mutating an alias makes the Map escape and disables
      // fallback-Promise inference for the whole alias family.
      const mapAliasKeys = new Set([key]);
      let aliasesChanged = true;
      while (aliasesChanged) {
        aliasesChanged = false;
        visit(ast, aliasNode => {
          const aliasParent = promiseQueueMapParents?.get(aliasNode);
          if (aliasNode.type !== 'VariableDeclarator' || aliasNode.id?.type !== 'Identifier' ||
              aliasNode.init?.type !== 'Identifier' || aliasParent?.type !== 'VariableDeclaration' ||
              aliasParent.kind !== 'const') return;
          const sourceKey = bindings.get(aliasNode.init), targetKey = bindings.get(aliasNode.id);
          if (!mapAliasKeys.has(sourceKey) || !targetKey || mapAliasKeys.has(targetKey)) return;
          mapAliasKeys.add(targetKey);
          aliasesChanged = true;
        });
      }
      let safeShape = true;
      const initialEntries = node.init.arguments[0]?.elements || [];
      if (initialEntries.some(entry => entry?.type !== 'ArrayExpression' ||
          entry.elements.length !== 2 ||
          entry.elements.some(value => value?.type === 'SpreadElement'))) safeShape = false;
      visit(ast, use => {
        if (use.type === 'AssignmentExpression' && use.left?.type === 'Identifier' &&
            mapAliasKeys.has(bindings.get(use.left))) safeShape = false;
        if (use.type === 'UpdateExpression' && use.argument?.type === 'Identifier' &&
            mapAliasKeys.has(bindings.get(use.argument))) safeShape = false;
      });
      visit(ast, use => {
        if (!safeShape || use.type !== 'Identifier' || !mapAliasKeys.has(bindings.get(use))) return;
        const parent = promiseQueueMapParents?.get(use);
        if (parent?.type === 'VariableDeclarator' && parent.id === use) return;
        if (parent?.type === 'VariableDeclarator' && parent.init === use &&
            parent.id?.type === 'Identifier' &&
            mapAliasKeys.has(bindings.get(parent.id))) return;
        const member = parent?.type === 'MemberExpression' && parent.object === use && !parent.computed ? parent : null;
        const call = member && promiseQueueMapParents?.get(member)?.type === 'CallExpression' &&
          promiseQueueMapParents.get(member).callee === member ? promiseQueueMapParents.get(member) : null;
        const method = member?.property?.name;
        if (!call || !['get', 'set', 'delete', 'has'].includes(method) ||
            (method === 'set' && (call.arguments.length !== 2 ||
              call.arguments.some(argument => argument?.type === 'SpreadElement')))) safeShape = false;
      });
      if (safeShape) {
        for (const aliasKey of mapAliasKeys) promiseQueueFallbackMapCandidates.add(aliasKey);
        promiseQueueFallbackMapFamilies.push({ keys: new Set(mapAliasKeys), initializer: node.init });
      }
    });
    const nativePromiseBindings = new Set();
    for (const key of crossScriptInitializerPromiseParameters.get(file) || []) nativePromiseBindings.add(key);
    // A direct const Promise constructor result is a native Promise only while
    // the binding remains an unaliased receiver for its native settlement
    // methods. This bounded local proof supports Promise adapters that forward
    // explicit callbacks without accepting arbitrary thenables or escaped
    // Promise instances.
    if (nativePromiseIntrinsicsSafeForFile(file)) {
      const localPromiseParents = parentByFile.get(file);
      const localPromiseCandidates = [];
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
            node.init?.type !== 'NewExpression' || node.init.callee?.type !== 'Identifier' ||
            node.init.callee.name !== 'Promise' || bindings.get(node.init.callee) ||
            localPromiseParents?.get(node)?.kind !== 'const') return;
        const key = bindings.get(node.id);
        if (key) localPromiseCandidates.push(key);
      });
      for (const key of localPromiseCandidates) {
        let stableReceiverOnly = true;
        visit(ast, use => {
          if (use.type !== 'Identifier' || bindings.get(use) !== key) return;
          const parent = localPromiseParents?.get(use);
          if (parent?.type === 'VariableDeclarator' && parent.id === use) return;
          const method = parent?.type === 'MemberExpression' && parent.object === use &&
            !parent.computed ? parent.property?.name : null;
          const call = parent && localPromiseParents?.get(parent);
          if (['then', 'catch', 'finally'].includes(method) &&
              call?.type === 'CallExpression' && call.callee === parent) return;
          stableReceiverOnly = false;
        });
        if (stableReceiverOnly) nativePromiseBindings.add(key);
      }
    }
    // Carry a proven cross-script initializer Promise through a nested helper
    // only when the helper is lexically inside the initializer, has one direct
    // callsite (including immutable const aliases), and its function binding
    // does not escape or mutate. This deliberately does not generalize to
    // callbacks, returned helpers, computed calls, or multiple callers.
    const localFunctionAliases = functionAliasesByFile.get(file) || new Map();
    const localFunctionParents = parentByFile.get(file);
    const resolveLocalFunctionAlias = initialKey => {
      let key = initialKey;
      const seen = new Set();
      while (key && localFunctionAliases.has(key) && !seen.has(key)) {
        seen.add(key);
        if ((assignedFunctionWrites.get(file + '::' + key) || []).length) return null;
        key = localFunctionAliases.get(key);
      }
      return seen.has(key) ? null : key;
    };
    const isNestedInFunction = (node, ownerNode) => {
      let current = localFunctionParents?.get(node);
      while (current) {
        if (current === ownerNode) return true;
        current = localFunctionParents?.get(current);
      }
      return false;
    };
    const hasOnlyLocalFunctionUses = functionKey => {
      const family = new Set([functionKey]);
      for (const aliasKey of localFunctionAliases.keys()) {
        if (resolveLocalFunctionAlias(aliasKey) === functionKey) family.add(aliasKey);
      }
      let safe = true;
      visit(ast, node => {
        if (node.type !== 'Identifier' || !family.has(bindings.get(node))) return;
        const parent = localFunctionParents?.get(node);
        const key = bindings.get(node);
        if (key === functionKey && functionDefs.get(file + '::' + functionKey)?.node?.id === node) return;
        if (parent?.type === 'VariableDeclarator' && parent.id === node &&
            localFunctionAliases.has(key) && localFunctionParents?.get(parent)?.kind === 'const') return;
        if (parent?.type === 'VariableDeclarator' && parent.init === node &&
            parent.id?.type === 'Identifier' && localFunctionAliases.get(bindings.get(parent.id)) === key &&
            localFunctionParents?.get(parent)?.kind === 'const') return;
        if (parent?.type === 'CallExpression' && parent.callee === node) return;
        safe = false;
      });
      return safe;
    };
    const parameterCarriesNativePromise = parameter => {
      if (!parameter) return false;
      if (parameter.type === 'Identifier') return nativePromiseBindings.has(bindings.get(parameter));
      if (parameter.type === 'AssignmentPattern') return parameterCarriesNativePromise(parameter.left);
      if (parameter.type === 'RestElement') return parameterCarriesNativePromise(parameter.argument);
      if (parameter.type === 'ArrayPattern') return parameter.elements.some(parameterCarriesNativePromise);
      if (parameter.type === 'ObjectPattern') return parameter.properties.some(property =>
        property?.type === 'RestElement' ? parameterCarriesNativePromise(property.argument) :
          property?.type === 'Property' && parameterCarriesNativePromise(property.value));
      return false;
    };
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      const provenParameterOwners = [];
      for (const [identity, candidate] of functionDefs) {
        if (!identity.startsWith(file + '::')) continue;
        const ownerKey = identity.slice(file.length + 2);
        if ((candidate.node?.params || []).some(parameterCarriesNativePromise)) {
          provenParameterOwners.push({ ownerKey, candidate });
        }
      }
      for (const owner of provenParameterOwners) {
        for (const [identity, helper] of functionDefs) {
          if (!identity.startsWith(file + '::') || helper === owner.candidate ||
              !isNestedInFunction(helper.node, owner.candidate.node)) continue;
          const helperKey = identity.slice(file.length + 2);
          const helperName = helper.node?.id?.name || '';
          if ((assignedFunctionWrites.get(file + '::' + helperKey) || []).length ||
              (helperName && assignedFunctionWriteNames.has(file + '::' + helperName)) ||
              !hasOnlyLocalFunctionUses(helperKey)) continue;
          const calls = [];
          visit(ast, node => {
            if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier') return;
            if (resolveLocalFunctionAlias(bindings.get(node.callee)) === helperKey) calls.push(node);
          });
          if (calls.length !== 1 || !isNestedInFunction(calls[0], owner.candidate.node) ||
              calls[0].arguments.some(argument => argument?.type === 'SpreadElement')) continue;
          for (let index = 0; index < (helper.node.params || []).length; index++) {
            const parameter = helper.node.params[index], argument = calls[0].arguments[index];
            if (parameter?.type !== 'Identifier' || argument?.type !== 'Identifier') continue;
            const parameterKey = bindings.get(parameter), argumentKey = bindings.get(argument);
            if (!parameterKey || !nativePromiseBindings.has(argumentKey)) continue;
            let reassigned = false;
            visit(ast, node => {
              const target = node.type === 'AssignmentExpression' ? node.left :
                node.type === 'UpdateExpression' ? node.argument : null;
              if (target?.type === 'Identifier' && bindings.get(target) === parameterKey) reassigned = true;
            });
            if (!reassigned && !nativePromiseBindings.has(parameterKey)) {
              nativePromiseBindings.add(parameterKey);
              changed = true;
            }
          }
        }
      }
      if (!changed) break;
    }
    const chromePromiseApiArity = new Map([
      ['chrome.tabs.query', {min:1, max:1}],
      ['chrome.permissions.request', {min:1, max:1}],
      ['chrome.permissions.contains', {min:1, max:1}],
      ['chrome.tabs.remove', {min:1, max:1}],
      ['chrome.tabs.get', {min:1, max:1}],
      ['chrome.tabs.create', {min:1, max:1}],
      ['chrome.tabs.update', {min:2, max:2}],
      ['chrome.windows.update', {min:2, max:2}],
      ['chrome.windows.remove', {min:1, max:1}],
      ['chrome.scripting.executeScript', {min:1, max:1}],
      ['chrome.scripting.registerContentScripts', {min:1, max:1}],
      ['chrome.scripting.getRegisteredContentScripts', {min:0, max:1}],
      ['chrome.windows.getLastFocused', {min:0, max:1}],
      ['chrome.storage.local.get', {min:0, max:1}],
      ['chrome.storage.local.set', {min:1, max:1}],
      ['chrome.storage.local.remove', {min:1, max:1}],
      ['chrome.storage.local.clear', {min:0, max:0}],
      ['chrome.alarms.clear', {min:0, max:1}],
      ['chrome.scripting.unregisterContentScripts', {min:0, max:1}],
      ['chrome.runtime.sendMessage', {min:1, max:2}]
    ]);
    const browserPromiseApiArity = new Map([
      ['navigator.clipboard.writeText', {min:1, max:1}]
    ]);
    const mutatedBrowserPromiseApis = new Set();
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target?.type === 'MemberExpression') {
        const path = memberPath(target);
        if (browserPromiseApiArity.has(path)) mutatedBrowserPromiseApis.add(path);
      }
    });
    const isNativeBrowserPromiseApi = expression => {
      if (expression?.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression') return false;
      let root = expression.callee;
      while (root?.type === 'MemberExpression') {
        if (root.computed) return false;
        root = root.object;
      }
      if (root?.type !== 'Identifier' || root.name !== 'navigator' || bindings.get(root)) return false;
      const path = memberPath(expression.callee);
      const arity = browserPromiseApiArity.get(path);
      const hasCallbackArgument = expression.arguments.some(argument =>
        ['ArrowFunctionExpression', 'FunctionExpression'].includes(argument?.type) ||
        (argument?.type === 'Identifier' && Boolean(resolveFunctionOwner(file, argument))));
      return Boolean(arity && !mutatedBrowserPromiseApis.has(path) && !hasCallbackArgument &&
        expression.arguments.length >= arity.min && expression.arguments.length <= arity.max);
    };
    // A function supplied as chrome.scripting.executeScript({func}) runs
    // in the target tab's isolated world, not in the extension service worker
    // that called executeScript. Keep API mutation invalidation realm-scoped.
    const injectedScriptFunctionForNode = candidate => {
      const parents = parentByFile.get(file);
      let current = candidate;
      while (current) {
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(current.type)) {
          const property = parents?.get(current);
          const keyName = property?.key?.name ?? property?.key?.value;
          const object = property && parents?.get(property);
          const call = object && parents?.get(object);
          if (property?.type === 'Property' && property.value === current &&
              !property.computed && keyName === 'func' &&
              call?.type === 'CallExpression' && call.arguments.includes(object) &&
              staticMemberPath(call.callee, constants, bindings) === 'chrome.scripting.executeScript') {
            return current;
          }
        }
        current = parents?.get(current);
      }
      return null;
    };
    // A Playwright test's built-in BrowserContext is test-scoped. Mutations
    // in another test therefore do not taint this test's extension worker.
    const promiseApiTestBindings = new Set();
    visit(ast, node => {
      if (node.type === 'ImportDeclaration' &&
          (node.source?.value === './fixtures' || node.source?.value === '@playwright/test')) {
        for (const specifier of node.specifiers || []) {
          if (specifier.type === 'ImportSpecifier' && specifier.imported?.name === 'test') {
            const key = bindings.get(specifier.local);
            if (key && !(assignedFunctionWrites.get(file + '::' + key) || []).length) {
              promiseApiTestBindings.add(key);
            }
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' &&
          node.init?.type === 'CallExpression' && node.init.callee?.type === 'Identifier' &&
          node.init.callee.name === 'require' && !bindings.get(node.init.callee) &&
          (node.init.arguments[0]?.value === './fixtures' ||
            node.init.arguments[0]?.value === '@playwright/test')) {
        for (const property of node.id.properties || []) {
          if (property.type === 'Property' && !property.computed &&
              property.key?.name === 'test' && property.value?.type === 'Identifier') {
            const key = bindings.get(property.value);
            if (key && !(assignedFunctionWrites.get(file + '::' + key) || []).length) {
              promiseApiTestBindings.add(key);
            }
          }
        }
      }
    });
    const playwrightTestCallbackScopeForNode = candidate => {
      if (!rel(root, file).startsWith('tests/browser/') || !file.endsWith('.spec.js')) return null;
      const parents = parentByFile.get(file);
      let current = candidate;
      while (current) {
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(current.type)) {
          const call = parents?.get(current);
          if (call?.type === 'CallExpression' && call.arguments[1] === current &&
              call.callee?.type === 'Identifier' &&
              promiseApiTestBindings.has(bindings.get(call.callee))) return current;
        }
        current = parents?.get(current);
      }
      return null;
    };
    const chromePromiseApiScopeForNode = candidate =>
      injectedScriptFunctionForNode(candidate) || playwrightTestCallbackScopeForNode(candidate);
    const mutatedChromePromiseApiWrites = new Map();
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target?.type !== 'MemberExpression') return;
      const apiPath = memberPath(target);
      if (!chromePromiseApiArity.has(apiPath)) return;
      if (!mutatedChromePromiseApiWrites.has(apiPath)) mutatedChromePromiseApiWrites.set(apiPath, []);
      mutatedChromePromiseApiWrites.get(apiPath).push({
        node,
        scope: chromePromiseApiScopeForNode(node)
      });
    });
    const chromePromiseApiMutationAffectsScope = (write, scope) =>
      write.scope === null || (scope !== null && write.scope === scope);
    const chromePromiseApiMutatedAt = (apiPath, expression) => {
      const scope = chromePromiseApiScopeForNode(expression);
      return (mutatedChromePromiseApiWrites.get(apiPath) || []).some(write =>
        chromePromiseApiMutationAffectsScope(write, scope));
    };
    const chromePromiseApiMutatedBefore = (apiPath, node) => {
      const scope = chromePromiseApiScopeForNode(node);
      return (mutatedChromePromiseApiWrites.get(apiPath) || []).some(write =>
        chromePromiseApiMutationAffectsScope(write, scope) && write.node.start < node.start);
    };
    // A bound Chrome API method retains the native API function and receiver.
    // Accept only an immutable, non-escaping const alias with the exact original
    // receiver, an unshadowed Chrome root, an unmodified API path, and an
    // unchanged Function.prototype.bind intrinsic.
    const functionBindIsUnsafe = (() => {
      let unsafe = false;
      visit(ast, node => {
        if (node.type === 'Identifier' && node.name === 'Function' && !bindings.get(node)) {
          unsafe = true;
          return;
        }
        const target = node.type === 'AssignmentExpression' ? node.left :
          node.type === 'UpdateExpression' ? node.argument :
          node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
        const targetPath = target && staticMemberPath(target, constants, bindings);
        if (targetPath && (
          targetPath === 'Function.prototype' || targetPath.startsWith('Function.prototype.') ||
          targetPath === 'globalThis.Function' || targetPath.startsWith('globalThis.Function.') ||
          targetPath === 'window.Function' || targetPath.startsWith('window.Function.') ||
          targetPath === 'self.Function' || targetPath.startsWith('self.Function.')
        )) unsafe = true;
        if (node.type === 'CallExpression') {
          const calleePath = staticMemberPath(node.callee, constants, bindings);
          const firstPath = staticMemberPath(node.arguments[0], constants, bindings);
          if (['Object.defineProperty', 'Object.defineProperties', 'Object.assign',
               'Object.setPrototypeOf', 'Reflect.set', 'Reflect.defineProperty'].includes(calleePath) &&
              (firstPath === 'Function.prototype' || firstPath?.startsWith('Function.prototype.') ||
               firstPath === 'globalThis.Function' || firstPath?.startsWith('globalThis.Function.') ||
               firstPath === 'window.Function' || firstPath?.startsWith('window.Function.') ||
               firstPath === 'self.Function' || firstPath?.startsWith('self.Function.'))) unsafe = true;
        }
      });
      return unsafe;
    })();
    const boundChromePromiseApiBindings = new Map();
    if (!functionBindIsUnsafe) {
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
            node.init?.type !== 'CallExpression' || node.init.callee?.type !== 'MemberExpression' ||
            node.init.callee.computed || node.init.callee.property?.name !== 'bind' ||
            node.init.arguments.length !== 1 || node.init.arguments[0]?.type === 'SpreadElement' ||
            parentByFile.get(file)?.get(node)?.kind !== 'const') return;
        const boundMethod = node.init.callee.object;
        if (boundMethod?.type !== 'MemberExpression' || boundMethod.computed) return;
        const apiPath = memberPath(boundMethod);
        const arity = chromePromiseApiArity.get(apiPath);
        if (!arity || chromePromiseApiMutatedBefore(apiPath, node) ||
            memberPath(node.init.arguments[0]) !== memberPath(boundMethod.object)) return;
        let root = boundMethod;
        while (root?.type === 'MemberExpression') root = root.object;
        if (root?.type !== 'Identifier' || root.name !== 'chrome' || bindings.get(root)) return;
        const key = bindings.get(node.id);
        if (!key || (assignedFunctionWrites.get(file + '::' + key) || []).length ||
            assignedFunctionWriteNames.has(file + '::' + node.id.name)) return;
        const isExactApiRestoreClosureUse = identifier => {
          const parents = parentByFile.get(file);
          const restore = parents?.get(identifier);
          if (restore?.type !== 'AssignmentExpression' || restore.right !== identifier ||
              staticMemberPath(restore.left, constants, bindings) !== apiPath) return false;
          let owner = parents.get(restore);
          while (owner && !['ArrowFunctionExpression', 'FunctionExpression'].includes(owner.type)) {
            owner = parents.get(owner);
          }
          if (!owner || owner.params?.length !== 0 || owner.body?.type !== 'BlockStatement' ||
              owner.body.body.length !== 1) return false;
          const publisher = parents.get(owner);
          if (publisher?.type !== 'AssignmentExpression' || publisher.right !== owner ||
              staticMemberPath(publisher.left, constants, bindings) !== 'globalThis.__blbRestoreSettingsGet' ||
              publisher.left?.object?.type !== 'Identifier' ||
              publisher.left.object.name !== 'globalThis' || bindings.get(publisher.left.object)) return false;
          const statement = owner.body.body[0];
          const restoreExpression = statement?.type === 'ExpressionStatement' ? statement.expression : null;
          return restoreExpression?.type === 'AssignmentExpression' &&
            restoreExpression.operator === '=' &&
            staticMemberPath(restoreExpression.left, constants, bindings) === apiPath &&
            restoreExpression.right?.type === 'Identifier' &&
            bindings.get(restoreExpression.right) === key;
        };
        let safeUses = true;
        visit(ast, identifier => {
          if (identifier.type !== 'Identifier' || bindings.get(identifier) !== key ||
              identifier === node.id) return;
          const parent = parentByFile.get(file)?.get(identifier);
          if (parent?.type === 'CallExpression' && parent.callee === identifier) return;
          if (isExactApiRestoreClosureUse(identifier)) return;
          safeUses = false;
        });
        if (safeUses) boundChromePromiseApiBindings.set(key, { path: apiPath, arity });
      });
    }
    const mutatedPlaywrightEvaluate = new Set();
    const mutatedPlaywrightMethods = new Set();
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target?.type === 'MemberExpression' &&
          target.object?.type === 'Identifier' &&
          ['extensionWorker', 'page'].includes(target.object.name)) {
        const receiverKey = bindings.get(target.object);
        if (target.computed) {
          mutatedPlaywrightMethods.add(file + '::' + receiverKey + '::*');
        } else if (target.property?.name) {
          mutatedPlaywrightMethods.add(file + '::' + receiverKey + '::' + target.property.name);
        }
        if (!target.computed && target.property?.name === 'evaluate') {
          mutatedPlaywrightEvaluate.add(file + '::' + target.object.name);
        }
      }
    });
    // Treat extensionWorker as the concrete shared Playwright fixture, not
    // an arbitrary same-named object. Verify the fixture's service-worker
    // acquisition/yield contract and require specs to import that fixture.
    const hasVerifiedPlaywrightBaseTest = (() => {
      const fixturePath = path.join(root, 'tests', 'browser', 'fixtures.js');
      const fixtureAst = asts.get(fixturePath);
      if (!fixtureAst) return false;
      const fixtureBindings = bindingByFile.get(fixturePath);
      let verified = false;
      visit(fixtureAst, node => {
        if (node.type !== 'VariableDeclarator' || node.id?.type !== 'ObjectPattern' ||
            node.init?.type !== 'CallExpression' || node.init.callee?.type !== 'Identifier' ||
            node.init.callee.name !== 'require' || fixtureBindings?.get(node.init.callee) ||
            node.init.arguments[0]?.type !== 'Literal' ||
            node.init.arguments[0].value !== '@playwright/test') return;
        verified = (node.id.properties || []).some(property =>
          property.type === 'Property' && !property.computed &&
          property.key?.name === 'test' && property.value?.type === 'Identifier' &&
          property.value.name === 'base');
      });
      return verified;
    })();
    const hasVerifiedExtensionWorkerFixture = (() => {
      const fixtureAst = asts.get(path.join(root, 'tests', 'browser', 'fixtures.js'));
      if (!fixtureAst) return false;
      let verified = false;
      visit(fixtureAst, declaration => {
        if (verified || declaration.type !== 'VariableDeclarator' ||
            declaration.id?.type !== 'Identifier' || declaration.id.name !== 'test' ||
            declaration.init?.type !== 'CallExpression' ||
            declaration.init.callee?.type !== 'MemberExpression' ||
            declaration.init.callee.object?.name !== 'base' ||
            declaration.init.callee.property?.name !== 'extend' ||
            declaration.init.arguments[0]?.type !== 'ObjectExpression') return;
        const fixture = declaration.init.arguments[0].properties.find(property =>
          property.type === 'Property' && !property.computed &&
          property.key?.type === 'Identifier' && property.key.name === 'extensionWorker');
        if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(fixture?.value?.type)) return;
        let readsServiceWorkers = false, waitsForServiceWorker = false, yieldsWorker = false;
        visit(fixture.value.body, node => {
          if (node.type !== 'CallExpression') return;
          if (node.callee?.type === 'MemberExpression' &&
              node.callee.object?.type === 'Identifier' && node.callee.object.name === 'context') {
            if (node.callee.property?.name === 'serviceWorkers' && node.arguments.length === 0) readsServiceWorkers = true;
            if (node.callee.property?.name === 'waitForEvent' &&
                node.arguments[0]?.type === 'Literal' && node.arguments[0].value === 'serviceworker') waitsForServiceWorker = true;
          }
          if (node.callee?.type === 'Identifier' && node.callee.name === 'use' &&
              node.arguments[0]?.type === 'Identifier' && node.arguments[0].name === 'worker') yieldsWorker = true;
        });
        verified = readsServiceWorkers && waitsForServiceWorker && yieldsWorker;
      });
      return verified;
    })();
    const hasVerifiedExtensionStorageFixture = (() => {
      if (!hasVerifiedPlaywrightBaseTest) return false;
      const fixturePath = path.join(root, 'tests', 'browser', 'fixtures.js');
      const fixtureAst = asts.get(fixturePath);
      if (!fixtureAst) return false;
      const fixtureBindings = bindingByFile.get(fixturePath);
      let verified = false;
      visit(fixtureAst, declaration => {
        if (verified || declaration.type !== 'VariableDeclarator' ||
            declaration.id?.type !== 'Identifier' || declaration.id.name !== 'test' ||
            declaration.init?.type !== 'CallExpression' ||
            declaration.init.callee?.type !== 'MemberExpression' ||
            declaration.init.callee.object?.name !== 'base' ||
            declaration.init.callee.property?.name !== 'extend' ||
            declaration.init.arguments[0]?.type !== 'ObjectExpression') return;
        const testKey = fixtureBindings?.get(declaration.id);
        if (!testKey || (assignedFunctionWrites.get(fixturePath + '::' + testKey) || []).length) return;
        const fixture = declaration.init.arguments[0].properties.find(property =>
          property.type === 'Property' && !property.computed &&
          property.key?.type === 'Identifier' && property.key.name === 'extensionStorage');
        const owner = fixture?.value;
        if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(owner?.type) ||
            owner.params?.[0]?.type !== 'ObjectPattern' || owner.params?.[1]?.type !== 'Identifier') return;
        const workerProperty = owner.params[0].properties.find(property =>
          property.type === 'Property' && !property.computed &&
          property.key?.name === 'extensionWorker' && property.value?.type === 'Identifier');
        const workerKey = workerProperty && fixtureBindings?.get(workerProperty.value);
        const useKey = fixtureBindings?.get(owner.params[1]);
        if (!workerKey || !useKey) return;
        let yieldedObject = null, useCalls = 0;
        visit(owner.body, node => {
          if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier' ||
              fixtureBindings?.get(node.callee) !== useKey) return;
          useCalls++;
          if (node.arguments.length === 1 && node.arguments[0]?.type === 'ObjectExpression') {
            yieldedObject = node.arguments[0];
          }
        });
        if (useCalls !== 1 || !yieldedObject || yieldedObject.properties.length !== 2) return;
        const methods = new Map();
        for (const property of yieldedObject.properties) {
          if (property.type !== 'Property' || property.computed || property.kind !== 'init' ||
              !['set', 'clear'].includes(property.key?.name) ||
              property.value?.type !== 'ArrowFunctionExpression' || property.value.async !== true ||
              property.value.body?.type !== 'CallExpression' ||
              property.value.body.callee?.type !== 'MemberExpression' ||
              property.value.body.callee.computed ||
              property.value.body.callee.property?.name !== 'evaluate' ||
              property.value.body.callee.object?.type !== 'Identifier' ||
              fixtureBindings?.get(property.value.body.callee.object) !== workerKey) return;
          if (property.key.name === 'set' && (property.value.params.length !== 1 ||
              property.value.params[0]?.type !== 'Identifier')) return;
          if (property.key.name === 'clear' && property.value.params.length !== 0) return;
          methods.set(property.key.name, true);
        }
        verified = methods.has('set') && methods.has('clear');
      });
      return verified;
    })();
    const importedBrowserTestBindings = new Set();
    const importedPlaywrightBaseBindings = new Set();
    const importedBrowserTypeBindings = new Set();
    // In script-style Playwright specs, eslint-scope may leave a Program-level
    // function declaration named require unresolved at callsites. Reject
    // CommonJS base imports throughout such a file rather than treating that
    // shadowed function as Node's module loader.
    let hasLocalRequireBinding = false;
    visit(ast, node => {
      if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
           node.type === 'ClassDeclaration') && node.id?.name === 'require') {
        hasLocalRequireBinding = true;
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          node.id.name === 'require') hasLocalRequireBinding = true;
      if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) &&
          (node.params || []).some(parameter => parameter.type === 'Identifier' && parameter.name === 'require')) {
        hasLocalRequireBinding = true;
      }
    });
    visit(ast, node => {
      if (node.type === 'ImportDeclaration' && node.source?.value === '@playwright/test') {
        for (const specifier of node.specifiers || []) {
          if (specifier.type !== 'ImportSpecifier') continue;
          const key = bindings.get(specifier.local);
          if (specifier.imported?.name === 'test' && key &&
              !(assignedFunctionWrites.get(file + '::' + key) || []).length) {
            importedPlaywrightBaseBindings.add(key);
          }
          if (specifier.imported?.name === 'chromium' && key &&
              !(assignedFunctionWrites.get(file + '::' + key) || []).length) importedBrowserTypeBindings.add(key);
        }
      }
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' &&
          node.init?.type === 'CallExpression' && node.init.callee?.type === 'Identifier' &&
          node.init.callee.name === 'require' && !hasLocalRequireBinding &&
          !bindings.get(node.init.callee) &&
          node.init.arguments[0]?.type === 'Literal' && node.init.arguments[0].value === '@playwright/test' &&
          parentByFile.get(file)?.get(node)?.kind === 'const') {
        for (const property of node.id.properties || []) {
          if (property.type !== 'Property' || property.computed || property.value?.type !== 'Identifier') continue;
          const key = bindings.get(property.value);
          if (property.key?.name === 'test' && key &&
              !(assignedFunctionWrites.get(file + '::' + key) || []).length) {
            importedPlaywrightBaseBindings.add(key);
          }
          if (property.key?.name === 'chromium' && key &&
              !(assignedFunctionWrites.get(file + '::' + key) || []).length) importedBrowserTypeBindings.add(key);
        }
      }
    });
    const verifiedLocalPlaywrightTestBindings = new Set();
    const localPlaywrightFixtureInfoByTest = new Map();
    for (const key of importedPlaywrightBaseBindings) importedBrowserTestBindings.add(key);
    const fixtureFunctionValue = property => property?.type === 'Property' &&
      property.kind === 'init' && !property.computed &&
      ['ArrowFunctionExpression', 'FunctionExpression'].includes(property.value?.type)
      ? property.value : null;
    const verifyLocalFixtureYield = (fixtureFunction, fixtureName, fixtureOverrides, fixtureTypes) => {
      if (!fixtureFunction || fixtureFunction.params?.[0]?.type !== 'ObjectPattern' ||
          fixtureFunction.params?.[1]?.type !== 'Identifier') return null;
      const useKey = bindings.get(fixtureFunction.params[1]);
      if (!useKey) return null;
      let dependencyKey = null;
      if (fixtureName === 'page') {
        const dependency = fixtureFunction.params[0].properties.find(property =>
          property.type === 'Property' && !property.computed && property.key?.name === 'context' &&
          property.value?.type === 'Identifier');
        dependencyKey = dependency && bindings.get(dependency.value);
        if (!dependencyKey) return null;
        if (fixtureOverrides.has('context') && fixtureTypes.get('context') !== 'BrowserContext') return null;
      }
      const candidates = [];
      let useCalls = 0;
      visit(fixtureFunction.body, candidate => {
        if (candidate.type === 'CallExpression' && candidate.callee?.type === 'Identifier' &&
            bindings.get(candidate.callee) === useKey && candidate.arguments.length === 1 &&
            candidate.arguments[0]?.type === 'Identifier') useCalls++;
        if (candidate.type !== 'VariableDeclarator' || candidate.id?.type !== 'Identifier' ||
            candidate.id.name !== fixtureName || candidate.init?.type !== 'AwaitExpression' ||
            candidate.init.argument?.type !== 'CallExpression' ||
            candidate.init.argument.callee?.type !== 'MemberExpression' ||
            candidate.init.argument.callee.computed ||
            parentByFile.get(file)?.get(candidate)?.kind !== 'const') return;
        const call = candidate.init.argument;
        if (fixtureName === 'context' && call.callee.property?.name === 'launchPersistentContext' &&
            call.callee.object?.type === 'Identifier' &&
            importedBrowserTypeBindings.has(bindings.get(call.callee.object))) {
          candidates.push(bindings.get(candidate.id));
        }
        if (fixtureName === 'page' && call.callee.property?.name === 'newPage' &&
            call.callee.object?.type === 'Identifier' &&
            bindings.get(call.callee.object) === dependencyKey) {
          candidates.push(bindings.get(candidate.id));
        }
      });
      if (candidates.length !== 1 || !candidates[0] || useCalls !== 1 ||
          (assignedFunctionWrites.get(file + '::' + candidates[0]) || []).length) return null;
      let yieldsCandidate = false;
      visit(fixtureFunction.body, candidate => {
        if (candidate.type === 'AwaitExpression' && candidate.argument?.type === 'CallExpression' &&
            candidate.argument.callee?.type === 'Identifier' &&
            bindings.get(candidate.argument.callee) === useKey &&
            candidate.argument.arguments.length === 1 &&
            candidate.argument.arguments[0]?.type === 'Identifier' &&
            bindings.get(candidate.argument.arguments[0]) === candidates[0]) yieldsCandidate = true;
      });
      if (!yieldsCandidate) return null;
      return fixtureName === 'context' ? 'BrowserContext' : fixtureName === 'page' ? 'Page' : null;
    };
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'CallExpression' || node.init.callee?.type !== 'MemberExpression' ||
          node.init.callee.computed || node.init.callee.property?.name !== 'extend' ||
          node.init.callee.object?.type !== 'Identifier' ||
          !importedPlaywrightBaseBindings.has(bindings.get(node.init.callee.object)) ||
          parentByFile.get(file)?.get(node)?.kind !== 'const') return;
      const key = bindings.get(node.id);
      if (!key || (assignedFunctionWrites.get(file + '::' + key) || []).length) return;
      importedBrowserTestBindings.add(key);
      verifiedLocalPlaywrightTestBindings.add(key);
      const fixtureObject = node.init.arguments[0];
      const overrides = new Set(), types = new Map();
      let unknownOverride = false;
      if (fixtureObject?.type === 'ObjectExpression') {
        for (const property of fixtureObject.properties || []) {
          if (property.type === 'SpreadElement' || property.computed) {
            unknownOverride = true;
            continue;
          }
          const name = property.key?.name ?? (property.key?.type === 'Literal' ? property.key.value : null);
          if (typeof name !== 'string') { unknownOverride = true; continue; }
          overrides.add(name);
        }
        const contextFunction = fixtureFunctionValue(fixtureObject.properties.find(property =>
          (property.key?.name ?? property.key?.value) === 'context'));
        if (contextFunction) {
          const contextType = verifyLocalFixtureYield(contextFunction, 'context', overrides, types);
          if (contextType) types.set('context', contextType);
        }
        const pageFunction = fixtureFunctionValue(fixtureObject.properties.find(property =>
          (property.key?.name ?? property.key?.value) === 'page'));
        if (pageFunction) {
          const pageType = verifyLocalFixtureYield(pageFunction, 'page', overrides, types);
          if (pageType) types.set('page', pageType);
        }
        const pageContextProperty = pageFunction?.params?.[0]?.type === 'ObjectPattern'
          ? pageFunction.params[0].properties.find(property =>
            property.type === 'Property' && !property.computed &&
            property.key?.name === 'context' && property.value?.type === 'Identifier')
          : null;
        const pageContextKey = pageContextProperty && bindings.get(pageContextProperty.value);
        localPlaywrightFixtureInfoByTest.set(key, {overrides, types, unknownOverride, pageContextKey});
      } else {
        if (fixtureObject) unknownOverride = true;
        localPlaywrightFixtureInfoByTest.set(key, {overrides, types, unknownOverride, pageContextKey:null});
      }
    });
    visit(ast, node => {
      if (node.type === 'ImportDeclaration' && node.source?.value === './fixtures') {
        for (const specifier of node.specifiers || []) {
          if (specifier.type === 'ImportSpecifier' && specifier.imported?.name === 'test') {
            const key = bindings.get(specifier.local);
            if (key) importedBrowserTestBindings.add(key);
          }
        }
      }
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'ObjectPattern' ||
          node.init?.type !== 'CallExpression' || node.init.callee?.type !== 'Identifier' ||
          node.init.callee.name !== 'require' || hasLocalRequireBinding ||
          bindings.get(node.init.callee) || node.init.arguments[0]?.type !== 'Literal' ||
          node.init.arguments[0].value !== './fixtures') return;
      for (const property of node.id.properties || []) {
        if (property.type !== 'Property' || property.computed || property.key?.name !== 'test' ||
            property.value?.type !== 'Identifier') continue;
        const key = bindings.get(property.value);
        if (key) importedBrowserTestBindings.add(key);
      }
    });
    const browserFixtureWorkerBindings = new Set();
    const nativePromiseObjectMethodsByBinding = new Map();
    const playwrightReceiverTypes = new Map();
    const addPlaywrightReceiverType = (key, type) => {
      if (!key || !type) return false;
      if (!playwrightReceiverTypes.has(key)) {
        playwrightReceiverTypes.set(key, type);
        return true;
      }
      const current = playwrightReceiverTypes.get(key);
      if (current === null) return false;
      if (current !== type) {
        playwrightReceiverTypes.set(key, null);
        return true;
      }
      return false;
    };
    for (const key of importedBrowserTypeBindings) addPlaywrightReceiverType(key, 'BrowserType');
    for (const info of localPlaywrightFixtureInfoByTest.values()) {
      if (info.types.get('page') === 'Page' && info.pageContextKey) {
        addPlaywrightReceiverType(info.pageContextKey, 'BrowserContext');
      }
    }
    visit(ast, node => {
      if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier' ||
          !importedBrowserTestBindings.has(bindings.get(node.callee))) return;
      const callback = node.arguments[1];
      if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) ||
          callback.params?.[0]?.type !== 'ObjectPattern') return;
      const testKey = bindings.get(node.callee);
      const localFixtureInfo = localPlaywrightFixtureInfoByTest.get(testKey);
      for (const property of callback.params[0].properties || []) {
        if (property.type !== 'Property' || property.computed ||
            property.value?.type !== 'Identifier') continue;
        const key = bindings.get(property.value);
        if (property.key?.name === 'extensionStorage') {
          if (key && hasVerifiedExtensionStorageFixture &&
              !parameterIsReassigned(file, callback, key) &&
              !parameterIsMutated(file, callback, key)) {
            nativePromiseObjectMethodsByBinding.set(key, new Set(['set', 'clear']));
          }
          continue;
        }
        if (property.key?.name === 'extensionWorker') {
          if (key && !verifiedLocalPlaywrightTestBindings.has(testKey) &&
              hasVerifiedExtensionWorkerFixture) browserFixtureWorkerBindings.add(key);
          continue;
        }
        const fixtureName = property.key?.name;
        if (!['page', 'context', 'browser'].includes(fixtureName)) continue;
        let fixtureType = null;
        if (verifiedLocalPlaywrightTestBindings.has(testKey)) {
          if (!localFixtureInfo?.unknownOverride) {
            if (localFixtureInfo?.overrides.has(fixtureName)) {
              fixtureType = localFixtureInfo.types.get(fixtureName) || null;
            } else {
              fixtureType = fixtureName === 'page' ? 'Page'
                : fixtureName === 'context' ? 'BrowserContext' : 'Browser';
            }
          }
        } else if (hasVerifiedPlaywrightBaseTest || importedPlaywrightBaseBindings.has(testKey)) {
          fixtureType = fixtureName === 'page' ? 'Page'
            : fixtureName === 'context' ? 'BrowserContext' : 'Browser';
        }
        if (fixtureType) addPlaywrightReceiverType(key, fixtureType);
      }
    });
    const playwrightCallOwnerCache = new WeakMap();
    const resolvePlaywrightCallOwner = call => {
      if (playwrightCallOwnerCache.has(call)) return playwrightCallOwnerCache.get(call);
      const owner = call?.callee?.type === 'Identifier' ? resolveFunctionOwner(file, call.callee) : null;
      playwrightCallOwnerCache.set(call, owner);
      return owner;
    };
    const functionReturnExpressions = owner => {
      const returns = [];
      const collect = node => {
        if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
        if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) &&
            node !== owner.node) return;
        if (node.type === 'ReturnStatement') {
          if (node.argument) returns.push(node.argument);
          return;
        }
        for (const [key, value] of Object.entries(node)) {
          if (['loc', 'start', 'end', 'range'].includes(key)) continue;
          if (Array.isArray(value)) value.forEach(collect);
          else if (value && typeof value.type === 'string') collect(value);
        }
      };
      if (owner.node.body?.type === 'BlockStatement') collect(owner.node.body);
      else returns.push(owner.node.body);
      return returns;
    };
    const playwrightObjectPropertyTypes = new Map();
    const playwrightNonNullPageIdentifierNodes = new WeakSet();
    const nativeBlobTextReceiverIdentifiers = new WeakSet();
    const playwrightTypeOfExpression = (expression, depth = 0) => {
      if (!expression || depth > 8) return null;
      if (expression.type === 'ChainExpression') return playwrightTypeOfExpression(expression.expression, depth + 1);
      if (expression.type === 'AwaitExpression') return playwrightTypeOfExpression(expression.argument, depth + 1);
      if (expression.type === 'Identifier') {
        if (playwrightNonNullPageIdentifierNodes.has(expression)) return 'Page';
        return playwrightReceiverTypes.get(bindings.get(expression)) || null;
      }
      if (expression.type === 'LogicalExpression' && expression.operator === '||') {
        const leftType = playwrightTypeOfExpression(expression.left, depth + 1);
        const rightType = playwrightTypeOfExpression(expression.right, depth + 1);
        if (['Page', 'PageOrNull'].includes(leftType) &&
            ['Page', 'PageOrNull'].includes(rightType)) return 'PageOrNull';
      }
      if (expression.type === 'MemberExpression' && expression.object?.type === 'Identifier') {
        const objectKey = bindings.get(expression.object);
        const property = expression.computed
          ? staticValue(expression.property, constants, 0, bindings)
          : expression.property?.name;
        return typeof property === 'string'
          ? playwrightObjectPropertyTypes.get(objectKey)?.get(property) || null : null;
      }
      if (expression.type === 'CallExpression' && expression.callee?.type === 'Identifier') {
        const owner = resolvePlaywrightCallOwner(expression);
        if (owner?.file === file) {
          const returns = functionReturnExpressions(owner);
          if (returns.length === 1) return playwrightTypeOfExpression(returns[0], depth + 1);
        }
        return null;
      }
      if (expression.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression') return null;
      const receiver = expression.callee.object;
      const receiverType = playwrightTypeOfExpression(receiver, depth + 1);
      const method = expression.callee.computed
        ? staticValue(expression.callee.property, constants, 0, bindings)
        : expression.callee.property?.name;
      if (receiverType === 'BrowserType' && method === 'launch') return 'Browser';
      if (receiverType === 'BrowserType' && method === 'launchPersistentContext') return 'BrowserContext';
      if (receiverType === 'BrowserType' && ['connect', 'connectOverCDP'].includes(method)) return 'Browser';
      if (receiverType === 'BrowserContext' && method === 'newPage') return 'Page';
      if (receiverType === 'BrowserContext' && method === 'browser') return 'Browser';
      if (receiverType === 'Browser' && method === 'newPage') return 'Page';
      if (receiverType === 'Browser' && method === 'newContext') return 'BrowserContext';
      if (receiverType === 'Browser' && method === 'newBrowserCDPSession') return 'CDPSession';
      if (method === 'catch' && receiver?.type === 'CallExpression' &&
          receiver.callee?.type === 'MemberExpression') {
        const receiverMethod = receiver.callee.computed
          ? staticValue(receiver.callee.property, constants, 0, bindings)
          : receiver.callee.property?.name;
        const receiverBaseType = playwrightTypeOfExpression(receiver.callee.object, depth + 1);
        const rejectionHandler = expression.arguments[0];
        if (receiverMethod === 'newPage' && ['BrowserContext', 'Browser'].includes(receiverBaseType) &&
            rejectionHandler?.type === 'ArrowFunctionExpression' &&
            rejectionHandler.body?.type === 'Literal' && rejectionHandler.body.value === null) {
          return 'PageOrNull';
        }
      }
      if (receiverType === 'Page' && method === 'context') return 'BrowserContext';
      if (receiverType === 'Page' && [
        'locator', 'getByRole', 'getByText', 'getByLabel', 'getByTestId',
        'getByPlaceholder', 'getByTitle', 'getByAltText', 'frameLocator'
      ].includes(method)) return 'Locator';
      if (receiverType === 'Locator' && method === 'locator') return 'Locator';
      return null;
    };
    // Track a nullable Page held in an uninitialized let only when its complete
    // write set is one proven Page value plus literal-null clears. Every read
    // must remain a direct Page-method call; aliases and escapes invalidate it.
    const hasSinglePlaywrightNullClearLifecycle = (key, expectedType, allowedMethods) => {
      const writes = assignedFunctionWrites.get(file + '::' + key) || [];
      if (writes.length < 2) return false;
      const typedWrites = writes.filter(write => playwrightTypeOfExpression(write.value) === expectedType);
      const nullWrites = writes.filter(write =>
        write.value?.type === 'Literal' && write.value.value === null);
      if (typedWrites.length !== 1 || typedWrites.length + nullWrites.length !== writes.length) return false;
      let declaration = null;
      visit(ast, node => {
        if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
            bindings.get(node.id) === key) declaration = node;
      });
      if (!declaration || declaration.init ||
          parentByFile.get(file)?.get(declaration)?.kind !== 'let') return false;
      let safeUses = true;
      visit(ast, node => {
        if (node.type !== 'Identifier' || bindings.get(node) !== key || node === declaration.id) return;
        const parent = parentByFile.get(file)?.get(node);
        if (parent?.type === 'AssignmentExpression' && parent.left === node &&
            parent.operator === '=' && writes.some(write => write.node === parent)) return;
        if (parent?.type === 'MemberExpression' && parent.object === node &&
            !parent.computed && allowedMethods.has(parent.property?.name)) {
          const call = parentByFile.get(file)?.get(parent);
          if (call?.type === 'CallExpression' && call.callee === parent) return;
        }
        safeUses = false;
      });
      return safeUses;
    };
    const hasSinglePageNullClearLifecycle = key =>
      hasSinglePlaywrightNullClearLifecycle(key, 'Page', new Set(['close', 'goto', 'evaluate']));
    const hasSingleBrowserContextNullClearLifecycle = key =>
      hasSinglePlaywrightNullClearLifecycle(key, 'BrowserContext',
        new Set(['close', 'serviceWorkers', 'waitForEvent']));
    const playwrightObjectPropertiesOfCall = expression => {
      if (expression?.type === 'AwaitExpression') expression = expression.argument;
      if (expression?.type !== 'CallExpression' || expression.callee?.type !== 'Identifier') return null;
      const owner = resolvePlaywrightCallOwner(expression);
      if (owner?.file !== file) return null;
      const returns = functionReturnExpressions(owner);
      if (returns.length !== 1 || returns[0]?.type !== 'ObjectExpression') return null;
      const properties = new Map();
      for (const property of returns[0].properties || []) {
        if (property.type !== 'Property' || property.computed || property.kind !== 'init') continue;
        const name = property.key?.name ?? property.key?.value;
        const type = playwrightTypeOfExpression(property.value);
        if (typeof name === 'string' && type) properties.set(name, type);
      }
      return properties.size ? properties : null;
    };
    const playwrightFunctionCallsites = [];
    visit(ast, node => {
      if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier') return;
      const owner = resolvePlaywrightCallOwner(node);
      if (owner?.file !== file || !owner.node.params?.length) return;
      const targetBindings = bindingByFile.get(owner.file);
      const parameters = owner.node.params.map(parameter => parameter.type === 'Identifier'
        ? targetBindings?.get(parameter) || null : null);
      if (parameters.some(Boolean)) playwrightFunctionCallsites.push({ node, owner, parameters });
    });
    // A shared extensionWorker fixture binding may flow through a local
    // top-level helper only when every direct callsite supplies that exact
    // verified fixture binding, the helper never escapes, and the receiving
    // parameter is neither reassigned nor mutated.
    // This source-shaped pass intentionally does not depend on eslint-scope
    // recovering classic-script function declaration bindings.
    const workerHelperDeclarations = new Map();
    visit(ast, node => {
      if (node.type !== 'FunctionDeclaration' || !node.id ||
          parentByFile.get(file)?.get(node)?.type !== 'Program') return;
      if (!workerHelperDeclarations.has(node.id.name)) workerHelperDeclarations.set(node.id.name, []);
      workerHelperDeclarations.get(node.id.name).push(node);
    });
    const patternDeclaresWorkerHelperName = (pattern, name) => {
      if (!pattern) return false;
      if (pattern.type === 'Identifier') return pattern.name === name;
      if (pattern.type === 'RestElement') return patternDeclaresWorkerHelperName(pattern.argument, name);
      if (pattern.type === 'AssignmentPattern') return patternDeclaresWorkerHelperName(pattern.left, name);
      if (pattern.type === 'ArrayPattern') return pattern.elements.some(item => patternDeclaresWorkerHelperName(item, name));
      if (pattern.type === 'ObjectPattern') return pattern.properties.some(property =>
        property.type === 'RestElement'
          ? patternDeclaresWorkerHelperName(property.argument, name)
          : patternDeclaresWorkerHelperName(property.value, name));
      return false;
    };
    const workerHelperIsLocalAndUnescaped = owner => {
      const name = owner?.node?.id?.name;
      if (!name || workerHelperDeclarations.get(name)?.length !== 1 ||
          workerHelperDeclarations.get(name)[0] !== owner.node) return false;
      let shadowed = false, escaped = false;
      visit(ast, node => {
        if (node === owner.node) return;
        if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' ||
             node.type === 'ClassDeclaration') && node.id?.name === name) shadowed = true;
        if (node.type === 'VariableDeclarator' && patternDeclaresWorkerHelperName(node.id, name)) shadowed = true;
        if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type) &&
            (node.params || []).some(parameter => patternDeclaresWorkerHelperName(parameter, name))) shadowed = true;
        if (node.type === 'ImportDeclaration' &&
            (node.specifiers || []).some(specifier => specifier.local?.name === name)) shadowed = true;
        if (node.type === 'Identifier' && node.name === name && node !== owner.node.id) {
          const parent = parentByFile.get(file)?.get(node);
          if (parent?.type !== 'CallExpression' || parent.callee !== node) escaped = true;
        }
      });
      return !shadowed && !escaped;
    };
    const workerHelperCallsites = owner => {
      const name = owner?.node?.id?.name;
      if (!workerHelperIsLocalAndUnescaped(owner)) return [];
      const calls = [];
      visit(ast, node => {
        if (node.type !== 'CallExpression' || node.callee?.type !== 'Identifier' ||
            node.callee.name !== name) return;
        // workerHelperIsLocalAndUnescaped has already rejected every other
        // same-name declaration and non-call reference, so name-matched direct
        // calls are the complete local caller set even when eslint-scope gives
        // declaration and reference nodes different global-scope identities.
        calls.push(node);
      });
      return calls;
    };
    const resolvePlaywrightWorkerAlias = identifier =>
      identifier?.type === 'Identifier' ? bindings.get(identifier) || null : null;
    const workerHelperParameterUsesAreSafe = (owner, parameterKey) => {
      let safe = true;
      visit(owner.node.body, node => {
        if (node.type !== 'Identifier' || bindings.get(node) !== parameterKey) return;
        const parent = parentByFile.get(file)?.get(node);
        if (parent?.type === 'MemberExpression' && parent.object === node &&
            !parent.computed && parent.property?.name === 'evaluate') return;
        if (parent?.type === 'CallExpression' && parent.arguments.includes(node) &&
            parent.callee?.type === 'Identifier') {
          const target = workerHelperDeclarations.get(parent.callee.name) || [];
          const argumentIndex = parent.arguments.indexOf(node);
          const targetParameter = target.length === 1 ? target[0].params?.[argumentIndex] : null;
          if (target.length === 1 && targetParameter?.type === 'Identifier' &&
              targetParameter.name === 'extensionWorker' &&
              workerHelperIsLocalAndUnescaped({file,node:target[0]})) return;
        }
        safe = false;
      });
      return safe;
    };
    let workerFixtureFlowChanged = true;
    for (let pass = 0; pass < 8 && workerFixtureFlowChanged; pass++) {
      workerFixtureFlowChanged = false;
      for (const declarations of workerHelperDeclarations.values()) {
        const helperNode = declarations.length === 1 ? declarations[0] : null;
        if (!helperNode) continue;
        const parameters = helperNode.params || [];
        if (!parameters.some(parameter =>
          parameter?.type === 'Identifier' && parameter.name === 'extensionWorker')) continue;
        const owner = { file, node: helperNode };
        const calls = workerHelperCallsites(owner);
        if (!calls.length) continue;
        for (let index = 0; index < parameters.length; index++) {
          const parameter = parameters[index];
          if (parameter?.type !== 'Identifier' || parameter.name !== 'extensionWorker') continue;
          const parameterKey = bindings.get(parameter);
          if (!parameterKey || parameterIsReassigned(file, helperNode, parameterKey) ||
              !workerHelperParameterUsesAreSafe(owner, parameterKey)) continue;
          const suppliedByFixture = calls.every(call => {
            const argumentKey = resolvePlaywrightWorkerAlias(call.arguments[index]);
            return Boolean(argumentKey && browserFixtureWorkerBindings.has(argumentKey));
          });
          if (suppliedByFixture && !browserFixtureWorkerBindings.has(parameterKey)) {
            browserFixtureWorkerBindings.add(parameterKey);
            workerFixtureFlowChanged = true;
          }
        }
      }
    }
    const playwrightArrayElementTypes = new Map();
    const playwrightEmptyArrayBindings = new Map();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id?.type !== 'Identifier' ||
          node.init?.type !== 'ArrayExpression' || node.init.elements.length !== 0 ||
          parentByFile.get(file)?.get(node)?.kind !== 'const') return;
      const key = bindings.get(node.id);
      if (key && !(assignedFunctionWrites.get(file + '::' + key) || []).length) {
        playwrightEmptyArrayBindings.set(key, node);
      }
    });
    const playwrightArrayElementTypeOfExpression = (expression, depth = 0) => {
      if (!expression || depth > 8) return null;
      if (expression.type === 'ChainExpression' || expression.type === 'AwaitExpression') {
        return playwrightArrayElementTypeOfExpression(expression.expression || expression.argument, depth + 1);
      }
      if (expression.type === 'Identifier') {
        return playwrightArrayElementTypes.get(bindings.get(expression)) || null;
      }
      if (expression.type === 'ArrayExpression') {
        if (!expression.elements.length || expression.elements.some(element => !element ||
            element.type === 'SpreadElement')) return null;
        const types = expression.elements.map(element => playwrightTypeOfExpression(element));
        return types[0] && types.every(type => type === types[0]) ? types[0] : null;
      }
      if (expression.type === 'CallExpression' && expression.callee?.type === 'MemberExpression' &&
          !expression.callee.computed) {
        const method = expression.callee.property?.name;
        if (method !== 'filter' || expression.arguments.length !== 1 ||
            expression.arguments[0]?.type === 'SpreadElement') return null;
        const callback = expression.arguments[0];
        const validFilter = ['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) ||
          (callback?.type === 'Identifier' && callback.name === 'Boolean' && !bindings.get(callback));
        return validFilter ? playwrightArrayElementTypeOfExpression(expression.callee.object, depth + 1) : null;
      }
      return null;
    };
    const inferMutablePlaywrightArrayElementType = (arrayKey, declaration) => {
      const parents = parentByFile.get(file);
      const pushedTypes = [];
      let invalid = false;
      visit(ast, node => {
        if (invalid) return;
        if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
            node.callee.object?.type === 'Identifier' && bindings.get(node.callee.object) === arrayKey) {
          const method = node.callee.computed
            ? staticValue(node.callee.property, constants, 0, bindings)
            : node.callee.property?.name;
          if (method === 'push' && node.arguments.length &&
              node.arguments.every(argument => argument?.type !== 'SpreadElement')) {
            for (const argument of node.arguments) {
              const type = playwrightTypeOfExpression(argument);
              if (!type) { invalid = true; return; }
              pushedTypes.push(type);
            }
          } else if (method !== 'pop' || node.arguments.length !== 0) invalid = true;
        }
        if (node.type === 'Identifier' && bindings.get(node) === arrayKey) {
          const parent = parents?.get(node);
          if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
          if (parent?.type === 'ForOfStatement' && parent.right === node) return;
          if (parent?.type === 'MemberExpression' && parent.object === node) {
            if (!parent.computed && parent.property?.name === 'length') return;
            const call = parents?.get(parent);
            if (call?.type === 'CallExpression' && call.callee === parent) {
              const method = parent.computed
                ? staticValue(parent.property, constants, 0, bindings)
                : parent.property?.name;
              if (method === 'push' || (method === 'pop' && call.arguments.length === 0)) return;
            }
          }
          invalid = true;
        }
      });
      if (invalid || !pushedTypes.length || pushedTypes.some(type => type !== pushedTypes[0])) return null;
      return pushedTypes[0];
    };
    let playwrightTypeChanged = true;
    for (let pass = 0; pass < 8 && playwrightTypeChanged; pass++) {
      playwrightTypeChanged = false;
      const parameterTypeCandidates = new Map();
      for (const { node, owner, parameters } of playwrightFunctionCallsites) {
        for (let index = 0; index < Math.min(node.arguments.length, parameters.length); index++) {
          const parameterKey = parameters[index];
          if (!parameterKey || parameterIsReassigned(file, owner.node, parameterKey)) continue;
          if (!parameterTypeCandidates.has(parameterKey)) parameterTypeCandidates.set(parameterKey, []);
          parameterTypeCandidates.get(parameterKey).push(playwrightTypeOfExpression(node.arguments[index]));
        }
      }
      for (const [key, candidates] of parameterTypeCandidates) {
        if (!candidates.length || !candidates[0] || candidates.some(type => type !== candidates[0])) continue;
        if (addPlaywrightReceiverType(key, candidates[0])) playwrightTypeChanged = true;
      }
      for (const [arrayKey, declaration] of playwrightEmptyArrayBindings) {
        const inferredType = inferMutablePlaywrightArrayElementType(arrayKey, declaration);
        const previousType = playwrightArrayElementTypes.get(arrayKey) || null;
        if (inferredType !== previousType) {
          if (inferredType) playwrightArrayElementTypes.set(arrayKey, inferredType);
          else playwrightArrayElementTypes.delete(arrayKey);
          playwrightTypeChanged = true;
        }
      }
      visit(ast, node => {
        if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
            !node.callee.computed && node.callee.property?.name === 'map' &&
            node.arguments.length === 1 &&
            ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.arguments[0]?.type)) {
          const elementType = playwrightArrayElementTypeOfExpression(node.callee.object);
          const callback = node.arguments[0];
          const parameter = callback.params?.[0];
          const parameterKey = parameter?.type === 'Identifier' ? bindings.get(parameter) : null;
          if (elementType && parameterKey && !parameterIsReassigned(file, callback, parameterKey) &&
              addPlaywrightReceiverType(parameterKey, elementType)) playwrightTypeChanged = true;
        }
        if (node.type === 'ForOfStatement') {
          const elementType = playwrightArrayElementTypeOfExpression(node.right);
          const target = node.left?.type === 'VariableDeclaration'
            ? node.left.declarations?.[0]?.id : node.left;
          const targetKey = target?.type === 'Identifier' ? bindings.get(target) : null;
          if (elementType && targetKey && addPlaywrightReceiverType(targetKey, elementType)) {
            playwrightTypeChanged = true;
          }
        }
        if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
          const key = bindings.get(node.id);
          if (!key || (assignedFunctionWrites.get(file + '::' + key) || []).length) return;
          const type = playwrightTypeOfExpression(node.init);
          if (type && addPlaywrightReceiverType(key, type)) playwrightTypeChanged = true;
          const objectProperties = playwrightObjectPropertiesOfCall(node.init);
          if (objectProperties) playwrightObjectPropertyTypes.set(key, objectProperties);
        }
        if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init &&
            parentByFile.get(file)?.get(node)?.kind === 'const') {
          const objectProperties = node.init.type === 'Identifier'
            ? playwrightObjectPropertyTypes.get(bindings.get(node.init))
            : playwrightObjectPropertiesOfCall(node.init);
          if (!objectProperties) return;
          for (const property of node.id.properties || []) {
            if (property.type !== 'Property' || property.computed || property.value?.type !== 'Identifier') continue;
            const name = property.key?.name ?? property.key?.value;
            const type = objectProperties.get(name);
            if (type && addPlaywrightReceiverType(bindings.get(property.value), type)) playwrightTypeChanged = true;
          }
        }
        if (node.type === 'AssignmentExpression' && node.operator === '=' && node.left?.type === 'Identifier') {
          const key = bindings.get(node.left);
          const writes = key && assignedFunctionWrites.get(file + '::' + key) || [];
          const type = playwrightTypeOfExpression(node.right);
          if (writes.length === 1 && writes[0].node === node) {
            if (type && addPlaywrightReceiverType(key, type)) playwrightTypeChanged = true;
          } else if (type === 'Page' && hasSinglePageNullClearLifecycle(key) &&
              addPlaywrightReceiverType(key, 'PageOrNull')) {
            playwrightTypeChanged = true;
          } else if (type === 'BrowserContext' && hasSingleBrowserContextNullClearLifecycle(key) &&
              addPlaywrightReceiverType(key, 'BrowserContextOrNull')) {
            playwrightTypeChanged = true;
          }
        }
      });
    }
    // A single-assignment Page-or-null value is narrowed only for identifier
    // references inside the positive consequent of its exact truthy guard.
    // This covers cleanup handles formed from a Page or a newPage().catch(() => null)
    // without treating optional/null cleanup calls as unconditional Page methods.
    visit(ast, node => {
      if (node.type !== 'IfStatement' || node.test?.type !== 'Identifier' ||
          !node.consequent) return;
      const key = bindings.get(node.test);
      if (!key || playwrightReceiverTypes.get(key) !== 'PageOrNull') return;
      const writes = assignedFunctionWrites.get(file + '::' + key) || [];
      if (writes.length !== 1 || writes[0].node.start >= node.start) return;
      let reassignedInGuard = false;
      visit(node.consequent, child => {
        const target = child.type === 'AssignmentExpression' ? child.left :
          child.type === 'UpdateExpression' ? child.argument :
          child.type === 'UnaryExpression' && child.operator === 'delete' ? child.argument : null;
        if (target?.type === 'Identifier' && bindings.get(target) === key) reassignedInGuard = true;
      });
      if (reassignedInGuard) return;
      visit(node.consequent, child => {
        if (child.type === 'Identifier' && bindings.get(child) === key) {
          playwrightNonNullPageIdentifierNodes.add(child);
        }
      });
    });
    // Blob.text() is a native Promise producer only for a value proven to
    // be a Blob by an unshadowed global instanceof check. Reject any file that
    // replaces or escapes the global Blob constructor/prototype, and any
    // reassignment or property write to the guarded receiver.
    const blobTextIntrinsicIsSafe = (() => {
      let unsafe = false;
      visit(ast, node => {
        if (node.type === 'Identifier' && node.name === 'Blob' && !bindings.get(node)) {
          const parent = parentByFile.get(file)?.get(node);
          if (parent?.type !== 'BinaryExpression' || parent.operator !== 'instanceof' ||
              parent.right !== node) unsafe = true;
        }
        const target = node.type === 'AssignmentExpression' ? node.left :
          node.type === 'UpdateExpression' ? node.argument :
          node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
        const targetPath = target && staticMemberPath(target, constants, bindings);
        if (targetPath === 'Blob.prototype' || targetPath?.startsWith('Blob.prototype.') ||
            targetPath === 'globalThis.Blob' || targetPath?.startsWith('globalThis.Blob.') ||
            targetPath === 'window.Blob' || targetPath?.startsWith('window.Blob.') ||
            targetPath === 'self.Blob' || targetPath?.startsWith('self.Blob.')) unsafe = true;
        if (node.type === 'CallExpression') {
          const calleePath = staticMemberPath(node.callee, constants, bindings);
          const firstPath = staticMemberPath(node.arguments[0], constants, bindings);
          if (['Object.defineProperty', 'Object.defineProperties', 'Object.assign',
               'Object.setPrototypeOf', 'Reflect.set', 'Reflect.defineProperty'].includes(calleePath) &&
              (firstPath === 'Blob.prototype' || firstPath?.startsWith('Blob.prototype.') ||
               firstPath === 'globalThis.Blob' || firstPath?.startsWith('globalThis.Blob.') ||
               firstPath === 'window.Blob' || firstPath?.startsWith('window.Blob.') ||
               firstPath === 'self.Blob' || firstPath?.startsWith('self.Blob.'))) unsafe = true;
        }
      });
      return !unsafe;
    })();
    const positiveBlobInstanceofIdentifier = test => {
      if (test?.type === 'BinaryExpression' && test.operator === 'instanceof' &&
          test.left?.type === 'Identifier' && test.right?.type === 'Identifier' &&
          test.right.name === 'Blob' && !bindings.get(test.right)) return test.left;
      if (test?.type === 'LogicalExpression' && test.operator === '&&') {
        return positiveBlobInstanceofIdentifier(test.left) || positiveBlobInstanceofIdentifier(test.right);
      }
      return null;
    };
    if (blobTextIntrinsicIsSafe) visit(ast, node => {
      if (node.type !== 'IfStatement' || !node.consequent) return;
      const guardedIdentifier = positiveBlobInstanceofIdentifier(node.test);
      const key = guardedIdentifier && bindings.get(guardedIdentifier);
      if (!key) return;
      let owner = node;
      while (owner && !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(owner.type)) {
        owner = parentByFile.get(file)?.get(owner);
      }
      if (!owner || parameterIsReassigned(file, owner, key)) return;
      let propertyMutation = false;
      visit(owner.body, child => {
        const target = child.type === 'AssignmentExpression' ? child.left :
          child.type === 'UpdateExpression' ? child.argument :
          child.type === 'UnaryExpression' && child.operator === 'delete' ? child.argument : null;
        if ((target?.type === 'Identifier' && bindings.get(target) === key) ||
            (target?.type === 'MemberExpression' && target.object?.type === 'Identifier' &&
             bindings.get(target.object) === key)) propertyMutation = true;
      });
      if (propertyMutation) return;
      visit(node.consequent, child => {
        if (child.type === 'Identifier' && bindings.get(child) === key) {
          nativeBlobTextReceiverIdentifiers.add(child);
        }
      });
    });
    const playwrightPromiseMethods = {
      BrowserType: new Set(['launch', 'launchPersistentContext', 'connect', 'connectOverCDP']),
      Page: new Set([
        'goto', 'evaluate', 'close', 'waitForFunction', 'waitForLoadState',
        'waitForEvent', 'screenshot'
      ]),
      BrowserContext: new Set(['newPage', 'close', 'waitForEvent']),
      Browser: new Set(['newPage', 'newContext', 'newBrowserCDPSession', 'close', 'waitForEvent']),
      CDPSession: new Set(['send', 'detach']),
      Locator: new Set([
        'isVisible', 'click', 'screenshot', 'waitFor', 'isEnabled', 'isChecked',
        'isHidden', 'isEditable', 'count', 'textContent', 'innerText', 'getAttribute',
        'inputValue', 'fill', 'press', 'check', 'uncheck', 'hover', 'focus',
        'selectOption', 'setInputFiles', 'scrollIntoViewIfNeeded', 'dispatchEvent',
        'evaluate', 'evaluateAll'
      ])
    };
    const isNativePlaywrightPromiseExpression = expression => {
      if (expression?.type === 'ChainExpression') expression = expression.expression;
      if (expression?.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression' ||
          expression.callee.computed) return false;
      const method = expression.callee.property?.name;
      const receiver = expression.callee.object;
      if (receiver?.type === 'Identifier' &&
          (mutatedPlaywrightMethods.has(file + '::' + bindings.get(receiver) + '::' + method) ||
           mutatedPlaywrightMethods.has(file + '::' + bindings.get(receiver) + '::*'))) return false;
      if (receiver?.type === 'Identifier' &&
          nativePromiseObjectMethodsByBinding.get(bindings.get(receiver))?.has(method)) return true;
      const receiverType = playwrightTypeOfExpression(receiver);
      if ((receiverType === 'PageOrNull' || receiverType === 'BrowserContextOrNull') &&
          method === 'close' && expression.callee.optional === true) return true;
      return Boolean(receiverType && playwrightPromiseMethods[receiverType]?.has(method));
    };
    const isNativePlaywrightEvaluate = expression => {
      if (!rel(root, file).startsWith('tests/') || !file.endsWith('.spec.js') ||
          expression?.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression' ||
          expression.callee.computed || expression.callee.property?.name !== 'evaluate' ||
          expression.callee.object?.type !== 'Identifier' ||
          !['extensionWorker', 'page'].includes(expression.callee.object.name) ||
          mutatedPlaywrightEvaluate.has(file + '::' + expression.callee.object.name) ||
          expression.arguments.length < 1 || expression.arguments.length > 2 ||
          expression.arguments.some(argument => argument?.type === 'SpreadElement')) return false;
      if (expression.callee.object.name === 'extensionWorker' &&
          (!bindings.get(expression.callee.object) ||
           !browserFixtureWorkerBindings.has(bindings.get(expression.callee.object)) ||
           !hasVerifiedExtensionWorkerFixture)) {
        return false;
      }
      if (expression.callee.object.name === 'page' &&
          playwrightTypeOfExpression(expression.callee.object) !== 'Page') return false;
      const pageFunction = expression.arguments[0];
      return ['ArrowFunctionExpression', 'FunctionExpression'].includes(pageFunction?.type) ||
        (pageFunction?.type === 'Identifier' && Boolean(resolveFunctionOwner(file, pageFunction)));
    };
    // A Playwright evaluate callback is serialized into another execution
    // realm. Test-file lexical bindings outside that callback are not closures
    // available to the worker. Keep the exact verified callback boundary so
    // callback ownership cannot accidentally resolve against the test realm.
    // Trace source arguments across a verified Playwright Page.evaluate boundary.
    // The page callback is serialized, so its lexical parameter does not inherit
    // the test realm's initializer. Substitute only an exact, immutable argument
    // from a native Page fixture call; reassignment, spreads, destructuring, and
    // overridden evaluate methods retain unresolved source provenance.
    const sourceParameterSubstitutionsForBoundary = useNode => {
      const parents = parentByFile.get(file);
      let current = useNode;
      const enclosingFunctions = [];
      while (current) {
        if (['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(current.type)) {
          enclosingFunctions.push(current);
          const inlineCall = parents?.get(current);
          if (inlineCall?.type === 'CallExpression' && inlineCall.arguments[0] === current &&
              inlineCall.callee?.type === 'MemberExpression' && !inlineCall.callee.computed &&
              inlineCall.callee.object?.type === 'Identifier' && inlineCall.callee.object.name === 'page' &&
              inlineCall.callee.property?.name === 'evaluate' && isNativePlaywrightEvaluate(inlineCall)) {
            return substitutionsForEvaluateCallback(current, inlineCall);
          }
        }
        current = parents?.get(current);
      }

      // Named callbacks are not ancestors of the dynamic source expression.
      // Resolve their exact function owner and accept provenance only when that
      // owner is passed to one unique, verified Page.evaluate call in this file.
      const namedMatches = [];
      visit(ast, candidate => {
        if (candidate.type !== 'CallExpression' || !isNativePlaywrightEvaluate(candidate) ||
            candidate.arguments[0]?.type !== 'Identifier') return;
        const owner = resolveFunctionOwner(file, candidate.arguments[0]);
        if (owner?.node && enclosingFunctions.includes(owner.node)) namedMatches.push({ owner:owner.node, key:owner.key, call:candidate });
      });
      if (namedMatches.length !== 1) return new Map();
      const { owner, key, call } = namedMatches[0];
      const callbackKey = bindings.get(call.arguments[0]);
      // Do not carry provenance through function aliases: the alias and its
      // original binding can have independent call sites outside this boundary.
      if (!callbackKey || callbackKey !== key) return new Map();
      let hasEscapedReference = false;
      visit(ast, identifier => {
        if (hasEscapedReference || identifier.type !== 'Identifier' ||
            bindings.get(identifier) !== callbackKey || identifier === call.arguments[0]) return;
        const parent = parents?.get(identifier);
        if ((parent?.type === 'FunctionDeclaration' && parent.id === identifier) ||
            (parent?.type === 'VariableDeclarator' && parent.id === identifier)) return;
        hasEscapedReference = true;
      });
      if (hasEscapedReference) return new Map();
      return substitutionsForEvaluateCallback(owner, call);
    };
    const substitutionsForEvaluateCallback = (callback, call) => {
      const args = call.arguments.slice(1);
      if (callback.params.length !== args.length ||
          callback.params.some(parameter => parameter?.type !== 'Identifier') ||
          args.some(argument => !argument || argument.type === 'SpreadElement')) return new Map();
      const substitutions = new Map();
      for (let index = 0; index < callback.params.length; index++) {
        const parameter = callback.params[index];
        const key = bindings.get(parameter);
        if (!key || parameterIsReassigned(file, callback, key)) return new Map();
        substitutions.set(key, args[index]);
      }
      return substitutions;
    };
    const serializedWorkerEvaluateCallbacks = new Set();
    visit(ast, node => {
      if (node.type === 'CallExpression' && isNativePlaywrightEvaluate(node) &&
          node.callee.object.name === 'extensionWorker' &&
          ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.arguments[0]?.type)) {
        serializedWorkerEvaluateCallbacks.add(node.arguments[0]);
      }
    });
    const serializedWorkerCallbackBoundary = node => {
      const parents = parentByFile.get(file);
      let current = node;
      while (current) {
        if (serializedWorkerEvaluateCallbacks.has(current)) return current;
        current = parents?.get(current);
      }
      return null;
    };
    const playwrightTestCallbackForNode = node => {
      const parents = parentByFile.get(file);
      let current = node;
      while (current) {
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(current.type)) {
          const call = parents?.get(current);
          if (call?.type === 'CallExpression' && call.arguments[1] === current &&
              call.callee?.type === 'Identifier' &&
              importedBrowserTestBindings.has(bindings.get(call.callee))) return current;
        }
        current = parents?.get(current);
      }
      return null;
    };
    const manifestWorkerTrackedLockMethods = new WeakMap();
    const manifestWorkerHasGuardedAsyncListenerConsumer = mapName => {
      if (!manifestWorkerFile || !asts.has(manifestWorkerFile)) return false;
      const workerAst = asts.get(manifestWorkerFile);
      const workerBindings = bindingByFile.get(manifestWorkerFile);
      const mapDeclarations = [];
      for (const statement of workerAst?.body || []) {
        if (statement.type !== 'VariableDeclaration') continue;
        for (const declaration of statement.declarations || []) {
          if (declaration.id?.type === 'Identifier' && declaration.id.name === mapName &&
              declaration.init?.type === 'NewExpression' && declaration.init.callee?.type === 'Identifier' &&
              declaration.init.callee.name === 'Map' && !workerBindings?.get(declaration.init.callee)) {
            mapDeclarations.push({ declaration, binding: workerBindings?.get(declaration.id) });
          }
        }
      }
      if (mapDeclarations.length !== 1 || !mapDeclarations[0].binding) return false;
      const mapBinding = mapDeclarations[0].binding;
      const memberPath = node => {
        const parts = [];
        let current = node;
        while (current?.type === 'MemberExpression' && !current.computed) {
          parts.unshift(current.property?.name);
          current = current.object;
        }
        if (current?.type === 'Identifier') parts.unshift(current.name);
        return parts.join('.');
      };
      const listenerCallbacks = [];
      visit(workerAst, node => {
        if (node.type === 'CallExpression' &&
            memberPath(node.callee) === 'chrome.tabs.onUpdated.addListener' &&
            node.arguments.length === 1 &&
            ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.arguments[0]?.type)) {
          listenerCallbacks.push(node.arguments[0]);
        }
      });
      if (!listenerCallbacks.length) return false;
      const listenersWithMapRead = listenerCallbacks.filter(listener => {
        let reads = 0;
        visit(listener.body, node => {
          if (node.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression' ||
              node.callee.computed || node.callee.property?.name !== 'then') return;
          const callback = node.arguments[0];
          if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) ||
              callback.async !== true) return;
          visit(callback.body, nested => {
            if (nested.type === 'CallExpression' && nested.callee?.type === 'MemberExpression' &&
                !nested.callee.computed && nested.callee.property?.name === 'get' &&
                nested.callee.object?.type === 'Identifier' &&
                nested.callee.object.name === mapName &&
                workerBindings?.get(nested.callee.object) === mapBinding) reads++;
          });
        });
        return reads > 0;
      });
      if (listenersWithMapRead.length !== 1) return false;
      const listener = listenersWithMapRead[0];
      const asyncConsumers = [];
      visit(listener.body, node => {
        if (node.type !== 'CallExpression' || node.callee?.type !== 'MemberExpression' ||
            node.callee.computed || node.callee.property?.name !== 'then') return;
        const callback = node.arguments[0];
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(callback?.type) &&
            callback.async === true) asyncConsumers.push(callback);
      });
      const consumersWithMapRead = asyncConsumers.filter(callback => {
        let reads = 0;
        visit(callback.body, node => {
          if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
              !node.callee.computed && node.callee.property?.name === 'get' &&
              node.callee.object?.type === 'Identifier' &&
              node.callee.object.name === mapName && workerBindings?.get(node.callee.object) === mapBinding) reads++;
        });
        return reads > 0;
      });
      if (consumersWithMapRead.length !== 1) return false;
      const consumer = consumersWithMapRead[0];
      const mapReads = [];
      visit(consumer.body, node => {
        if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' &&
            !node.callee.computed && node.callee.property?.name === 'get' &&
            node.callee.object?.type === 'Identifier' &&
            node.callee.object.name === mapName && workerBindings?.get(node.callee.object) === mapBinding) {
          mapReads.push(node);
        }
      });
      if (mapReads.length !== 1) return false;
      const read = mapReads[0];
      const parents = parentByFile.get(manifestWorkerFile);
      const declaration = parents?.get(read)?.type === 'VariableDeclarator' ? parents.get(read) : null;
      if (!declaration || declaration.init !== read || declaration.id?.type !== 'Identifier' ||
          parents?.get(declaration)?.kind !== 'const') return false;
      const valueName = declaration.id.name;
      const valueKey = workerBindings?.get(declaration.id);
      if (!valueKey) return false;
      let guarded = false, forwarded = false, returned = false;
      let guardUseCount = 0, catchReceiverUseCount = 0, returnUseCount = 0;
      let unsupportedValueUse = false;
      visit(consumer.body, (node, parent) => {
        if (node.type !== 'Identifier' || workerBindings?.get(node) !== valueKey) return;
        if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
        if (parent?.type === 'IfStatement' && parent.test === node) {
          guardUseCount++;
          return;
        }
        if (parent?.type === 'MemberExpression' && parent.object === node &&
            !parent.computed && parent.property?.name === 'catch') {
          const call = parents?.get(parent);
          if (call?.type === 'CallExpression' && call.callee === parent) {
            catchReceiverUseCount++;
            return;
          }
        }
        if (parent?.type === 'ReturnStatement' && parent.argument === node) {
          returnUseCount++;
          return;
        }
        // A copied alias, passed/stored value, extra method call, or other
        // reference can introduce a consumer outside the narrowly proven
        // async-return/catch path. Do not let the single known read stand in
        // for complete ownership of the Map value.
        unsupportedValueUse = true;
      });
      visit(consumer.body, node => {
        if (node.type === 'IfStatement' && node.test?.type === 'Identifier' &&
            workerBindings?.get(node.test) === valueKey) {
          let catchForward = false, thenForward = false;
          visit(node.consequent, nested => {
            if (nested.type === 'CallExpression' && nested.callee?.type === 'MemberExpression' &&
                !nested.callee.computed && nested.callee.property?.name === 'catch' &&
                nested.callee.object?.type === 'Identifier' &&
                workerBindings?.get(nested.callee.object) === valueKey) catchForward = true;
            if (nested.type === 'CallExpression' && nested.callee?.type === 'MemberExpression' &&
                !nested.callee.computed && nested.callee.property?.name === 'then' &&
                nested.callee.object?.type === 'CallExpression' &&
                nested.callee.object.callee?.type === 'MemberExpression' &&
                nested.callee.object.callee.property?.name === 'catch' &&
                nested.callee.object.callee.object?.type === 'Identifier' &&
                workerBindings?.get(nested.callee.object.callee.object) === valueKey) thenForward = true;
            if (nested.type === 'ReturnStatement' && nested.argument?.type === 'Identifier' &&
                workerBindings?.get(nested.argument) === valueKey) returned = true;
          });
          guarded = true;
          forwarded = catchForward && thenForward;
        }
      });
      return guarded && forwarded && returned && !unsupportedValueUse &&
        guardUseCount === 1 && catchReceiverUseCount === 1 && returnUseCount === 1;
    };
    const manifestWorkerPromiseMapSafeForTestUse = (mapName, useNode) => {
      const workerBoundary = serializedWorkerCallbackBoundary(useNode);
      if (!manifestWorkerNativePromiseMapNames.has(mapName) || !workerBoundary) return false;
      if (mapName !== 'contentScriptInjectionLocks') return true;
      const testCallback = playwrightTestCallbackForNode(useNode);
      if (!testCallback) return false;

      // The lifecycle regression deliberately inserts one instrumented
      // thenable into the real worker Map. Admit that test-only producer only
      // when the exact object is locally constructed, inserted once, never
      // reassigned/aliased/escaped, and its then/catch methods forward their
      // callback parameters to a native Promise gate. This is identity
      // provenance, not a general exemption for test-side Map writes.
      const mapWrites = [], mapDeletes = [];
      let mapReplaced = false, mapEscaped = false;
      visit(testCallback.body, candidate => {
        if (candidate.type === 'AssignmentExpression' &&
            candidate.left?.type === 'Identifier' && candidate.left.name === mapName &&
            !bindings.get(candidate.left)) mapReplaced = true;
        if (candidate.type !== 'Identifier' || candidate.name !== mapName || bindings.get(candidate)) return;
        const parent = promiseMapParents?.get(candidate);
        const call = parent?.type === 'MemberExpression' && parent.object === candidate
          ? promiseMapParents?.get(parent) : null;
        if (!call || call.type !== 'CallExpression' || call.callee !== parent || parent.computed) {
          mapEscaped = true;
          return;
        }
        const methodName = parent.property?.name;
        if (!['get', 'set', 'delete', 'clear', 'has', 'keys', 'values', 'entries'].includes(methodName)) {
          mapEscaped = true;
          return;
        }
        if (methodName === 'clear') mapReplaced = true;
        if (methodName === 'delete') mapDeletes.push(call);
        if (methodName === 'set') mapWrites.push(call);
      });
      if (mapReplaced || mapEscaped) return false;
      if (mapWrites.length === 0) return true; // No test-side override: retain the production Promise-Map proof.
      if (!manifestWorkerHasGuardedAsyncListenerConsumer(mapName)) return false;
      if (mapWrites.length !== 1) return false;
      const write = mapWrites[0];
      if (write.start < workerBoundary.start || write.end > workerBoundary.end ||
          write.arguments.length !== 2 || write.arguments.some(argument => argument?.type === 'SpreadElement') ||
          write.arguments[0]?.type !== 'Identifier' || write.arguments[1]?.type !== 'Identifier') return false;

      // Cleanup may delete the instrumented entry only from a later worker
      // evaluation for the same test-supplied tab ID, after the test has
      // started the production activation path. A pre-consumer delete, key
      // substitution, or Map.clear remains an invalidating write.
      if (mapDeletes.length) {
        const parents = promiseMapParents;
        const insertionCallback = workerBoundary;
        const insertionEvaluate = parents?.get(insertionCallback);
        const isWorkerEvaluateCall = call => call?.type === 'CallExpression' &&
          call.callee?.type === 'MemberExpression' && !call.callee.computed &&
          call.callee.property?.name === 'evaluate' &&
          call.callee.object?.type === 'Identifier' && call.callee.object.name === 'extensionWorker';
        if (!isWorkerEvaluateCall(insertionEvaluate) ||
            insertionCallback.params?.[0]?.type !== 'Identifier' ||
            bindings.get(write.arguments[0]) !== bindings.get(insertionCallback.params[0]) ||
            insertionEvaluate.arguments[1]?.type !== 'Identifier') return false;
        const testTabIdKey = bindings.get(insertionEvaluate.arguments[1]);
        if (!testTabIdKey) return false;
        let activationStart = null;
        visit(insertionCallback.body, candidate => {
          if (candidate.type === 'CallExpression' && candidate.callee?.type === 'Identifier' &&
              candidate.callee.name === 'ensureContentScriptInTab' &&
              candidate.arguments[0]?.type === 'Identifier' &&
              bindings.get(candidate.arguments[0]) === bindings.get(insertionCallback.params[0]) &&
              candidate.start > write.end) activationStart = activationStart === null
                ? candidate.start : Math.min(activationStart, candidate.start);
        });
        if (activationStart === null) return false;
        for (const deletion of mapDeletes) {
          const deletionCallback = serializedWorkerCallbackBoundary(deletion);
          const deletionEvaluate = deletionCallback && parents?.get(deletionCallback);
          if (!isWorkerEvaluateCall(deletionEvaluate) ||
              deletionCallback.params?.[0]?.type !== 'Identifier' ||
              deletion.arguments.length !== 1 ||
              deletion.arguments[0]?.type !== 'Identifier' ||
              bindings.get(deletion.arguments[0]) !== bindings.get(deletionCallback.params[0]) ||
              deletionEvaluate.arguments[1]?.type !== 'Identifier' ||
              bindings.get(deletionEvaluate.arguments[1]) !== testTabIdKey ||
              deletion.start <= activationStart) return false;
        }
      }

      const tracked = write.arguments[1];
      const trackedKey = bindings.get(tracked);
      if (!trackedKey) return false;
      let declaration = null, reassigned = false, escaped = false;
      const selfIdentityAssertions = [];
      visit(testCallback.body, candidate => {
        if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
            bindings.get(candidate.id) === trackedKey) {
          if (declaration || candidate.init?.type !== 'ObjectExpression' ||
              promiseMapParents?.get(candidate)?.kind !== 'const') reassigned = true;
          else declaration = candidate;
        }
        if (candidate.type === 'AssignmentExpression' && candidate.left?.type === 'Identifier' &&
            bindings.get(candidate.left) === trackedKey) reassigned = true;
        if ((candidate.type === 'AssignmentExpression' || candidate.type === 'UpdateExpression') &&
            candidate.left?.type === 'MemberExpression' &&
            candidate.left.object?.type === 'Identifier' &&
            bindings.get(candidate.left.object) === trackedKey &&
            (candidate.left.computed || ['then', 'catch'].includes(candidate.left.property?.name))) {
          reassigned = true;
        }
        if (candidate.type === 'Identifier' && bindings.get(candidate) === trackedKey) {
          const parent = promiseMapParents?.get(candidate);
          if (parent?.type === 'VariableDeclarator' && parent.id === candidate) return;
          if (candidate === write.arguments[1]) return;
          // The object may refer to itself only for runtime Map-identity
          // assertions inside its own then/catch methods.
          if (declaration?.init && candidate.start >= declaration.init.start &&
              candidate.end <= declaration.init.end) {
            const comparison = parent?.type === 'BinaryExpression' &&
              parent.operator === '===' && parent.right === candidate ? parent : null;
            const mapRead = comparison?.left?.type === 'CallExpression'
              ? comparison.left : null;
            const mapMember = mapRead?.callee;
            const exactIdentityRead = mapMember?.type === 'MemberExpression' &&
              !mapMember.computed && mapMember.property?.name === 'get' &&
              mapMember.object?.type === 'Identifier' &&
              mapMember.object.name === mapName && !bindings.get(mapMember.object) &&
              mapRead.arguments.length === 1 &&
              mapRead.arguments[0]?.type === 'Identifier' &&
              bindings.get(mapRead.arguments[0]) === bindings.get(write.arguments[0]);
            if (exactIdentityRead) {
              selfIdentityAssertions.push(candidate);
              return;
            }
          }
          escaped = true;
        }
      });
      if (!declaration || reassigned || escaped || declaration.start < workerBoundary.start ||
          declaration.end > workerBoundary.end || declaration.end > write.start) return false;

      const properties = new Map((declaration.init.properties || [])
        .filter(property => property?.type === 'Property' && !property.computed &&
          !property.method && property.key?.type === 'Identifier')
        .map(property => [property.key.name, property.value]));
      const thenMethod = properties.get('then'), catchMethod = properties.get('catch');
      if (!thenMethod || !catchMethod ||
          !['ArrowFunctionExpression', 'FunctionExpression'].includes(thenMethod.type) ||
          !['ArrowFunctionExpression', 'FunctionExpression'].includes(catchMethod.type) ||
          thenMethod.params.length !== 2 || catchMethod.params.length !== 1 ||
          thenMethod.params.some(parameter => parameter?.type !== 'Identifier') ||
          catchMethod.params[0]?.type !== 'Identifier') return false;
      const hasOneExactMapIdentityAssertion = method =>
        selfIdentityAssertions.filter(reference =>
          reference.start >= method.body.start && reference.end <= method.body.end
        ).length === 1;
      if (selfIdentityAssertions.length !== 2 ||
          !hasOneExactMapIdentityAssertion(thenMethod) ||
          !hasOneExactMapIdentityAssertion(catchMethod)) return false;

      const isExactWorkerPromiseGate = receiver => {
        if (receiver?.type !== 'Identifier' || !manifestWorkerFile ||
            !nativePromiseIntrinsicsSafeForFile(manifestWorkerFile)) return false;
        const gateKey = bindings.get(receiver);
        if (!gateKey) return false;
        let gateDeclaration = null, invalidUse = false, receiverUseCount = 0;
        visit(testCallback.body, candidate => {
          if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
              bindings.get(candidate.id) === gateKey) {
            if (gateDeclaration || candidate.init?.type !== 'NewExpression' ||
                candidate.init.callee?.type !== 'Identifier' ||
                candidate.init.callee.name !== 'Promise' || bindings.get(candidate.init.callee) ||
                promiseMapParents?.get(candidate)?.kind !== 'const') invalidUse = true;
            else gateDeclaration = candidate;
          }
          if (candidate.type !== 'Identifier' || candidate === gateDeclaration?.id ||
              bindings.get(candidate) !== gateKey) return;
          const member = promiseMapParents?.get(candidate);
          const call = member?.type === 'MemberExpression' && member.object === candidate
            ? promiseMapParents?.get(member) : null;
          const methodName = member?.type === 'MemberExpression' && !member.computed
            ? member.property?.name : null;
          const insideForwarder = [thenMethod, catchMethod].some(forwarder =>
            candidate.start >= forwarder.body.start && candidate.end <= forwarder.body.end);
          if (!insideForwarder || call?.type !== 'CallExpression' || call.callee !== member ||
              !['then', 'catch'].includes(methodName)) {
            invalidUse = true;
            return;
          }
          receiverUseCount++;
        });
        return Boolean(gateDeclaration && !invalidUse && receiverUseCount === 2 &&
          gateDeclaration.start >= workerBoundary.start && gateDeclaration.end <= workerBoundary.end);
      };
      const forwards = (method, methodName, parameterNames) => {
        let matchingCalls = 0, unsafeCalls = false;
        visit(method.body, candidate => {
          if (candidate.type !== 'CallExpression' || candidate.callee?.type !== 'MemberExpression' ||
              candidate.callee.computed || candidate.callee.property?.name !== methodName) return;
          matchingCalls++;
          const receiver = candidate.callee.object;
          if (receiver?.type !== 'Identifier' || !isExactWorkerPromiseGate(receiver) ||
              candidate.arguments.length !== parameterNames.length ||
              candidate.arguments.some((argument, index) =>
                argument?.type !== 'Identifier' || bindings.get(argument) !== bindings.get(parameterNames[index]))) {
            unsafeCalls = true;
          }
        });
        return matchingCalls === 1 && !unsafeCalls;
      };
      const forwardingProof = forwards(thenMethod, 'then', thenMethod.params) &&
        forwards(catchMethod, 'catch', catchMethod.params);
      if (forwardingProof) manifestWorkerTrackedLockMethods.set(testCallback, { thenMethod, catchMethod });
      return forwardingProof;
    };
    // Resolve free callback identifiers inside a verified serialized worker
    // callback against the manifest-selected service worker's top-level
    // lexical function declarations. Do not search arbitrary extension files
    // or nested worker functions: only a unique Program-level declaration in
    // the exact MV3 background target is a cross-realm owner candidate.
    const manifestWorkerFile = (() => {
      const manifestPath = path.join(root, 'extension', 'manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const spec = manifest?.background?.service_worker;
        if (typeof spec !== 'string' || !spec) return null;
        const target = path.resolve(path.dirname(manifestPath), spec);
        return fileSet.has(target) ? target : null;
      } catch { return null; }
    })();
    const serializedWorkerGlobalFunctions = new Map();
    if (manifestWorkerFile) {
      const workerAst = asts.get(manifestWorkerFile);
      const workerBindings = bindingByFile.get(manifestWorkerFile);
      for (const statement of workerAst?.body || []) {
        if (statement.type !== 'FunctionDeclaration' || !statement.id) continue;
        const key = workerBindings?.get(statement.id);
        if (!key || (assignedFunctionWrites.get(manifestWorkerFile + '::' + key) || []).length ||
            assignedFunctionWriteNames.has(manifestWorkerFile + '::' + statement.id.name)) continue;
        if (!serializedWorkerGlobalFunctions.has(statement.id.name)) {
          serializedWorkerGlobalFunctions.set(statement.id.name, []);
        }
        serializedWorkerGlobalFunctions.get(statement.id.name).push({ file: manifestWorkerFile, node: statement, key });
      }
    }
    // Any unique top-level async function in the exact manifest worker returns
    // a native Promise by language semantics. Admit it only when the declaration
    // binding has no observed reassignment; serialized callbacks must still use
    // a free identifier so callback-local shadowing cannot inherit this proof.
    if (file === manifestWorkerFile) {
      for (const [name, candidates] of serializedWorkerGlobalFunctions) {
        if (candidates.length !== 1) continue;
        const candidate = candidates[0];
        if (candidate.node.async !== true ||
            (assignedFunctionWrites.get(manifestWorkerFile + '::' + candidate.key) || []).length ||
            assignedFunctionWriteNames.has(manifestWorkerFile + '::' + name)) continue;
        manifestWorkerNativePromiseFunctionNames.add(name);
      }
    }
    const isNativeChromePromiseApi = expression => {
      if (expression?.type !== 'CallExpression') return false;
      let path = null, arity = null;
      if (expression.callee?.type === 'MemberExpression') {
        let root = expression.callee;
        while (root?.type === 'MemberExpression') {
          if (root.computed) return false;
          root = root.object;
        }
        if (root?.type !== 'Identifier' || root.name !== 'chrome' || bindings.get(root)) return false;
        path = memberPath(expression.callee);
        arity = chromePromiseApiArity.get(path);
        if (chromePromiseApiMutatedAt(path, expression)) return false;
      } else if (expression.callee?.type === 'Identifier') {
        const bound = boundChromePromiseApiBindings.get(bindings.get(expression.callee));
        if (!bound) return false;
        path = bound.path;
        arity = bound.arity;
      } else return false;
      const hasCallbackArgument = expression.arguments.some(argument =>
        argument?.type === 'SpreadElement' ||
        ['ArrowFunctionExpression', 'FunctionExpression'].includes(argument?.type) ||
        (argument?.type === 'Identifier' && Boolean(resolveFunctionOwner(file, argument))));
      return Boolean(arity && !hasCallbackArgument &&
        expression.arguments.length >= arity.min && expression.arguments.length <= arity.max);
    };
    const nativePromiseIntrinsicsSafe = nativePromiseIntrinsicsSafeForFile(file);
    const isNativePromiseFactory = expression => {
      if (!nativePromiseIntrinsicsSafe) return false;
      if (isNativeChromePromiseApi(expression) || isNativeBrowserPromiseApi(expression) || isNativePlaywrightEvaluate(expression)) return true;
      if (expression?.type === 'NewExpression' && expression.callee.type === 'Identifier' &&
          expression.callee.name === 'Promise' && !bindings.get(expression.callee)) return true;
      if (expression?.type !== 'CallExpression' || expression.callee.type !== 'MemberExpression') return false;
      const callee = expression.callee;
      const methodName = callee.computed
        ? staticValue(callee.property, constants, 0, bindings) : callee.property.name;
      return callee.object.type === 'Identifier' && callee.object.name === 'Promise' &&
        !bindings.get(callee.object) &&
        ['resolve', 'reject', 'all', 'allSettled', 'race', 'any'].includes(methodName);
    };
    const isNativePromiseExpression = (expression, depth = 0, useNode = null) => {
      if (!expression || depth > 8) return false;
      if (expression.type === 'ChainExpression') return isNativePromiseExpression(expression.expression, depth + 1, useNode);
      if (expression.type === 'CallExpression' && expression.callee?.type === 'MemberExpression' &&
          !expression.callee.computed && expression.callee.property?.name === 'text' &&
          expression.callee.object?.type === 'Identifier' &&
          nativeBlobTextReceiverIdentifiers.has(expression.callee.object)) return true;
      if (isNativePromiseFactory(expression) || isNativePlaywrightPromiseExpression(expression)) return true;
      if (expression.type === 'LogicalExpression' && expression.operator === '||' &&
          isNativePromiseFactory(expression.right) &&
          expression.left?.type === 'CallExpression' &&
          expression.left.callee?.type === 'MemberExpression' &&
          !expression.left.callee.computed && expression.left.callee.property?.name === 'get' &&
          expression.left.callee.object?.type === 'Identifier' &&
          promiseQueueFallbackMapCandidates.has(bindings.get(expression.left.callee.object))) return true;
      if (expression.type === 'CallExpression') {
        // An async function invocation always returns a native Promise, even
        // when its returned value is a custom thenable (which async semantics
        // assimilate). Accept only an immediately invoked async function or a
        // statically resolved local/imported async function binding.
        const callee = expression.callee;
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(callee?.type) &&
            callee.async === true) return true;
        if (callee?.type === 'Identifier') {
          // A serialized worker callback has no test-realm closure. The exact
          // manifest worker queue proof can additionally establish this one
          // top-level reconciler as Promise-returning, but only for a free
          // identifier (a local same-name binding must never inherit it).
          if (serializedWorkerCallbackBoundary(useNode) && !bindings.get(callee) &&
              manifestWorkerNativePromiseFunctionNames.has(callee.name)) return true;
          const owner = resolveFunctionOwner(file, callee) ||
            crossScriptInitializerFunctionOwners.get(file)?.get(bindings.get(callee));
          let key = bindings.get(callee);
          const seen = new Set();
          // Script/global scopes can omit an identifier binding. In that case
          // the function resolver may use its exact-name fallback; any write
          // to that name must conservatively invalidate the function proof.
          let stable = !assignedFunctionWriteNames.has(file + '::' + callee.name);
          while (key && !seen.has(key)) {
            seen.add(key);
            if ((assignedFunctionWrites.get(file + '::' + key) || []).length) {
              stable = false;
              break;
            }
            key = functionAliasesByFile.get(file)?.get(key);
          }
          if (stable && owner?.node?.async === true) return true;
          if (stable && owner?.file === file && owner.node?.body?.type !== 'BlockStatement' &&
              isNativePromiseExpression(owner.node.body, depth + 1)) return true;
          if (stable && owner?.file === file && owner.node?.body?.type === 'BlockStatement') {
            // A synchronous wrapper is Promise-producing only when its final
            // top-level statement returns and every return owned by the wrapper
            // yields an already proven native Promise. Conditional/early returns
            // are accepted only when explicit and Promise-valued; fallthrough,
            // custom thenables, and nested callback returns remain opaque.
            const parents = parentByFile.get(file);
            const returns = [];
            visit(owner.node.body, child => {
              if (child.type !== 'ReturnStatement') return;
              let parent = parents?.get(child);
              while (parent && parent !== owner.node &&
                  !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(parent.type)) {
                parent = parents.get(parent);
              }
              if (parent === owner.node) returns.push(child);
            });
            const bodyStatements = owner.node.body.body;
            const finalStatement = bodyStatements[bodyStatements.length - 1];
            const hasTerminalReturn = finalStatement?.type === 'ReturnStatement';
            const isGuardedPromiseCacheReturn = statement => {
              const returned = statement.argument;
              if (returned?.type !== 'Identifier') return false;
              const binding = bindings.get(returned);
              if (!binding) return false;
              const initializers = promiseInitializers.get(binding) || [];
              const writes = promiseWrites.get(binding) || [];
              if (initializers.length !== 1 || initializers[0]?.type !== 'Literal' ||
                  initializers[0].value !== null || writes.length !== 1 ||
                  !isNativePromiseExpression(writes[0], depth + 1)) return false;
              const returnIndex = bodyStatements.indexOf(statement);
              if (returnIndex < 1) return false;
              return bodyStatements.slice(0, returnIndex).some(previous => {
                if (previous?.type !== 'IfStatement' || previous.alternate ||
                    previous.test?.type !== 'UnaryExpression' || previous.test.operator !== '!' ||
                    previous.test.argument?.type !== 'Identifier' ||
                    bindings.get(previous.test.argument) !== binding) return false;
                let guardedWrite = false;
                visit(previous.consequent, child => {
                  if (child.type === 'AssignmentExpression' && child.operator === '=' &&
                      child.left?.type === 'Identifier' && bindings.get(child.left) === binding &&
                      child.right === writes[0]) guardedWrite = true;
                });
                return guardedWrite;
              });
            };
            if (hasTerminalReturn && returns.length > 0 &&
                returns.every(statement => statement.argument &&
                  (isNativePromiseExpression(statement.argument, depth + 1) ||
                    (statement === finalStatement && isGuardedPromiseCacheReturn(statement))))) return true;
          }
        }
      }
      if (expression.type === 'CallExpression' && expression.callee.type === 'MemberExpression') {
        const methodName = expression.callee.computed
          ? staticValue(expression.callee.property, constants, 0, bindings) : expression.callee.property.name;
        if (['then', 'catch', 'finally'].includes(methodName)) {
          return isNativePromiseExpression(expression.callee.object, depth + 1, useNode) ||
            Boolean(useNode && isGuardedNativePromiseMapValue(expression.callee.object, useNode));
        }
      }
      if (expression.type === 'Identifier') {
        const binding = bindings.get(expression);
        return nativePromiseBindings.has(binding) ||
          scriptTaggerVmNativePromiseQueueBindings.has(file + '::' + binding);
      }
      return false;
    };
    // A native Promise may cross two separately serialized extensionWorker.evaluate
    // callbacks through one explicitly published worker-global object property.
    // Prove only a single const/new-Promise producer, one object-literal publication,
    // the same Playwright test callback, and no replacement or reflective mutation.
    const isNativeSerializedWorkerGlobalPromiseProperty = (expression, useNode) => {
      if (!nativePromiseIntrinsicsSafe || expression?.type !== 'MemberExpression' || expression.computed) return false;
      const rootExpression = expression.object;
      if (rootExpression?.type !== 'MemberExpression' || rootExpression.computed ||
          rootExpression.object?.type !== 'Identifier' || rootExpression.object.name !== 'globalThis' ||
          bindings.get(rootExpression.object)) return false;
      const rootName = rootExpression.property?.name;
      const promiseName = expression.property?.name;
      if (!rootName || !promiseName) return false;
      const rootPath = 'globalThis.' + rootName;
      const promisePath = rootPath + '.' + promiseName;
      const consumerBoundary = serializedWorkerCallbackBoundary(useNode);
      const consumerTest = playwrightTestCallbackForNode(useNode);
      if (!consumerBoundary || !consumerTest) return false;

      const publications = [];
      visit(ast, candidate => {
        if (candidate.start < useNode.start && candidate.type === 'AssignmentExpression' &&
            candidate.operator === '=' &&
            staticMemberPath(candidate.left, constants, bindings) === rootPath) publications.push(candidate);
      });
      if (publications.length !== 1) return false;
      const publication = publications[0];
      const producerBoundary = serializedWorkerCallbackBoundary(publication);
      if (!producerBoundary || producerBoundary === consumerBoundary ||
          playwrightTestCallbackForNode(publication) !== consumerTest ||
          publication.right?.type !== 'ObjectExpression') return false;
      const properties = publication.right.properties || [];
      if (properties.some(property => property.type !== 'Property' || property.computed ||
          property.kind !== 'init' || property.method || property.shorthand && property.value?.type !== 'Identifier')) return false;
      const propertyKeys = properties.map(property => property.key?.name ?? property.key?.value);
      if (propertyKeys.some(key => typeof key !== 'string') || new Set(propertyKeys).size !== propertyKeys.length) return false;
      const matchingProperties = properties.filter(property =>
        (property.key?.name ?? property.key?.value) === promiseName);
      if (matchingProperties.length !== 1 || matchingProperties[0].value?.type !== 'Identifier') return false;
      const promiseIdentifier = matchingProperties[0].value;
      const promiseKey = bindings.get(promiseIdentifier);
      if (!promiseKey) return false;
      let declaration = null, declarationCount = 0;
      visit(ast, candidate => {
        if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
            bindings.get(candidate.id) === promiseKey) {
          declaration = candidate;
          declarationCount++;
        }
      });
      const declarationStatement = declaration && parentByFile.get(file)?.get(declaration);
      if (declarationCount !== 1 || declarationStatement?.type !== 'VariableDeclaration' ||
          declarationStatement.kind !== 'const' || declaration.init?.type !== 'NewExpression' ||
          declaration.init.callee?.type !== 'Identifier' || declaration.init.callee.name !== 'Promise' ||
          bindings.get(declaration.init.callee) ||
          declaration.start < producerBoundary.start || declaration.end > producerBoundary.end ||
          declaration.end >= publication.start ||
          (assignedFunctionWrites.get(file + '::' + promiseKey) || []).length) return false;

      const aliasKeys = new Set();
      let invalidated = false;
      visit(ast, candidate => {
        if (candidate.start < useNode.start && candidate.type === 'VariableDeclarator' &&
            candidate.id?.type === 'Identifier' && candidate.init?.type === 'MemberExpression' &&
            staticMemberPath(candidate.init, constants, bindings) === rootPath) {
          const key = bindings.get(candidate.id);
          const statement = parentByFile.get(file)?.get(candidate);
          if (!key || statement?.type !== 'VariableDeclaration' || statement.kind !== 'const') invalidated = true;
          else aliasKeys.add(key);
        }
      });
      visit(ast, candidate => {
        if (candidate.start >= useNode.start) return;
        const target = candidate.type === 'AssignmentExpression' ? candidate.left :
          candidate.type === 'UpdateExpression' ? candidate.argument :
          candidate.type === 'UnaryExpression' && candidate.operator === 'delete' ? candidate.argument : null;
        if (target) {
          const targetPath = staticMemberPath(target, constants, bindings);
          if ((targetPath === rootPath && candidate !== publication) || targetPath === promisePath) invalidated = true;
          if (target.type === 'Identifier' && aliasKeys.has(bindings.get(target))) invalidated = true;
          if (target.type === 'MemberExpression' && target.object?.type === 'Identifier' &&
              aliasKeys.has(bindings.get(target.object)) &&
              (target.computed || target.property?.name === promiseName)) invalidated = true;
          if (target.type === 'MemberExpression' && target.object?.type === 'MemberExpression' &&
              staticMemberPath(target.object, constants, bindings) === rootPath && target.computed &&
              staticValue(target.property, constants, 0, bindings) == null) invalidated = true;
        }
        if (candidate.type === 'CallExpression') {
          const calleePath = staticMemberPath(candidate.callee, constants, bindings);
          if (['Object.assign', 'Object.defineProperty', 'Object.defineProperties', 'Reflect.set',
               'Reflect.defineProperty'].includes(calleePath)) {
            const first = candidate.arguments[0];
            if (staticMemberPath(first, constants, bindings) === rootPath ||
                (first?.type === 'Identifier' && aliasKeys.has(bindings.get(first)))) invalidated = true;
          }
        }
        if (candidate.type === 'Identifier' && aliasKeys.has(bindings.get(candidate))) {
          const parent = parentByFile.get(file)?.get(candidate);
          const isAliasDeclaration = parent?.type === 'VariableDeclarator' && parent.id === candidate &&
            parent.init?.type === 'MemberExpression' &&
            staticMemberPath(parent.init, constants, bindings) === rootPath;
          const isAliasReceiver = parent?.type === 'MemberExpression' && parent.object === candidate;
          if (!isAliasDeclaration && !isAliasReceiver) invalidated = true;
        }
        if (candidate.type === 'MemberExpression' && staticMemberPath(candidate, constants, bindings) === rootPath) {
          const parent = parentByFile.get(file)?.get(candidate);
          const allowed = parent?.type === 'MemberExpression' && parent.object === candidate ||
            parent?.type === 'VariableDeclarator' && parent.init === candidate ||
            parent?.type === 'AssignmentExpression' && parent.left === candidate && parent === publication;
          if (!allowed) invalidated = true;
        }
      });
      return !invalidated;
    };
    const promiseWrites = new Map();
    const promiseInitializers = new Map();
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const key = bindings.get(node.id);
        if (!key) return;
        if (!promiseInitializers.has(key)) promiseInitializers.set(key, []);
        if (node.init) promiseInitializers.get(key).push(node.init);
        if (node.init && isNativePromiseFactory(node.init)) nativePromiseBindings.add(key);
      }
      if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left.type === 'Identifier') {
        const key = bindings.get(node.left);
        if (!key) return;
        if (!promiseWrites.has(key)) promiseWrites.set(key, []);
        promiseWrites.get(key).push(node.right);
        if (isNativePromiseFactory(node.right)) nativePromiseBindings.add(key);
      }
    });
    let promiseBindingsChanged = true;
    for (let pass = 0; pass < 8 && promiseBindingsChanged; pass++) {
      promiseBindingsChanged = false;
      visit(ast, node => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
          const key = bindings.get(node.id);
          if (key && isNativePromiseExpression(node.init) && !nativePromiseBindings.has(key)) {
            nativePromiseBindings.add(key);
            promiseBindingsChanged = true;
          }
        }
        if (node.type === 'AssignmentExpression' && node.operator === '=' &&
            node.left.type === 'Identifier' && isNativePromiseExpression(node.right)) {
          const key = bindings.get(node.left);
          if (key && !nativePromiseBindings.has(key)) {
            nativePromiseBindings.add(key);
            promiseBindingsChanged = true;
          }
        }
      });
    }
    // Any observed non-Promise write invalidates that binding. Then remove
    // aliases/chains whose provenance depended on an invalidated binding.
    let invalidationChanged = true;
    for (let pass = 0; pass < 8 && invalidationChanged; pass++) {
      invalidationChanged = false;
      for (const [key, writes] of promiseWrites) {
        if (nativePromiseBindings.has(key) && writes.some(value => !isNativePromiseExpression(value))) {
          nativePromiseBindings.delete(key);
          invalidationChanged = true;
        }
      }
      for (const [key, initializers] of promiseInitializers) {
        if (!nativePromiseBindings.has(key)) continue;
        if (initializers.some(value => !isNativePromiseExpression(value))) {
          nativePromiseBindings.delete(key);
          invalidationChanged = true;
        }
      }
    }
    // An own then/catch/finally/constructor override changes the behavior of
    // a native Promise instance even though its constructor identity is intact.
    // Invalidate that binding and every alias whose initializer depended on it.
    const mutatedPromiseMethodBindings = new Set();
    const promiseMethodNames = new Set(['then', 'catch', 'finally', 'constructor']);
    visit(ast, node => {
      const target = node.type === 'AssignmentExpression' ? node.left :
        node.type === 'UpdateExpression' ? node.argument :
        node.type === 'UnaryExpression' && node.operator === 'delete' ? node.argument : null;
      if (target?.type === 'MemberExpression' && !target.computed &&
          target.object?.type === 'Identifier' && promiseMethodNames.has(target.property?.name)) {
        const key = bindings.get(target.object);
        if (key) mutatedPromiseMethodBindings.add(key);
      }
      if (node.type === 'CallExpression') {
        const path = staticMemberPath(node.callee, constants, bindings);
        const first = node.arguments[0];
        const property = node.arguments[1];
        if (['Object.defineProperty', 'Object.defineProperties', 'Reflect.set',
             'Reflect.defineProperty'].includes(path) &&
            first?.type === 'Identifier' && property?.type === 'Literal' &&
            promiseMethodNames.has(property.value)) {
          const key = bindings.get(first);
          if (key) mutatedPromiseMethodBindings.add(key);
        }
        if (['Object.assign', 'Object.defineProperties'].includes(path) &&
            first?.type === 'Identifier' && node.arguments[1]?.type === 'ObjectExpression') {
          const changesPromiseMethod = node.arguments[1].properties.some(item =>
            item.type === 'Property' &&
            promiseMethodNames.has(item.key?.name ?? item.key?.value));
          const key = bindings.get(first);
          if (changesPromiseMethod && key) mutatedPromiseMethodBindings.add(key);
        }
      }
    });
    for (const key of mutatedPromiseMethodBindings) nativePromiseBindings.delete(key);
    let mutatedAliasInvalidationChanged = true;
    for (let pass = 0; pass < 8 && mutatedAliasInvalidationChanged; pass++) {
      mutatedAliasInvalidationChanged = false;
      for (const [key, initializers] of promiseInitializers) {
        if (!nativePromiseBindings.has(key)) continue;
        if (initializers.some(value => !isNativePromiseExpression(value))) {
          nativePromiseBindings.delete(key);
          mutatedAliasInvalidationChanged = true;
        }
      }
    }
    // The alias candidate pass above is structural and runs before this
    // classifier exists. Validate every initial and replacement value now,
    // with the complete alias family available for fallback-chain analysis.
    for (const family of promiseQueueFallbackMapFamilies) {
      let valuesSafe = true;
      const initialEntries = family.initializer.arguments[0]?.elements || [];
      if (initialEntries.some(entry => !isNativePromiseExpression(entry.elements[1]))) valuesSafe = false;
      visit(ast, use => {
        if (!valuesSafe || use.type !== 'Identifier' || !family.keys.has(bindings.get(use))) return;
        const member = promiseQueueMapParents?.get(use);
        const call = member?.type === 'MemberExpression' && member.object === use &&
          !member.computed && promiseQueueMapParents?.get(member)?.type === 'CallExpression' &&
          promiseQueueMapParents.get(member).callee === member
          ? promiseQueueMapParents.get(member) : null;
        if (call && member.property?.name === 'set' &&
            !isNativePromiseExpression(call.arguments[1])) valuesSafe = false;
      });
      if (!valuesSafe) for (const aliasKey of family.keys) promiseQueueFallbackMapCandidates.delete(aliasKey);
    }
    // Track only non-escaping, const Map instances whose every observed
    // write stores a value already proven to be a native Promise. A get() result
    // may still be undefined, so it is accepted only at a use dominated by a
    // simple truthy guard for that exact local binding.
    const nativePromiseMapBindings = new Set();
    const promiseMapCandidates = new Map();
    const promiseMapParents = parentByFile.get(file);
    visit(ast, node => {
      if (!nativeMapIntrinsicsSafe || node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
          node.init?.type !== 'NewExpression' || node.init.callee?.type !== 'Identifier' ||
          !(node.init.callee.name === 'Map' && !bindings.get(node.init.callee)) &&
            !nativeMapConstructorAliasesByFile.get(file)?.has(bindings.get(node.init.callee)) ||
          (node.init.arguments.length > 1 ||
          (node.init.arguments.length === 1 &&
            (node.init.arguments[0]?.type !== 'ArrayExpression' ||
              node.init.arguments[0].elements.some(entry =>
                entry?.type !== 'ArrayExpression' || entry.elements.length !== 2 ||
                entry.elements.some(value => value?.type === 'SpreadElement')))))) return;
      const key = bindings.get(node.id);
      const declaration = promiseMapParents?.get(node);
      if (key && declaration?.type === 'VariableDeclaration' && declaration.kind === 'const') {
        promiseMapCandidates.set(key, node);
      }
    });
    for (const [key] of promiseMapCandidates) {
      if ((assignedFunctionWrites.get(file + '::' + key) || []).length) continue;
      let safe = true;
      const mapInitializer = promiseMapCandidates.get(key)?.init;
      if (mapInitializer?.arguments.length === 1) {
        const entries = mapInitializer.arguments[0]?.elements || [];
        if (entries.some(entry => entry?.type !== 'ArrayExpression' ||
            entry.elements.length !== 2 || entry.elements[0]?.type === 'SpreadElement' ||
            entry.elements[1]?.type === 'SpreadElement' ||
            !isNativePromiseExpression(entry.elements[1]))) safe = false;
      }
      visit(ast, node => {
        if (!safe || node.type !== 'Identifier' || bindings.get(node) !== key) return;
        const parent = promiseMapParents?.get(node);
        if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
        const call = parent?.type === 'MemberExpression' && parent.object === node &&
          !parent.computed && promiseMapParents?.get(parent)?.type === 'CallExpression' &&
          promiseMapParents.get(parent).callee === parent ? promiseMapParents.get(parent) : null;
        const method = call ? parent.property?.name : null;
        if (!call || !['get', 'set', 'delete', 'has'].includes(method)) {
          safe = false;
          return;
        }
        if (method === 'set' && (call.arguments.length !== 2 ||
            call.arguments.some(argument => argument?.type === 'SpreadElement') ||
            !isNativePromiseExpression(call.arguments[1]))) safe = false;
      });
      if (safe) {
        nativePromiseMapBindings.add(key);
        // Both lock Maps have native-Promise-only production producers.
        // The injection lock is exported to test callbacks only when that
        // exact Playwright test does not install a custom thenable override.
        if (file === manifestWorkerFile && key &&
            ['runtimeContentScriptRegistrationLocks', 'contentScriptInjectionLocks']
              .includes(promiseMapCandidates.get(key)?.id?.name)) {
          manifestWorkerNativePromiseMapNames.add(promiseMapCandidates.get(key).id.name);
        }
      } else promiseQueueFallbackMapCandidates.delete(key);
    }
    // Export the reconciliation queue only when the manifest-selected worker
    // owns its complete, narrowly shaped Promise chain and has no other writes
    // or escapes. This is a mutable scalar binding, not a Map-value proof.
    if (file === manifestWorkerFile && nativePromiseIntrinsicsSafeForFile(file)) {
      const queueName = 'runtimeContentScriptReconciliationQueue';
      const queueDeclarations = [];
      let reconcileFunction = null;
      visit(ast, (node, parent) => {
        if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
            node.id.name === queueName && parent?.type === 'VariableDeclaration' &&
            parent.kind === 'let' && parentByFile.get(file)?.get(parent)?.type === 'Program') {
          queueDeclarations.push(node);
        }
        if (node.type === 'FunctionDeclaration' && node.id?.name === 'reconcileRuntimeContentScriptRegistrations') {
          reconcileFunction = node;
        }
      });
      const queueDeclaration = queueDeclarations.length === 1 ? queueDeclarations[0] : null;
      const queueKey = queueDeclaration && bindings.get(queueDeclaration.id);
      const reconcilerIsTopLevel = reconcileFunction &&
        parentByFile.get(file)?.get(reconcileFunction)?.type === 'Program';
      const initial = queueDeclaration?.init;
      const nativeResolve = initial?.type === 'CallExpression' &&
        initial.callee?.type === 'MemberExpression' && !initial.callee.computed &&
        initial.callee.object?.type === 'Identifier' && initial.callee.object.name === 'Promise' &&
        !bindings.get(initial.callee.object) && initial.callee.property?.name === 'resolve' &&
        initial.arguments.length === 0;
      let queueIdentifierUses = 0, queueAssignments = [];
      visit(ast, node => {
        if (node.type === 'Identifier' && queueKey && bindings.get(node) === queueKey) queueIdentifierUses++;
        if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' &&
            queueKey && bindings.get(node.left) === queueKey) queueAssignments.push(node);
      });
      const assignment = queueAssignments.length === 1 ? queueAssignments[0] : null;
      const operation = assignment?.right;
      const operationKey = (() => {
        if (operation?.type !== 'CallExpression' || operation.callee?.type !== 'MemberExpression' ||
            operation.callee.computed || operation.callee.property?.name !== 'then' ||
            operation.callee.object?.type !== 'Identifier' || operation.arguments.length !== 2 ||
            !operation.arguments.every(argument => ['ArrowFunctionExpression', 'FunctionExpression'].includes(argument?.type))) return null;
        return bindings.get(operation.callee.object);
      })();
      let operationDeclaration = null;
      if (operationKey && reconcileFunction) {
        visit(reconcileFunction.body, node => {
          if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
              bindings.get(node.id) === operationKey) operationDeclaration = node;
        });
      }
      const operationInit = operationDeclaration?.init;
      const queueCatch = operationInit?.type === 'CallExpression' &&
        operationInit.callee?.type === 'MemberExpression' && !operationInit.callee.computed &&
        operationInit.callee.property?.name === 'then' && operationInit.arguments.length === 1 &&
        operationInit.arguments[0]?.type === 'ArrowFunctionExpression' &&
        operationInit.callee.object?.type === 'CallExpression' &&
        operationInit.callee.object.callee?.type === 'MemberExpression' &&
        !operationInit.callee.object.callee.computed &&
        operationInit.callee.object.callee.property?.name === 'catch' &&
        operationInit.callee.object.callee.object?.type === 'Identifier' &&
        bindings.get(operationInit.callee.object.callee.object) === queueKey &&
        operationInit.callee.object.arguments.length === 1 &&
        operationInit.callee.object.arguments[0]?.type === 'ArrowFunctionExpression';
      const operationIsDirectConst = operationDeclaration &&
        promiseMapParents?.get(operationDeclaration)?.kind === 'const' &&
        promiseMapParents?.get(promiseMapParents.get(operationDeclaration)) === reconcileFunction.body;
      // The queued Promise is also returned to callers. Its identity is trusted
      // only while the declaration, queue publication, and return are its
      // complete use set. An alias or own-method write could otherwise let an
      // unknown consumer replace .then/.catch before the queue is published.
      const operationUsesAreClosed = (() => {
        if (!operationKey || !operationDeclaration || !assignment) return false;
        const uses = [];
        visit(ast, node => {
          if (node.type === 'Identifier' && bindings.get(node) === operationKey) uses.push(node);
        });
        const declarationId = operationDeclaration.id;
        const publicationReceiver = assignment.right?.callee?.object;
        const returnUses = uses.filter(reference => {
          const parent = parentByFile.get(file)?.get(reference);
          return parent?.type === 'ReturnStatement' && parent.argument === reference;
        });
        return uses.length === 3 && uses.includes(declarationId) &&
          uses.includes(publicationReceiver) && returnUses.length === 1 &&
          uses.includes(returnUses[0]);
      })();
      const assignmentStatement = assignment && parentByFile.get(file)?.get(assignment);
      const assignmentInReconciler = assignment && reconcileFunction &&
        assignmentStatement?.type === 'ExpressionStatement' &&
        parentByFile.get(file)?.get(assignmentStatement) === reconcileFunction.body &&
        assignment.left?.type === 'Identifier' &&
        assignment.right?.type === 'CallExpression' &&
        assignment.right.callee?.type === 'MemberExpression' &&
        !assignment.right.callee.computed && assignment.right.callee.property?.name === 'then' &&
        assignment.right.callee.object?.type === 'Identifier' &&
        bindings.get(assignment.right.callee.object) === operationKey &&
        assignment.right.arguments.length === 2 &&
        assignment.right.arguments.every(argument =>
          argument?.type === 'ArrowFunctionExpression' &&
          argument.body?.type === 'Identifier' && argument.body.name === 'undefined' &&
          !bindings.get(argument.body)) &&
        (() => {
          let parent = parentByFile.get(file)?.get(assignment);
          while (parent && parent !== reconcileFunction) parent = parentByFile.get(file)?.get(parent);
          return parent === reconcileFunction;
        })();
      const reconcilerReturnsOnlyOperation = (() => {
        if (!reconcileFunction?.body?.body) return false;
        const returns = [];
        visit(reconcileFunction.body, node => {
          if (node.type !== 'ReturnStatement') return;
          let owner = parentByFile.get(file)?.get(node);
          while (owner && owner !== reconcileFunction &&
              !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(owner.type)) {
            owner = parentByFile.get(file)?.get(owner);
          }
          if (owner === reconcileFunction) returns.push(node);
        });
        return returns.length === 1 && returns[0].argument?.type === 'Identifier' &&
          bindings.get(returns[0].argument) === operationKey;
      })();
      if (queueKey && nativeResolve && reconcilerIsTopLevel && operationKey &&
          operationIsDirectConst && operationUsesAreClosed && queueCatch && assignmentInReconciler &&
          queueIdentifierUses === 3) {
        manifestWorkerNativePromiseBindingNames.add(queueName);
        if (reconcilerReturnsOnlyOperation) {
          manifestWorkerNativePromiseFunctionNames.add(reconcileFunction.id.name);
        }
      }
    }
    let fallbackInvalidationChanged = true;
    for (let pass = 0; pass < 8 && fallbackInvalidationChanged; pass++) {
      fallbackInvalidationChanged = false;
      for (const [key, writes] of promiseWrites) {
        if (nativePromiseBindings.has(key) && writes.some(value => !isNativePromiseExpression(value))) {
          nativePromiseBindings.delete(key);
          fallbackInvalidationChanged = true;
        }
      }
      for (const [key, initializers] of promiseInitializers) {
        if (nativePromiseBindings.has(key) &&
            initializers.some(value => !isNativePromiseExpression(value))) {
          nativePromiseBindings.delete(key);
          fallbackInvalidationChanged = true;
        }
      }
    }
    const isGuardedNativePromiseMapValue = (valueExpression, useNode) => {
      let getCall = null;
      if (valueExpression?.type === 'CallExpression') {
        getCall = valueExpression;
      } else if (valueExpression?.type === 'Identifier') {
        const valueKey = bindings.get(valueExpression);
        if (!valueKey || (assignedFunctionWrites.get(file + '::' + valueKey) || []).length) return false;
        const initializers = promiseInitializers.get(valueKey) || [];
        if (initializers.length !== 1) return false;
        getCall = initializers[0];
      } else return false;
      if (getCall?.type !== 'CallExpression' || getCall.callee?.type !== 'MemberExpression' ||
          getCall.callee.computed || getCall.callee.property?.name !== 'get' ||
          getCall.callee.object?.type !== 'Identifier' || getCall.arguments.length !== 1 ||
          getCall.arguments.some(argument => argument?.type === 'SpreadElement')) return false;
      const getMap = bindings.get(getCall.callee.object);
      if (!getMap || !nativePromiseMapBindings.has(getMap)) return false;
      const getKey = getCall.arguments[0];
      const keyIdentity = (expression, seen = new Set()) => {
        if (expression?.type === 'Identifier' && expression.name === 'NaN' &&
            !bindings.get(expression)) return 'primitive:number:NaN';
        if (expression?.type === 'UnaryExpression' &&
            ['+', '-'].includes(expression.operator) &&
            expression.argument?.type === 'Identifier' &&
            expression.argument.name === 'NaN' && !bindings.get(expression.argument)) {
          return 'primitive:number:NaN';
        }
        if (expression?.type === 'UnaryExpression' &&
            ['+', '-'].includes(expression.operator) &&
            expression.argument?.type === 'Literal' &&
            typeof expression.argument.value === 'number') {
          const value = expression.operator === '-' ? -expression.argument.value : +expression.argument.value;
          // Map uses SameValueZero for primitive keys, so +0 and -0 share identity.
          return 'primitive:number:' + String(value === 0 ? 0 : value);
        }
        if (expression?.type === 'UnaryExpression' && expression.operator === '-' &&
            expression.argument?.type === 'Literal' &&
            typeof expression.argument.bigint === 'string') {
          // ESTree parsers encode BigInt literals in the bigint field rather than value.
          return 'primitive:bigint:' + String(-BigInt(expression.argument.bigint));
        }
        if (expression?.type === 'Literal' && typeof expression.bigint === 'string') {
          return 'primitive:bigint:' + expression.bigint;
        }
        if (expression?.type === 'UnaryExpression' && expression.operator === '-' &&
            expression.argument?.type === 'Literal' &&
            typeof expression.argument.value === 'bigint') {
          return 'primitive:bigint:' + String(-expression.argument.value);
        }
        if (expression?.type === 'Literal') {
          const value = expression.value;
          if (typeof value === 'number' && Number.isNaN(value)) return 'primitive:number:NaN';
          if (typeof value === 'number' && value === 0) return 'primitive:number:0';
          return 'primitive:' + typeof value + ':' + String(value);
        }
        if (expression?.type !== 'Identifier') return null;
        const key = bindings.get(expression);
        if (!key) return null;
        if (seen.has(key)) return null;
        seen.add(key);
        let declaration = null, unsafe = false;
        const targetContainsBinding = target => {
          if (!target) return false;
          if (target.type === 'Identifier') return bindings.get(target) === key;
          if (target.type === 'RestElement') return targetContainsBinding(target.argument);
          if (target.type === 'AssignmentPattern') return targetContainsBinding(target.left);
          if (target.type === 'ArrayPattern') return target.elements.some(targetContainsBinding);
          if (target.type === 'ObjectPattern') return target.properties.some(property =>
            property.type === 'RestElement' ? targetContainsBinding(property.argument) :
              targetContainsBinding(property.value));
          return false;
        };
        visit(ast, node => {
          if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
              bindings.get(node.id) === key) {
            const parent = promiseMapParents?.get(node);
            if (parent?.type !== 'VariableDeclaration' || parent.kind !== 'const' || declaration) unsafe = true;
            else declaration = node;
          }
          if (node.type === 'AssignmentExpression' && targetContainsBinding(node.left)) unsafe = true;
          if (node.type === 'UpdateExpression' && targetContainsBinding(node.argument)) unsafe = true;
          if (['ForInStatement', 'ForOfStatement'].includes(node.type) &&
              targetContainsBinding(node.left)) unsafe = true;
        });
        if (unsafe) return null;
        if (!declaration) return 'binding:' + key;
        if (!declaration.init) return null;
        if (declaration.init.type === 'Identifier') return keyIdentity(declaration.init, seen);
        if (declaration.init.type === 'Literal') return keyIdentity(declaration.init, seen);
        // A const initialized with an object-producing expression has stable
        // identity for this binding; aliases resolve back to this same token.
        return 'binding:' + key;
      };
      const sameKey = (left, right) => {
        const leftIdentity = keyIdentity(left), rightIdentity = keyIdentity(right);
        return leftIdentity !== null && rightIdentity !== null &&
          leftIdentity === rightIdentity;
      };
      let current = useNode, crossedFunctionBoundary = false;
      while (current) {
        const parent = promiseMapParents?.get(current);
        if (parent && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(parent.type)) {
          crossedFunctionBoundary = true;
        }
        if (parent?.type === 'IfStatement' && parent.consequent === current && !crossedFunctionBoundary) {
          const test = parent.test;
          if (valueExpression.type === 'Identifier' && test?.type === 'Identifier' &&
              bindings.get(test) === bindings.get(valueExpression)) return true;
          if (valueExpression.type === 'Identifier' && test?.type === 'LogicalExpression' &&
              test.operator === '&&' && test.left?.type === 'Identifier' &&
              bindings.get(test.left) === bindings.get(valueExpression)) return true;
          // A Map.has(key) guard must dominate the actual get(key), not merely
          // the later callback use. A cached get from before the guard, a
          // deferred closure, or a delete between has/get invalidates presence.
          const getInsideConsequent = Number.isInteger(getCall.start) &&
            Number.isInteger(getCall.end) && Number.isInteger(parent.consequent.start) &&
            Number.isInteger(parent.consequent.end) &&
            getCall.start >= parent.consequent.start && getCall.end <= parent.consequent.end;
          if (test?.type === 'CallExpression' && test.callee?.type === 'MemberExpression' &&
              !test.callee.computed && test.callee.property?.name === 'has' &&
              test.callee.object?.type === 'Identifier' &&
              bindings.get(test.callee.object) === getMap &&
              test.arguments.length === 1 && sameKey(test.arguments[0], getKey) &&
              getInsideConsequent && test.end < getCall.start) {
            let invalidated = false;
            visit(ast, mutation => {
              if (invalidated || mutation.type !== 'CallExpression' ||
                  mutation.start <= test.end || mutation.start >= getCall.start ||
                  mutation.callee?.type !== 'MemberExpression' || mutation.callee.computed ||
                  mutation.callee.object?.type !== 'Identifier' ||
                  bindings.get(mutation.callee.object) !== getMap) return;
              if (['set', 'delete', 'clear'].includes(mutation.callee.property?.name)) {
                invalidated = true;
                return;
              }
              // Intrinsic Map mutation can bypass the instance-member shape
              // above. Treat direct call/apply and Reflect.apply invocations
              // of Map.prototype mutators as mutations of this exact Map.
              const mutationPath = staticMemberPath(mutation.callee, constants, bindings);
              const intrinsicMutation = /^Map\.prototype\.(?:set|delete|clear)\.(?:call|apply)$/.test(mutationPath || '');
              if (intrinsicMutation && mutation.arguments[0]?.type === 'Identifier' &&
                  bindings.get(mutation.arguments[0]) === getMap) {
                invalidated = true;
                return;
              }
              if (mutationPath === 'Reflect.apply' &&
                  /^Map\.prototype\.(?:set|delete|clear)$/.test(
                    staticMemberPath(mutation.arguments[0], constants, bindings) || '') &&
                  mutation.arguments[1]?.type === 'Identifier' &&
                  bindings.get(mutation.arguments[1]) === getMap) {
                invalidated = true;
              }
            });
            if (!invalidated) return true;
          }
        }
        current = parent;
      }
      return false;
    };
    const isManifestWorkerPromiseBindingValue = (valueExpression, useNode) => {
      if (valueExpression?.type !== 'Identifier' || !serializedWorkerCallbackBoundary(useNode)) return false;
      const valueKey = bindings.get(valueExpression);
      if (!valueKey || useNode.type !== 'CallExpression' ||
          useNode.callee?.type !== 'MemberExpression' || useNode.callee.object !== valueExpression ||
          useNode.callee.property?.name !== 'catch' || useNode.callee.computed) return false;
      let declaration = null, unsafeAlias = false, aliasUses = 0;
      visit(ast, candidate => {
        if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
            bindings.get(candidate.id) === valueKey) {
          if (declaration || candidate.init?.type !== 'Identifier' ||
              candidate.init.name !== 'runtimeContentScriptReconciliationQueue' ||
              bindings.get(candidate.init) ||
              !manifestWorkerNativePromiseBindingNames.has(candidate.init.name) ||
              promiseMapParents?.get(candidate)?.kind !== 'const') unsafeAlias = true;
          else declaration = candidate;
        }
        if (candidate.type === 'AssignmentExpression' && candidate.left?.type === 'Identifier' &&
            bindings.get(candidate.left) === valueKey) unsafeAlias = true;
        if (candidate.type === 'Identifier' && bindings.get(candidate) === valueKey) {
          const parent = promiseMapParents?.get(candidate);
          if (parent?.type === 'VariableDeclarator' && parent.id === candidate) return;
          if (parent?.type === 'MemberExpression' && parent.object === candidate &&
              parent.property?.name === 'catch' && promiseMapParents?.get(parent) === useNode) {
            aliasUses++;
            return;
          }
          if (parent?.type === 'BinaryExpression' && parent.operator === '===' &&
              ((parent.left === candidate && parent.right?.type === 'Identifier' &&
                parent.right.name === 'runtimeContentScriptReconciliationQueue' && !bindings.get(parent.right)) ||
               (parent.right === candidate && parent.left?.type === 'Identifier' &&
                parent.left.name === 'runtimeContentScriptReconciliationQueue' && !bindings.get(parent.left)))) {
            aliasUses++;
            return;
          }
          unsafeAlias = true;
        }
      });
      return !unsafeAlias && declaration &&
        declaration.init?.name === 'runtimeContentScriptReconciliationQueue' &&
        declaration.start >= serializedWorkerCallbackBoundary(useNode).start &&
        declaration.end <= serializedWorkerCallbackBoundary(useNode).end && aliasUses === 2;
    };
    const isManifestWorkerPromiseMapGetValue = (valueExpression, useNode) => {
      if (valueExpression?.type !== 'Identifier' || !serializedWorkerCallbackBoundary(useNode)) return false;
      const valueKey = bindings.get(valueExpression);
      if (!valueKey) return false;
      const boundary = serializedWorkerCallbackBoundary(useNode);
      const testCallback = playwrightTestCallbackForNode(useNode);
      if (!testCallback) return false;
      let declaration = null, unsafe = false, guardUses = 0, consumerUses = 0;
      visit(ast, candidate => {
        if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
            bindings.get(candidate.id) === valueKey) {
          if (declaration || promiseMapParents?.get(candidate)?.kind !== 'const') unsafe = true;
          else declaration = candidate;
        }
        if (candidate.type === 'AssignmentExpression' && candidate.left?.type === 'Identifier' &&
            bindings.get(candidate.left) === valueKey) unsafe = true;
        if (candidate.type === 'Identifier' && bindings.get(candidate) === valueKey) {
          const parent = promiseMapParents?.get(candidate);
          if (parent?.type === 'VariableDeclarator' && parent.id === candidate) return;
          if (parent?.type === 'IfStatement' && parent.test === candidate) {
            guardUses++;
            return;
          }
          if (parent?.type === 'MemberExpression' && parent.object === candidate &&
              !parent.computed && ['then', 'catch'].includes(parent.property?.name) &&
              promiseMapParents?.get(parent)?.type === 'CallExpression' &&
              promiseMapParents.get(parent).callee === parent) {
            consumerUses++;
            return;
          }
          unsafe = true;
        }
      });
      const initializer = declaration?.init;
      const getCall = initializer?.type === 'CallExpression' ? initializer : null;
      const mapObject = getCall?.callee?.type === 'MemberExpression'
        ? getCall.callee.object : null;
      const mapName = mapObject?.type === 'Identifier' ? mapObject.name : null;
      const safe = !unsafe && declaration && guardUses === 1 && consumerUses === 1 &&
        declaration.start >= boundary.start && declaration.end <= boundary.end &&
        getCall?.callee?.type === 'MemberExpression' && !getCall.callee.computed &&
        getCall.callee.property?.name === 'get' && mapObject?.type === 'Identifier' &&
        !bindings.get(mapObject) && getCall.arguments.length === 1 &&
        !getCall.arguments.some(argument => argument?.type === 'SpreadElement') &&
        manifestWorkerPromiseMapSafeForTestUse(mapName, useNode);
      if (safe && manifestWorkerHasGuardedAsyncListenerConsumer(mapName)) {
        const methods = manifestWorkerTrackedLockMethods.get(testCallback);
        for (const parameter of methods?.thenMethod?.params || []) {
          if (parameter?.type === 'Identifier') {
            const parameterKey = bindings.get(parameter);
            if (parameterKey) promiseResolverBindings.add(file + '::' + parameterKey);
          }
        }
        for (const parameter of methods?.catchMethod?.params || []) {
          if (parameter?.type === 'Identifier') {
            const parameterKey = bindings.get(parameter);
            if (parameterKey) promiseHandlerBindings.add(file + '::' + parameterKey);
          }
        }
      }
      return Boolean(safe);
    };
    // The real lifecycle test does not synthesize a second Map.get consumer:
    // its tracked lock is consumed by the production tabs.onUpdated listener.
    // Prove the test-side adapter at its own gate forwarding calls, then bind
    // only the exact method parameters that reach native Promise.then/catch.
    visit(ast, candidate => {
      if (candidate.type !== 'CallExpression' ||
          candidate.callee?.type !== 'MemberExpression' || candidate.callee.computed ||
          !['then', 'catch'].includes(candidate.callee.property?.name)) return;
      const testCallback = playwrightTestCallbackForNode(candidate);
      if (!testCallback || !serializedWorkerCallbackBoundary(candidate)) return;
      const parents = parentByFile.get(file);
      let current = candidate, methodProperty = null;
      while (current) {
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(current.type)) {
          const parent = parents?.get(current);
          if (parent?.type === 'Property' && parent.value === current &&
              !parent.computed && ['then', 'catch'].includes(parent.key?.name)) {
            methodProperty = parent;
            break;
          }
        }
        current = parents?.get(current);
      }
      if (!methodProperty ||
          !manifestWorkerPromiseMapSafeForTestUse('contentScriptInjectionLocks', candidate)) return;
      const methods = manifestWorkerTrackedLockMethods.get(testCallback);
      const methodName = methodProperty.key.name;
      const method = methods?.[methodName === 'then' ? 'thenMethod' : 'catchMethod'];
      if (!method || methodProperty.value !== method) return;
      const targetBindings = methodName === 'then' ? promiseResolverBindings : promiseHandlerBindings;
      for (const parameter of method.params || []) {
        if (parameter?.type !== 'Identifier') continue;
        const key = bindings.get(parameter);
        if (key) targetBindings.add(file + '::' + key);
      }
    });
    // Once the exact Map value and its sole producer are proven, carry
    // callback ownership through the tracked object's own then/catch methods.
    // The consumer must be a guarded Map.get value and the method parameters
    // must receive the exact callbacks at that consumer callsite.
    visit(ast, candidate => {
      if (candidate.type !== 'CallExpression' ||
          candidate.callee?.type !== 'MemberExpression' || candidate.callee.computed ||
          !['then', 'catch'].includes(candidate.callee.property?.name) ||
          candidate.callee.object?.type !== 'Identifier') return;
      if (!isManifestWorkerPromiseMapGetValue(candidate.callee.object, candidate)) return;
      const testCallback = playwrightTestCallbackForNode(candidate);
      const methods = testCallback && manifestWorkerTrackedLockMethods.get(testCallback);
      const method = methods?.[candidate.callee.property.name === 'then' ? 'thenMethod' : 'catchMethod'];
      if (!method || method.params.length !== candidate.arguments.length) return;
      for (let index = 0; index < method.params.length; index++) {
        const parameter = method.params[index], argument = candidate.arguments[index];
        if (parameter?.type !== 'Identifier' ||
            !['Identifier', 'ArrowFunctionExpression', 'FunctionExpression'].includes(argument?.type)) continue;
        const parameterKey = bindings.get(parameter);
        if (!parameterKey) continue;
        let owner = null;
        if (argument.type === 'Identifier') {
          const argumentKey = bindings.get(argument);
          owner = argumentKey && functionDefs.get(file + '::' + argumentKey);
        } else owner = { file, key: 'function@' + argument.loc.start.line, node: argument };
        if (owner) {
          addCallbackOwner(file + '::' + parameterKey, owner.file + '::' + owner.key, owner);
        } else if (argument.type === 'Identifier') {
          const sourceKey = bindings.get(argument);
          const sourceSlot = sourceKey && file + '::' + sourceKey;
          if (sourceSlot && parameterSlots.has(sourceSlot)) {
            const sourceOwners = callbackParameterOwners.get(sourceSlot);
            if (sourceOwners?.size) {
              for (const [ownerKey, sourceOwner] of sourceOwners) {
                addCallbackOwner(file + '::' + parameterKey, ownerKey, sourceOwner);
              }
            } else {
              addCallbackOwner(file + '::' + parameterKey, '[unresolved-map-consumer]', { unresolved: true });
            }
          }
        }
      }
    });
    const isManifestWorkerPromiseMapValue = (valueExpression, useNode) => {
      if (valueExpression?.type !== 'Identifier' || !serializedWorkerCallbackBoundary(useNode)) return false;
      const valueKey = bindings.get(valueExpression);
      if (!valueKey) return false;
      let callback = null, current = useNode;
      while (current) {
        const parent = promiseMapParents?.get(current);
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(parent?.type)) {
          const call = promiseMapParents?.get(parent);
          if (call?.type === 'CallExpression' && call.arguments.includes(parent) &&
              call.callee?.type === 'MemberExpression' && !call.callee.computed &&
              call.callee.property?.name === 'map') {
            callback = parent;
            const parameter = callback.params?.[0];
            if (parameter?.type !== 'Identifier' || bindings.get(parameter) !== valueKey ||
                parameterIsReassigned(file, callback, valueKey)) return false;
            const pending = call.callee.object;
            const boundary = serializedWorkerCallbackBoundary(useNode);
            if (pending?.type === 'ArrayExpression') {
              const spreads = pending.elements.filter(element => element?.type === 'SpreadElement');
              if (spreads.length !== 1 || pending.elements.length !== 1) return false;
              const valuesCall = spreads[0].argument;
              return boundary && valuesCall?.type === 'CallExpression' &&
                valuesCall.callee?.type === 'MemberExpression' && !valuesCall.callee.computed &&
                valuesCall.callee.property?.name === 'values' &&
                valuesCall.callee.object?.type === 'Identifier' &&
                !bindings.get(valuesCall.callee.object) &&
                manifestWorkerPromiseMapSafeForTestUse(valuesCall.callee.object.name, useNode);
            }
            if (pending?.type !== 'Identifier') return false;
            const pendingKey = bindings.get(pending);
            if (!pendingKey) return false;
            let pendingDeclaration = null, unsafePending = false, pendingMapUses = 0;
            visit(ast, candidate => {
              if (candidate.type === 'VariableDeclarator' && candidate.id?.type === 'Identifier' &&
                  bindings.get(candidate.id) === pendingKey) {
                if (pendingDeclaration || promiseMapParents?.get(candidate)?.kind !== 'const') unsafePending = true;
                else pendingDeclaration = candidate;
              }
              if (candidate.type === 'AssignmentExpression' && candidate.left?.type === 'Identifier' &&
                  bindings.get(candidate.left) === pendingKey) unsafePending = true;
              if (candidate.type === 'Identifier' && bindings.get(candidate) === pendingKey) {
                const useParent = promiseMapParents?.get(candidate);
                if (useParent?.type === 'VariableDeclarator' && useParent.id === candidate) return;
                const mapCall = useParent?.type === 'MemberExpression' && useParent.object === candidate &&
                  !useParent.computed && useParent.property?.name === 'map' &&
                  promiseMapParents?.get(useParent)?.type === 'CallExpression' &&
                  promiseMapParents.get(useParent).callee === useParent;
                const lengthRead = useParent?.type === 'MemberExpression' && useParent.object === candidate &&
                  !useParent.computed && useParent.property?.name === 'length' &&
                  promiseMapParents?.get(useParent)?.type !== 'AssignmentExpression' &&
                  promiseMapParents?.get(useParent)?.type !== 'UpdateExpression';
                if (mapCall) pendingMapUses++;
                else if (!lengthRead) unsafePending = true;
              }
            });
            if (unsafePending || pendingMapUses !== 1 || !pendingDeclaration ||
                pendingDeclaration.init?.type !== 'ArrayExpression') return false;
            const spreads = pendingDeclaration.init.elements.filter(element => element?.type === 'SpreadElement');
            if (spreads.length !== 1 || pendingDeclaration.init.elements.length !== 1) return false;
            const valuesCall = spreads[0].argument;
            if (valuesCall?.type !== 'CallExpression' || valuesCall.callee?.type !== 'MemberExpression' ||
                valuesCall.callee.computed || valuesCall.callee.property?.name !== 'values' ||
                valuesCall.callee.object?.type !== 'Identifier' ||
                bindings.get(valuesCall.callee.object) ||
                !manifestWorkerPromiseMapSafeForTestUse(valuesCall.callee.object.name, useNode)) return false;
            return boundary && pendingDeclaration.start >= boundary.start &&
              pendingDeclaration.end <= boundary.end;
          }
        }
        current = parent;
      }
      return false;
    };
    const isManifestWorkerTrackedLockPromiseChain = node => {
      const catchCall = node?.type === 'CallExpression' &&
        node.callee?.type === 'MemberExpression' && !node.callee.computed &&
        node.callee.property?.name === 'then' &&
        node.callee.object?.type === 'CallExpression'
        ? node.callee.object : null;
      const catchReceiver = catchCall?.callee?.type === 'MemberExpression' &&
        !catchCall.callee.computed && catchCall.callee.property?.name === 'catch'
        ? catchCall.callee.object : null;
      if (catchReceiver?.type !== 'Identifier' ||
          !isManifestWorkerPromiseMapGetValue(catchReceiver, catchCall)) return false;
      const testCallback = playwrightTestCallbackForNode(catchCall);
      const methods = testCallback && manifestWorkerTrackedLockMethods.get(testCallback);
      return Boolean(methods?.catchMethod && catchCall.arguments.length === methods.catchMethod.params.length);
    };
    const nativePromiseMethod = node => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return false;
      const methodName = node.callee.computed
        ? staticValue(node.callee.property, constants, 0, bindings) : node.callee.property.name;
      return ['then', 'catch', 'finally'].includes(methodName) &&
        (isNativePromiseExpression(node.callee.object, 0, node) ||
          isNativeSerializedWorkerGlobalPromiseProperty(node.callee.object, node) ||
          isGuardedNativePromiseMapValue(node.callee.object, node) ||
          isManifestWorkerPromiseMapGetValue(node.callee.object, node) ||
          isManifestWorkerTrackedLockPromiseChain(node) ||
          isManifestWorkerPromiseMapValue(node.callee.object, node) ||
          isManifestWorkerPromiseBindingValue(node.callee.object, node));
    };
    const opaqueThenableMethod = node => {
      if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return false;
      const methodName = node.callee.computed
        ? staticValue(node.callee.property, constants, 0, bindings) : node.callee.property.name;
      return ['then', 'catch', 'finally'].includes(methodName) &&
        !nativePromiseMethod(node);
    };
const callbackRecord = (callback, api, line, expression, sourceNode = null, certaintyOverride = null, receiverMetadata = null) => {
      const sourceColumn = sourceNode?.loc?.start?.column ?? null;
      const sourceOffset = Number.isInteger(sourceNode?.start) ? sourceNode.start : null;
      // Chrome's runtime message listener contract supplies sendResponse as
      // its third callback parameter. Mark only that exact API contract; a
      // similarly named parameter in an arbitrary function is not external.
      let callbackName = null, callbackTarget = null, callbackTargets = [];
      let certainty = 'unresolved-callback-owner', knownExternalCallback = false, unresolvedCallbackOwner = false;
      if (callback?.type === 'Identifier') {
        callbackName = callback.name;
        let callbackKey = bindings.get(callback);
        const seenCallbackAliases = new Set();
        const precomputedCallbackAliases = functionAliasesByFile.get(file);
        while (callbackKey && !seenCallbackAliases.has(callbackKey) &&
            (aliases.has(callbackKey) || precomputedCallbackAliases?.has(callbackKey))) {
          seenCallbackAliases.add(callbackKey);
          callbackKey = aliases.get(callbackKey) ?? precomputedCallbackAliases?.get(callbackKey);
        }
        let resolvedKey = callbackKey;
        let definition = callbackKey && (functionDefs.get(file + '::' + callbackKey) ||
          crossScriptInitializerFunctionOwners.get(file)?.get(callbackKey));
        const serializedBoundary = serializedWorkerCallbackBoundary(callback);
        // A callback declaration in the Playwright test realm is not callable
        // from the serialized worker function. Discard it before looking for
        // a worker-global owner; callback-local declarations remain eligible.
        if (serializedBoundary && definition &&
            !(definition.node.start >= serializedBoundary.start &&
              definition.node.end <= serializedBoundary.end)) {
          definition = null;
          callbackKey = null;
        }
        // A verified extensionWorker.evaluate callback has no closure over
        // the Playwright spec. If it has no in-callback owner, consult only
        // the exact manifest worker's unique top-level function declaration.
        // Local declarations/shadowing retain precedence; absent or ambiguous
        // worker names remain unresolved.
        if (serializedBoundary && !definition && !callbackKey) {
          const workerOwners = serializedWorkerGlobalFunctions.get(callback.name) || [];
          if (workerOwners.length === 1) {
            definition = workerOwners[0];
            resolvedKey = workerOwners[0].key;
          }
        }
        const boundOwner = callbackKey && boundCallbackOwners.get(callbackKey);
        if (boundOwner) {
          resolvedKey = boundOwner.key;
          definition = boundOwner;
        }
        if (definition?.assignmentNode) {
          const useBlock = nearestCallbackBlock(callback);
          const invalidatedBeforeUse = (definition.nullClearNodes || []).some(clearNode =>
            nearestCallbackBlock(clearNode) === useBlock &&
            clearNode.start > definition.assignmentNode.start && clearNode.start < callback.start);
          if (definition.assignmentNode.start >= callback.start ||
              nearestCallbackBlock(definition.assignmentNode) !== useBlock ||
              invalidatedBeforeUse) definition = null;
        }
        // ESLint scope can leave a callback identifier unresolved in unusual
        // script/global scopes. Keep the fallback local to this source file
        // and exact function name; never resolve by repository-wide spelling.
        if (!definition && !callbackKey && !serializedBoundary) {
          const sameFileMatches = [...functionDefs].filter(([key, candidate]) =>
            candidate.file === file &&
            (candidate.node.id?.name === callback.name || key.startsWith(file + '::' + callback.name + '@')));
          if (sameFileMatches.length === 1) {
            const [key, candidate] = sameFileMatches[0];
            definition = candidate;
            resolvedKey = key.slice(file.length + 2);
          }
        }
        if (definition) {
          callbackTarget = rel(root, definition.file) + '::' + resolvedKey;
          callbackTargets = [callbackTarget];
          certainty = 'resolved-function-binding';
        } else if (callbackKey && externalCallbackParameterBindings.has(file + '::' + callbackKey)) {
          callbackName = '[external API callback parameter]';
          certainty = 'resolved-external-api-callback-parameter';
          knownExternalCallback = true;
        } else if (callbackKey && promiseResolverBindings.has(file + '::' + callbackKey)) {
          // Promise constructors and verified async thenable assimilation
          // provide native resolve/reject functions at these exact bindings.
          callbackName = '[Promise resolver]';
          certainty = 'resolved-promise-resolver';
          knownExternalCallback = true;
        } else if (callbackKey && promiseHandlerBindings.has(file + '::' + callbackKey)) {
          // A verified tracked-lock catch adapter forwards this exact argument
          // to the native Promise gate's rejection-handler slot.
          callbackName = '[native Promise rejection handler]';
          certainty = 'resolved-native-promise-handler';
          knownExternalCallback = true;
        } else if (callbackKey) {
          const owners = callbackParameterOwners.get(file + '::' + callbackKey);
          if (owners?.size) {
            const knownOwners = [...owners.values()].filter(owner => owner && !owner.unresolved);
            const hasUnknownOwner = [...owners.values()].some(owner => !owner || owner.unresolved);
            callbackTargets = knownOwners.map(owner => rel(root, owner.file) + '::' + owner.key);
            if (callbackTargets.length) {
              callbackName = '[interprocedural callback argument]';
              callbackTarget = callbackTargets.length === 1 ? callbackTargets[0] : null;
              certainty = callbackTargets.length === 1
                ? 'resolved-interprocedural-callback-argument'
                : 'resolved-multiple-interprocedural-callback-arguments';
              if (hasUnknownOwner) {
                certainty = 'partially-resolved-interprocedural-callback-arguments';
                unresolvedCallbackOwner = true;
              }
            } else if (hasUnknownOwner) {
              unresolvedCallbackOwner = true;
            }
          }
        }
        const objectOwners = listenerObjectParameterOwners.get(file + '::' + callbackKey);
        const namedObjectOwner = listenerObjectOwners.get(file + '::' + callbackKey);
        const resolvedObjectOwners = objectOwners || (namedObjectOwner
          ? new Map([[namedObjectOwner.file + '::' + namedObjectOwner.key, namedObjectOwner]]) : null);
        if (resolvedObjectOwners?.size) {
          const knownOwners = [...resolvedObjectOwners.values()].filter(owner => owner && !owner.unresolved);
          const hasUnknownOwner = [...resolvedObjectOwners.values()].some(owner => !owner || owner.unresolved);
          const listenerIdentity = file + '::' + callbackKey;
          if (reassignedListenerObjects.has(listenerIdentity)) {
            callbackName = '[handleEvent listener]';
            callbackTarget = null;
            callbackTargets = [];
            certainty = 'unresolved-callback-owner';
            unresolvedCallbackOwner = true;
            knownExternalCallback = false;
          } else if (knownOwners.length) {
            callbackName = '[handleEvent listener]';
            callbackTargets = knownOwners.map(owner => rel(root, owner.file) + '::' + owner.key);
            callbackTarget = callbackTargets.length === 1 ? callbackTargets[0] : null;
            certainty = callbackTargets.length === 1
              ? 'resolved-object-event-handler-binding'
              : 'resolved-multiple-object-event-handler-bindings';
            unresolvedCallbackOwner = hasUnknownOwner;
            if (hasUnknownOwner) certainty = 'partially-resolved-object-event-handler-bindings';
            knownExternalCallback = false;
          } else if (hasUnknownOwner) {
            callbackName = '[handleEvent listener]';
            unresolvedCallbackOwner = true;
            knownExternalCallback = false;
          }
        }
      } else if (callback?.type === 'MemberExpression' && callback.object.type === 'Identifier') {
        const property = callback.computed
          ? staticValue(callback.property, constants, 0, bindings)
          : callback.property.name;
        const binding = bindings.get(callback.object);
        const owner = binding && property !== undefined && property !== null
          ? storedCallbackOwners.get(binding + '::' + String(property)) : null;
        const globalKey = !binding && globalCallbackRoots.has(callback.object.name) &&
          property !== undefined && property !== null
          ? callback.object.name + '::' + String(property) : null;
        const callbackBlock = nearestCallbackBlock(callback);
        const sameBlockWrites = globalKey && !globalStoredCallbackMutationUnknown
          ? (globalStoredCallbackWrites.get(globalKey) || []).filter(write =>
            nearestCallbackBlock(write.node) === callbackBlock)
          : [];
        const globalWrite = sameBlockWrites.length === 1 ? sameBlockWrites[0] : null;
        const globalOwner = globalWrite && globalWrite.owner &&
          globalWrite.node.start < callback.start
          ? globalWrite.owner : null;
        if (owner || globalOwner) {
          const resolved = owner || globalOwner;
          callbackName = '[stored callback]';
          callbackTarget = rel(root, resolved.file) + '::' + resolved.key;
          callbackTargets = [callbackTarget];
          certainty = owner ? 'resolved-stored-callback-binding' : 'resolved-stored-global-callback-binding';
        }
      } else if (callback?.type === 'ArrowFunctionExpression' || callback?.type === 'FunctionExpression') {
        callbackName = '[inline callback]';
        callbackTarget = rel(root, file) + '::function@' + callback.loc.start.line;
        callbackTargets = [callbackTarget];
        certainty = 'resolved-inline-callback';
      } else if (callback?.type === 'ObjectExpression') {
        const handler = callback.properties.find(property => {
          const key = property.computed ? staticValue(property.key, constants, 0, bindings) :
            property.key?.name || property.key?.value;
          return key === 'handleEvent' &&
            (property.type === 'ObjectMethod' ||
              ['FunctionExpression', 'ArrowFunctionExpression'].includes(property.value?.type));
        });
        if (handler) {
          callbackName = '[handleEvent listener]';
          callbackTarget = rel(root, file) + '::function@' + (handler.loc?.start.line || callback.loc.start.line);
          callbackTargets = [callbackTarget];
          certainty = 'resolved-object-event-handler';
        } else {
          callbackName = '[listener object]';
        }
      } else if (callback?.type === 'CallExpression') {
        const callee = callback.callee;
        const calleeProperty = callee?.type === 'MemberExpression'
          ? (callee.computed
            ? (callee.property.type === 'Literal' ? String(callee.property.value) : null)
            : callee.property.name)
          : null;
        const methodExpression = calleeProperty === 'bind' &&
          callee?.type === 'MemberExpression' ? callee.object : null;
        const methodProperty = methodExpression?.type === 'MemberExpression'
          ? (methodExpression.computed
            ? (methodExpression.property.type === 'Literal' ? String(methodExpression.property.value) : null)
            : methodExpression.property.name)
          : null;
        const listenerExpression = methodProperty === 'handleEvent'
          ? methodExpression.object : null;
        const boundReceiver = callback.arguments?.[0];
        const listenerKey = listenerExpression?.type === 'Identifier'
          ? bindings.get(listenerExpression) : null;
        const receiverKey = boundReceiver?.type === 'Identifier'
          ? bindings.get(boundReceiver) : null;
        const listenerIdentity = listenerKey ? file + '::' + listenerKey : null;
        const boundHandlerOwner = listenerIdentity && listenerKey === receiverKey
          ? listenerObjectOwners.get(listenerIdentity) : null;
        if (boundHandlerOwner && !reassignedListenerObjects.has(listenerIdentity)) {
          callbackName = '[bound handleEvent listener]';
          callbackTarget = rel(root, boundHandlerOwner.file) + '::' + boundHandlerOwner.key;
          callbackTargets = [callbackTarget];
          certainty = 'resolved-bound-object-event-handler';
        } else {
          const owner = resolveReturnedCallbackOwner(file, callback);
          if (owner && !owner.unresolved) {
            callbackName = '[factory callback]';
            callbackTarget = rel(root, owner.file) + '::' + owner.key;
            callbackTargets = [callbackTarget];
            certainty = 'resolved-factory-return';
          } else {
            callbackName = '[factory callback]';
          }
        }
      }
      if (callbackTarget && !callbackTargets.length) callbackTargets = [callbackTarget];
      if (certaintyOverride) certainty = certaintyOverride;
      const unresolved = Boolean(certaintyOverride) || unresolvedCallbackOwner ||
        (!knownExternalCallback && !callbackTarget && callbackTargets.length === 0);
      sites.push({
        file: rel(root, file), line, column: sourceColumn, sourceOffset, kind: 'external-callback-registration',
        expression, registrationApi: api, callback: callbackName, callbackTarget, callbackTargets, certainty,
        ...(receiverMetadata || {}), resolved: callbackTarget, affectedRoots: []
      });
      if (unresolved) {
        uncertainty.push({
          file: rel(root, file), line, column: sourceColumn, sourceOffset, kind: 'unresolved-external-callback-owner',
          certainty, expression, registrationApi: api, ...(receiverMetadata || {}), affectedRoots: []
        });
      }
    };
    visit(ast, node => {
      if (node.type !== 'CallExpression' || memberPath(node.callee) !== 'customElements.define' ||
          node.callee.type !== 'MemberExpression' || node.arguments[1]?.type !== 'Identifier' ||
          bindings.get(node.callee.object)) return;
      const classKey = bindings.get(node.arguments[1]);
      const methods = classKey && customElementClasses.get(classKey);
      if (!methods) return;
      for (const [methodName, method] of methods) {
        callbackRecord(method, 'custom-element-lifecycle:' + methodName,
          node.loc.start.line, 'customElements.define', node);
      }
    });
    visit(ast, (node, parent) => {
      if (parent) parents.set(node, parent);
      // Track direct aliases of reflective primitives without promoting
      // same-spelled lexical shadows into global built-ins.
      if (node.type === 'VariableDeclarator' && node.init) {
        const target = node.id.type === 'Identifier' ? bindings.get(node.id) : null;
        if (target && node.init.type === 'Identifier') {
          const source = bindings.get(node.init);
          if ((!source && observerConstructors.has(node.init.name)) ||
              (source && observerConstructorBindings.has(source))) {
            observerConstructorBindings.add(target);
          }
          if (!source && node.init.name === 'Proxy') proxyConstructorBindings.add(target);
          if (!source && node.init.name === 'Reflect') reflectNamespaceBindings.add(target);
          if (!source && node.init.name === 'Object') objectNamespaceBindings.add(target);
          if (source && proxyConstructorBindings.has(source)) proxyConstructorBindings.add(target);
          if (source && reflectNamespaceBindings.has(source)) reflectNamespaceBindings.add(target);
          if (source && objectNamespaceBindings.has(source)) objectNamespaceBindings.add(target);
          if (source && reflectMethodBindings.has(source)) reflectMethodBindings.set(target, reflectMethodBindings.get(source));
          if (source && objectMethodBindings.has(source)) objectMethodBindings.set(target, objectMethodBindings.get(source));
          if (source && proxyRevocableBindings.has(source)) proxyRevocableBindings.add(target);
        }
        if (target && node.init.type === 'MemberExpression') {
          const api = runtimeMetaPath(node.init);
          if (['globalThis.Proxy', 'window.Proxy', 'self.Proxy'].includes(api)) proxyConstructorBindings.add(target);
          if (['globalThis.Reflect', 'window.Reflect', 'self.Reflect'].includes(api)) reflectNamespaceBindings.add(target);
          if (['globalThis.Object', 'window.Object', 'self.Object'].includes(api)) objectNamespaceBindings.add(target);
          const reflectMethod = /(?:^|\.)Reflect\./.test(api) ? api.slice(api.lastIndexOf('Reflect.') + 8) : '';
          const objectMethod = /(?:^|\.)Object\./.test(api) ? api.slice(api.lastIndexOf('Object.') + 7) : '';
          if (reflectMethod) reflectMethodBindings.set(target, reflectMethod);
          if (objectMethod) objectMethodBindings.set(target, objectMethod);
          if (api === 'Proxy.revocable' || api.endsWith('.Proxy.revocable')) proxyRevocableBindings.add(target);
        }
        if (target && node.init.type === 'CallExpression' &&
            node.init.callee?.type === 'MemberExpression' &&
            node.init.callee.property?.type === 'Identifier' && node.init.callee.property.name === 'bind') {
          const boundTarget = node.init.callee.object;
          if (boundTarget?.type === 'MemberExpression') {
            const root = boundTarget.object;
            const isReflectNamespace = root?.type === 'Identifier' &&
              ((root.name === 'Reflect' && !bindings.get(root)) ||
                reflectNamespaceBindings.has(bindings.get(root)));
            const method = boundTarget.property?.type === 'Identifier' ? boundTarget.property.name :
              boundTarget.property?.type === 'Literal' ? String(boundTarget.property.value) : null;
            if (isReflectNamespace && method) reflectMethodBindings.set(target, method);
          } else if (boundTarget?.type === 'Identifier') {
            const source = bindings.get(boundTarget);
            if (source && reflectMethodBindings.has(source)) {
              reflectMethodBindings.set(target, reflectMethodBindings.get(source));
            }
          }
        }
        if (node.id.type === 'ObjectPattern') {
          const namespace = runtimeMetaPath(node.init);
          if (['Reflect', 'globalThis.Reflect', 'window.Reflect', 'self.Reflect'].includes(namespace) ||
              ['Object', 'globalThis.Object', 'window.Object', 'self.Object'].includes(namespace) ||
              ['Proxy', 'globalThis.Proxy', 'window.Proxy', 'self.Proxy'].includes(namespace)) {
            for (const property of node.id.properties || []) {
              if (property.type !== 'Property' || (property.computed && property.key.type !== 'Literal')) continue;
              const name = property.computed ? String(property.key.value) : property.key.name;
              const local = property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
              if (local.type !== 'Identifier') continue;
              const localKey = bindings.get(local);
              if (!localKey) continue;
              if (namespace.endsWith('Reflect')) reflectMethodBindings.set(localKey, name);
              else if (namespace.endsWith('Object')) objectMethodBindings.set(localKey, name);
              else if (name === 'revocable') proxyRevocableBindings.add(localKey);
            }
          }
        }
      }
      if ((node.type === 'NewExpression' && runtimeMetaPath(node.callee) === 'Proxy') ||
          (node.type === 'CallExpression' && runtimeMetaPath(node.callee) === 'Proxy.revocable')) {
        addMetaUncertainty(node, 'proxy-construction', 'Proxy traps can synthesize property reads, writes, enumeration, descriptors, and callable/constructable behavior.');
      }
      if (node.type === 'MemberExpression' && node.computed &&
          staticValue(node.property, constants, 0, bindings) === undefined) {
        const namespace = runtimeMetaPath(node.object);
        if (/^(?:Reflect|Object|Proxy|(?:globalThis|window|self)\.(?:Reflect|Object|Proxy))$/.test(namespace)) {
          addMetaUncertainty(node, 'dynamic-reflective-api-name',
            namespace + '[dynamic property] may select an introspection, mutation, or proxy API that cannot be identified statically.');
        }
      }
      if (node.type === 'CallExpression') {
        const api = runtimeMetaPath(node.callee);
        if (/^Reflect\.(?:get|set|has|ownKeys|getOwnPropertyDescriptor|getPrototypeOf|isExtensible|defineProperty|deleteProperty|setPrototypeOf|preventExtensions|construct|apply)$/.test(api)) {
          addMetaUncertainty(node, 'reflective-property-operation', api + ' can observe or alter property access and call/construct behavior outside ordinary member-reference tracing.');
        }
        if (/^Object\.(?:getOwnPropertyNames|getOwnPropertySymbols|getOwnPropertyDescriptor|getOwnPropertyDescriptors|getPrototypeOf|hasOwn|isExtensible|keys|values|entries)$/.test(api)) {
          addMetaUncertainty(node, 'reflective-property-enumeration', api + ' can discover property names and descriptors dynamically.');
        }
        if (/^(?:Object|Reflect)\.(?:defineProperty|defineProperties|setPrototypeOf|assign|create|preventExtensions|seal|freeze|deleteProperty)$/.test(api)) {
          addMetaUncertainty(node, 'prototype-or-descriptor-mutation', api + ' can change visible properties, descriptors, or inheritance.');
        }
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
        const targetPath = runtimeMetaPath(node.left);
        const property = node.left.computed ? staticValue(node.left.property, constants, 0, bindings) : node.left.property.name;
        if (property === '__proto__' || property === 'prototype' || /\.prototype\./.test(targetPath)) {
          addMetaUncertainty(node, 'prototype-property-mutation', 'Assignment to prototype-related property paths can alter later property lookup and inherited behavior.');
        }
      }
      // Resolve aliases of dynamic-code constructors and Node's vm namespace.
      if (node.type === 'ImportDeclaration' && ['vm', 'node:vm'].includes(node.source.value)) {
        for (const specifier of node.specifiers) {
          const key = bindings.get(specifier.local);
          if (!key) continue;
          if (specifier.type === 'ImportNamespaceSpecifier') vmNamespaceBindings.add(key);
          else if (specifier.type === 'ImportSpecifier') vmMethodBindings.set(key, specifier.imported.name || specifier.imported.value);
        }
      }
      if (node.type === 'VariableDeclarator') {
        if (node.id.type === 'Identifier') {
          const target = bindings.get(node.id);
          if (node.init?.type === 'Identifier') {
            const source = bindings.get(node.init);
            if (target && source && scriptingNamespaceBindings.has(source)) scriptingNamespaceBindings.add(target);
            if (target && source && extensionApiPathBindings.has(source)) extensionApiPathBindings.set(target, extensionApiPathBindings.get(source));
            if (target && source) {
              if (dynamicCallableBindings.has(source)) dynamicCallableBindings.set(target, dynamicCallableBindings.get(source));
              if (vmNamespaceBindings.has(source)) vmNamespaceBindings.add(target);
              if (vmMethodBindings.has(source)) vmMethodBindings.set(target, vmMethodBindings.get(source));
            }
            if (target && ['eval', 'Function', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction', 'setTimeout', 'setInterval'].includes(node.init.name)) {
              dynamicCallableBindings.set(target, node.init.name === 'eval' ? 'eval-alias' :
                ['setTimeout', 'setInterval'].includes(node.init.name) ? 'string-timer-alias' : 'function-constructor-alias');
            }
          }
          if (target && requireVm(node.init)) vmNamespaceBindings.add(target);
          if (target && node.init?.type === 'MemberExpression') {
            const initPath = memberPath(node.init);
            if (/^(?:chrome|browser)\./.test(initPath)) extensionApiPathBindings.set(target, initPath);
          if (initPath === 'chrome.scripting') scriptingNamespaceBindings.add(target);
            if (['chrome.scripting.executeScript', 'chrome.scripting.registerContentScripts'].includes(initPath)) scriptingLoaderMethodBindings.set(target, initPath.split('.').pop());
            if (['globalThis.eval', 'window.eval', 'self.eval', 'global.eval'].includes(initPath)) dynamicCallableBindings.set(target, 'eval-alias');
            if (['globalThis.Function', 'window.Function', 'self.Function'].includes(initPath)) dynamicCallableBindings.set(target, 'function-constructor-alias');
            if (['globalThis.setTimeout', 'window.setTimeout', 'self.setTimeout', 'globalThis.setInterval', 'window.setInterval', 'self.setInterval'].includes(initPath)) {
              dynamicCallableBindings.set(target, 'string-timer-alias');
            }
            const sourceObject = node.init.object.type === 'Identifier' ? bindings.get(node.init.object) : null;
            const sourceMethod = initPath.split('.').pop();
            if (sourceObject && vmNamespaceBindings.has(sourceObject) && vmMethods.has(sourceMethod)) vmMethodBindings.set(target, sourceMethod);
          }
        } else if (node.id.type === 'ObjectPattern' && /^(?:chrome|browser)\./.test(memberPath(node.init))) {
          const namespacePath = memberPath(node.init);
          for (const item of node.id.properties || []) {
            if (item.type !== 'Property' || item.value.type !== 'Identifier' ||
                (item.computed && staticValue(item.key, constants, 0, bindings) === undefined)) continue;
            const importedName = item.computed ? String(staticValue(item.key, constants, 0, bindings)) : item.key.name || item.key.value;
            const target = bindings.get(item.value);
            if (!target) continue;
            extensionApiPathBindings.set(target, namespacePath + '.' + importedName);
            if (namespacePath === 'chrome.scripting' && ['executeScript', 'registerContentScripts'].includes(importedName)) {
              scriptingLoaderMethodBindings.set(target, importedName);
            }
          }
        } else if (node.id.type === 'ObjectPattern' && requireVm(node.init)) {
          for (const item of node.id.properties || []) {
            if (item.type !== 'Property' || item.value.type !== 'Identifier') continue;
            const importedName = item.key.name || item.key.value;
            const target = bindings.get(item.value);
            if (target && vmMethods.has(importedName)) vmMethodBindings.set(target, importedName);
          }
        } else if (node.id.type === 'ObjectPattern' &&
            node.init?.type === 'Identifier' && ['globalThis', 'window', 'self', 'global'].includes(node.init.name)) {
          for (const item of node.id.properties || []) {
            if (item.type !== 'Property' || item.value.type !== 'Identifier') continue;
            const importedName = item.key.name || item.key.value;
            const target = bindings.get(item.value);
            if (!target) continue;
            if (importedName === 'eval') dynamicCallableBindings.set(target, 'eval-alias');
            else if (['Function', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction'].includes(importedName)) {
              dynamicCallableBindings.set(target, 'function-constructor-alias');
            } else if (['setTimeout', 'setInterval'].includes(importedName)) {
              dynamicCallableBindings.set(target, 'string-timer-alias');
            }
          }
        }
      }
      // Track code-generation/evaluation boundaries explicitly. These are
      // uncertainty sites, never evidence that a target is unused.
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const callee = node.callee;
        const pathName = memberPath(callee);
        const method = pathName.split('.').pop();
        const calleeBinding = callee.type === 'Identifier' ? bindings.get(callee) : null;
        const objectBinding = callee.type === 'MemberExpression' && callee.object.type === 'Identifier'
          ? bindings.get(callee.object) : null;
        const directEval = pathName === 'eval' || ['globalThis.eval', 'window.eval', 'self.eval', 'global.eval'].includes(pathName);
        const indirectEval = /(?:^|\.)(?:eval)\.(?:call|apply|bind)$/.test(pathName) ||
          (pathName === 'Reflect.apply' && memberPath(node.arguments[0]) === 'eval');
        const functionConstructor = ['Function', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction',
          'globalThis.Function', 'window.Function', 'self.Function'].includes(pathName) ||
          (calleeBinding && dynamicCallableBindings.has(calleeBinding) &&
            dynamicCallableBindings.get(calleeBinding).startsWith('function-constructor'));
        const vmRequireObject = callee.type === 'MemberExpression' && requireVm(callee.object);
        const vmExecution = (objectBinding && vmNamespaceBindings.has(objectBinding) && vmMethods.has(method)) ||
          (calleeBinding && vmMethodBindings.has(calleeBinding) && vmMethods.has(vmMethodBindings.get(calleeBinding))) ||
          (vmRequireObject && vmMethods.has(method));
        const moduleCompile = method === '_compile' && /(?:^|\.)_compile$/.test(pathName);
        const wasmExecution = (pathName.startsWith('WebAssembly.') &&
          ['compile', 'compileStreaming', 'instantiate', 'instantiateStreaming'].includes(method)) ||
          (node.type === 'NewExpression' && pathName === 'WebAssembly.Module');
        const stringTimer = node.arguments[0]?.type === 'Literal' && typeof node.arguments[0].value === 'string' &&
          ((['setTimeout', 'setInterval'].includes(method) &&
            (['setTimeout', 'setInterval'].includes(pathName) ||
              ['window.setTimeout', 'window.setInterval', 'globalThis.setTimeout', 'globalThis.setInterval', 'self.setTimeout', 'self.setInterval'].includes(pathName))) ||
            (calleeBinding && dynamicCallableBindings.get(calleeBinding) === 'string-timer-alias'));
        const evalAlias = calleeBinding && dynamicCallableBindings.get(calleeBinding) === 'eval-alias';
        if (directEval || indirectEval || evalAlias || functionConstructor || vmExecution || moduleCompile || wasmExecution || stringTimer) {
          const kind = stringTimer ? 'string-timer-execution' : 'unresolved-dynamic-execution';
          const boundary = directEval ? 'direct-eval' : evalAlias ? 'aliased-eval' : indirectEval ? 'indirect-eval' :
            functionConstructor ? 'function-constructor' : vmExecution ? 'node-vm' :
            moduleCompile ? 'node-module-compile' : wasmExecution ? 'wasm-module-execution' : 'string-timer';
          const sourceArg = vmExecution || directEval || evalAlias || stringTimer
            ? node.arguments[0]
            : functionConstructor ? node.arguments[node.arguments.length - 1] || null : null;
          // Record only the syntactic form at the execution boundary. This is
          // deliberately not treated as source provenance: an identifier may
          // refer to a slice, concatenation, mutable value, or external input.
          const sourceArgumentForm = !sourceArg ? null :
            sourceArg.type === 'Identifier' ? 'identifier-reference' :
            sourceArg.type === 'Literal' ? 'literal' :
            sourceArg.type === 'TemplateLiteral' ? 'template-literal' :
            sourceArg.type === 'BinaryExpression' && sourceArg.operator === '+' ? 'concatenation' :
            sourceArg.type === 'CallExpression' ? 'call-result' :
            sourceArg.type === 'ArrayExpression' ? 'array-expression' :
            sourceArg.type === 'ObjectExpression' ? 'object-expression' : 'other-expression';
          const sourceConstruction = sourceArg
            ? sourceConstructionFormForSite(sourceArg, sourceConstructionBindingsByFile.get(file), bindings)
            : null;
          const sourceBinding = sourceArg?.type === 'Identifier' ? bindings.get(sourceArg) : null;
          const sourceFile = sourceBinding && sourceFileBindingsByFile.get(file)?.get(sourceBinding);
          const sourceScope = sourceFile ? path.relative(path.dirname(file), sourceFile) : null;
          const sourceOriginPaths = sourceArg
            ? sourceOriginFiles(
              sourceArg,
              sourceConstructionBindingsByFile.get(file),
              bindings,
              sourceFileBindingsByFile.get(file),
              0,
              new Set(),
              sourceFunctionSummariesByFile.get(file),
              new Set(),
              sourceParameterSubstitutionsForBoundary(node)
            ).map(sourcePath => path.relative(path.dirname(file), sourcePath))
            : [];
          if (sourceFile) {
            // The complete VM source is an immutable readFileSync result from
            // one exact repository file. Connect it as an execution edge and
            // scope residual uncertainty to that source, not the whole repo.
            addEdge(file, sourceFile, 'node-vm-source', file, node.loc.start.line, rel(root, sourceFile));
          }
          uncertainty.push({
            file: rel(root, file), line: node.loc.start.line, kind,
            certainty: 'unresolved-dynamic-execution',
            expression: sourceText.slice(node.start, node.end).slice(0, 240),
            executionBoundary: boundary, sourceArgumentForm, sourceConstructionForm: sourceConstruction,
            scopePath: sourceScope, sourceOriginPaths, affectedRoots: [],

          });
        }
      }
      // Framework/browser APIs and observer constructors own callback invocation.
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const callee = node.callee;
        const pathName = memberPath(callee);
        const method = pathName.split('.').pop();
        // A top-level function declaration can shadow an otherwise native
        // scheduler even when the binding index has no identifier entry.
        const locallyDeclaredScheduler = callee.type === 'Identifier' &&
          [...functionDefs.values()].some(definition =>
            definition.file === file && definition.node.id?.name === callee.name);
        const callbackApis = new Set([
          'addListener', 'addEventListener', 'on', 'once', 'subscribe',
          'setTimeout', 'setInterval',
          'useEffect', 'useLayoutEffect', 'useMemo', 'useCallback'
        ]);
        const vueLifecycleHooks = new Set([
          'onBeforeMount', 'onMounted', 'onBeforeUpdate', 'onUpdated',
          'onBeforeUnmount', 'onUnmounted', 'onErrorCaptured', 'onRenderTracked',
          'onRenderTriggered', 'onActivated', 'onDeactivated', 'onServerPrefetch'
        ]);
        const vueHookBindings = new Map();
        const vueNamespaceBindings = new Set();
        for (const declaration of ast.body || []) {
          if (declaration.type !== 'ImportDeclaration' || declaration.source.value !== 'vue') continue;
          for (const specifier of declaration.specifiers || []) {
            const key = bindings.get(specifier.local);
            if (!key) continue;
            if (specifier.type === 'ImportNamespaceSpecifier') vueNamespaceBindings.add(key);
            else if (specifier.type === 'ImportSpecifier') {
              const importedName = specifier.imported.name || specifier.imported.value;
              if (vueLifecycleHooks.has(importedName)) vueHookBindings.set(key, importedName);
            }
          }
        }
        const observerBinding = callee.type === 'Identifier' ? bindings.get(callee) : null;
        const isObserver = node.type === 'NewExpression' && callee.type === 'Identifier' &&
          ((!observerBinding && observerConstructors.has(callee.name)) ||
            (observerBinding && observerConstructorBindings.has(observerBinding)));
        const isPromiseExecutor = node.type === 'NewExpression' && pathName === 'Promise' &&
          callee.type === 'Identifier' && !bindings.get(callee);
        const isExtensionApi = pathName.startsWith('chrome.') || pathName.startsWith('browser.');
        const nativeTimerRoots = new Set(['globalThis', 'window', 'self', 'global']);
        const isNativeTimer = ['setTimeout', 'setInterval'].includes(method) &&
          ((callee.type === 'Identifier' && !bindings.get(callee) && pathName === method) ||
           (callee.type === 'MemberExpression' &&
            callee.object.type === 'Identifier' &&
            nativeTimerRoots.has(callee.object.name) &&
            !bindings.get(callee.object) &&
            pathName === callee.object.name + '.' + method));
        const calleeBinding = callee.type === 'Identifier' ? bindings.get(callee) : null;
        const vueHookName = calleeBinding && vueHookBindings.get(calleeBinding) ||
          (callee.type === 'MemberExpression' && callee.object.type === 'Identifier' &&
            vueNamespaceBindings.has(bindings.get(callee.object)) && vueLifecycleHooks.has(method) ? method : null);
        const isVueLifecycleHook = Boolean(vueHookName);
        // The browser Task Scheduling API invokes the callback passed to
        // scheduler.postTask. Recognize only the unshadowed global scheduler
        // namespace (including explicit global-object qualification); an
        // arbitrary object's similarly named method is not a callback root.
        const nativeSchedulerRoots = new Set(['globalThis', 'window', 'self']);
        const isNativeTaskScheduler = method === 'postTask' &&
          callee.type === 'MemberExpression' &&
          ((callee.object.type === 'Identifier' && callee.object.name === 'scheduler' &&
            !bindings.get(callee.object) && pathName === 'scheduler.postTask') ||
           (callee.object.type === 'MemberExpression' &&
            pathName.endsWith('.scheduler.postTask') &&
            nativeSchedulerRoots.has(callee.object.object?.name) &&
            callee.object.object?.type === 'Identifier' &&
            !bindings.get(callee.object.object) &&
            memberPath(callee.object) === callee.object.object.name + '.scheduler'));
        // Node's setImmediate and process.nextTick are callback invocation
        // roots too. Require the unshadowed native globals so same-named
        // application helpers do not become false execution roots.
        const isNativeNodeScheduler = (
          callee.type === 'Identifier' && callee.name === 'setImmediate' &&
          !bindings.get(callee) && !locallyDeclaredScheduler
        ) || (
          method === 'nextTick' && callee.type === 'MemberExpression' &&
          ((callee.object.type === 'Identifier' && callee.object.name === 'process' &&
            !bindings.get(callee.object) && pathName === 'process.nextTick') ||
           (callee.object.type === 'MemberExpression' &&
            pathName === 'globalThis.process.nextTick' &&
            callee.object.object?.type === 'Identifier' &&
            callee.object.object.name === 'globalThis' &&
            !bindings.get(callee.object.object))
          )
        );
        const lastArgument = node.arguments[node.arguments.length - 1];
        const lastArgumentIsCallable = lastArgument &&
          ['Identifier', 'ArrowFunctionExpression', 'FunctionExpression'].includes(lastArgument.type);
        const resolvedLastArgumentFunction = lastArgument?.type === 'Identifier' &&
          (functionDefs.has(file + '::' + bindings.get(lastArgument)) ||
            [...functionDefs.values()].filter(definition =>
              definition.file === file && definition.node.id?.name === lastArgument.name
            ).length === 1);
        const isFunctionPrototypeForwarder = ['call', 'apply'].includes(method) &&
          callee.type === 'MemberExpression' && callee.object.type === 'MemberExpression';
        const extensionApiMethod = isFunctionPrototypeForwarder
          ? memberPath(callee.object).split('.').pop() : method;
        const isExtensionApiRemoval = ['removeListener', 'removeEventListener'].includes(extensionApiMethod);
        // Function.prototype.apply receives one argument-list object, not
        // the callback as its final argument. Its callback slot cannot be
        // inferred from a dynamic array; keep these wrappers out of the
        // direct callback-registration inventory.
        const extensionCallback = isExtensionApi && !isExtensionApiRemoval &&
          method !== 'apply' && lastArgumentIsCallable &&
          !(pathName === 'chrome.tabs.update' && node.arguments.length < 3) &&
          (method === 'call'
            ? (lastArgument.type !== 'Identifier' || resolvedLastArgumentFunction)
            : (node.arguments.length > 1 || lastArgument.type !== 'Identifier' || resolvedLastArgumentFunction));
        const isCallbackCandidate = argument => argument &&
          ['Identifier', 'ArrowFunctionExpression', 'FunctionExpression', 'MemberExpression',
            'CallExpression', 'ConditionalExpression', 'ObjectExpression'].includes(argument.type);
        let callbackIndices = [];
        if (isObserver || isPromiseExecutor || isNativeTaskScheduler || isNativeNodeScheduler) callbackIndices = [0];
        else if (method === 'addEventListener') callbackIndices = [1];
        else if (['on', 'once', 'addListener'].includes(method)) {
          const candidates = node.arguments.map((argument, index) => isCallbackCandidate(argument) ? index : -1).filter(index => index >= 0);
          if (candidates.length) callbackIndices = [candidates[candidates.length - 1]];
        } else if (nativePromiseMethod(node)) {
          callbackIndices = node.arguments.map((argument, index) => isCallbackCandidate(argument) ? index : -1).filter(index => index >= 0);
        } else if (opaqueThenableMethod(node)) {
          // Reconcile callback identity independently from receiver provenance.
          // A locally known callback target is useful census evidence, but an
          // opaque thenable receiver still prevents ownership from being proven.
          const callbacks = node.arguments.filter(isCallbackCandidate);
          for (const callback of callbacks) {
            const expression = pathName || sourceText.slice(callee.start, callee.end).slice(0, 160);
            const receiver = node.callee.object;
            const receiverMetadata = {
              receiverExpression: sourceText.slice(receiver.start, receiver.end).slice(0, 200),
              receiverNodeType: receiver.type,
              receiverBinding: receiver.type === 'Identifier' ? bindings.get(receiver) || null : null,
              receiverCallee: receiver.type === 'CallExpression'
                ? sourceText.slice(receiver.callee.start, receiver.callee.end).slice(0, 120)
                : receiver.type === 'MemberExpression' ? memberPath(receiver) : null
            };
            callbackRecord(callback, expression, node.loc.start.line, expression, node,
              'unresolved-opaque-thenable-callback-owner', receiverMetadata);
          }
        } else if (extensionCallback) callbackIndices = [node.arguments.length - 1];
        else if ((callbackApis.has(method) &&
          !['queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback'].includes(method) &&
          (!['setTimeout', 'setInterval'].includes(method) || isNativeTimer)) ||
          (['queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback'].includes(method) &&
            ((callee.type === 'Identifier' && !calleeBinding && !locallyDeclaredScheduler && pathName === method) ||
              (callee.type === 'MemberExpression' &&
                ['globalThis.', 'window.', 'self.'].some(prefix => pathName === prefix + method) &&
                callee.object.type === 'Identifier' && !bindings.get(callee.object))))) {
          callbackIndices = [0];
        } else if (isVueLifecycleHook) callbackIndices = [0];
        for (const callbackIndex of callbackIndices) {
          if (callbackIndex < 0 || callbackIndex >= node.arguments.length) continue;
          const callback = node.arguments[callbackIndex];
          if (['setTimeout', 'setInterval'].includes(method) && callback.type === 'Literal' && typeof callback.value === 'string') continue;
          // Record the canonical resolved API path, not merely the source
          // spelling. A direct alias such as queryTabs(...) must remain
          // attributable to chrome.tabs.query in the reachability inventory.
          callbackRecord(callback, pathName || method, node.loc.start.line,
            pathName || sourceText.slice(callee.start, callee.end).slice(0, 160), node);
        }
        const reflectApplyTargetMethod = callee.type === 'MemberExpression' &&
          callee.object?.type === 'Identifier' && callee.object.name === 'Reflect' && !bindings.get(callee.object)
          ? 'apply' : callee.type === 'Identifier' ? reflectMethodBindings.get(bindings.get(callee)) : null;
        const reflectApplyBoundInvocation = callee.type === 'CallExpression' &&
          callee.callee.type === 'MemberExpression' && callee.callee.property?.type === 'Identifier' && callee.callee.property.name === 'bind' &&
          ((memberPath(callee.callee.object) === 'Reflect.apply' &&
            callee.callee.object.object?.type === 'Identifier' && !bindings.get(callee.callee.object.object)) ||
           (callee.callee.object.type === 'Identifier' &&
            reflectMethodBindings.get(bindings.get(callee.callee.object)) === 'apply'));
        const reflectApplyForwarderMethod = callee.type === 'MemberExpression' &&
          callee.object?.type === 'Identifier' && reflectMethodBindings.get(bindings.get(callee.object)) === 'apply'
          ? method : callee.type === 'MemberExpression' && memberPath(callee.object) === 'Reflect.apply' &&
            callee.object.object?.type === 'Identifier' && !bindings.get(callee.object.object) ? method : null;
        const isReflectApplyInvocation = reflectApplyTargetMethod === 'apply' ||
          reflectApplyBoundInvocation ||
          reflectApplyForwarderMethod && ['call', 'apply'].includes(reflectApplyForwarderMethod);
        let reflectApplyArguments = node.arguments;
        if (reflectApplyForwarderMethod === 'call') reflectApplyArguments = node.arguments.slice(1);
        else if (reflectApplyForwarderMethod === 'apply') {
          reflectApplyArguments = node.arguments[1]?.type === 'ArrayExpression'
            ? node.arguments[1].elements : [];
        }
        if (isReflectApplyInvocation) {
          const targetPath = reflectApplyArguments[0]?.type === 'MemberExpression'
            ? memberPath(reflectApplyArguments[0]) : '';
          const targetMethodName = targetPath.split('.').pop();
          const targetIsCallbackApi = /^(?:chrome|browser)\./.test(targetPath) &&
            (callbackApis.has(targetMethodName) ||
              /^(?:chrome|browser)\.(?:tabs\.(?:query|get|update|create|sendMessage)|runtime\.(?:sendMessage|sendNativeMessage)|storage\.(?:local|sync|session)\.(?:get|set|remove|clear)|scripting\.executeScript|downloads\.download|windows\.(?:get|getAll|create|update))$/.test(targetPath));
          if (targetIsCallbackApi) {
            const callbackArgs = reflectApplyArguments[2];
            const callback = callbackArgs?.type === 'ArrayExpression'
              ? callbackArgs.elements[callbackArgs.elements.length - 1] : null;
            if (callback && callback.type !== 'SpreadElement' && isCallbackCandidate(callback)) {
              callbackRecord(callback, targetPath, node.loc.start.line, targetPath, node);
            } else {
              const certainty = callback?.type === 'SpreadElement'
                ? 'unresolved-spread-callback-owner' : 'reflective-apply-callback-arguments-uncertain';
              sites.push({ file: rel(root, file), line: node.loc.start.line,
                column: node.loc.start.column, sourceOffset: node.start,
                kind: 'external-callback-registration', expression: targetPath,
                callback: '[Reflect.apply callback argument]', callbackTarget: null, callbackTargets: [],
                certainty, resolved: null, affectedRoots: [] });
              uncertainty.push({ file: rel(root, file), line: node.loc.start.line,
                column: node.loc.start.column, sourceOffset: node.start,
                kind: 'unresolved-external-callback-owner', certainty,
                expression: 'Reflect.apply -> ' + targetPath, registrationApi: targetPath, affectedRoots: [] });
            }
          }
        }
        const hasSpreadCallbackArgument = node.arguments.some(argument => argument?.type === 'SpreadElement');
        const extensionCallbackPath = /^(?:chrome|browser)\.(?:tabs\.(?:query|get|update|create|sendMessage)|runtime\.(?:sendMessage|sendNativeMessage)|storage\.(?:local|sync|session)\.(?:get|set|remove|clear)|scripting\.executeScript|downloads\.download|windows\.(?:get|getAll|create|update))$/.test(pathName);
        const spreadCallbackContract = isObserver || isPromiseExecutor || isNativeTaskScheduler ||
          isNativeNodeScheduler || ['then', 'catch', 'finally'].includes(method) ||
          callbackApis.has(method) || extensionCallbackPath;
        if (hasSpreadCallbackArgument && spreadCallbackContract) {
          const expression = pathName || sourceText.slice(callee.start, callee.end).slice(0, 160);
          const certainty = 'unresolved-spread-callback-owner';
          sites.push({ file: rel(root, file), line: node.loc.start.line,
            column: node.loc.start.column, sourceOffset: node.start,
            kind: 'external-callback-registration', expression,
            callback: '[spread callback argument]', callbackTarget: null, callbackTargets: [],
            certainty, resolved: null, affectedRoots: [] });
          uncertainty.push({ file: rel(root, file), line: node.loc.start.line,
            column: node.loc.start.column, sourceOffset: node.start,
            kind: 'unresolved-external-callback-owner', certainty, expression,
            registrationApi: pathName || method, affectedRoots: [] });
        }
      }
      // DOM-style and browser event property assignments are callback roots too.
      if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left.type === 'MemberExpression') {
        const eventName = memberPath(node.left).split('.').pop();
        if (/^on[a-z0-9_]+$/i.test(eventName) &&
            ['Identifier', 'ArrowFunctionExpression', 'FunctionExpression', 'MemberExpression', 'CallExpression', 'ObjectExpression'].includes(node.right.type)) {
          callbackRecord(node.right, 'event-property:' + eventName, node.loc.start.line,
            sourceText.slice(node.left.start, node.left.end).slice(0, 160), node);
        }
      }
      // Property-descriptor APIs can install event handlers without a direct
      // assignment expression. Resolve only statically named on* properties
      // with a direct callable value; accessors and computed names stay unknown.
      if (node.type === 'CallExpression' &&
          ['Object.defineProperty', 'globalThis.Object.defineProperty',
            'window.Object.defineProperty', 'self.Object.defineProperty'].includes(memberPath(node.callee)) &&
          node.arguments[1]?.type === 'Literal' &&
          typeof node.arguments[1].value === 'string' &&
          /^on[a-z0-9_]+$/i.test(node.arguments[1].value) &&
          node.arguments[2]?.type === 'ObjectExpression') {
        const valueProperty = node.arguments[2].properties.find(property =>
          !property.computed && (property.key?.name || property.key?.value) === 'value');
        if (valueProperty && valueProperty.value &&
            ['Identifier', 'ArrowFunctionExpression', 'FunctionExpression', 'MemberExpression',
              'CallExpression', 'ObjectExpression'].includes(valueProperty.value.type)) {
          callbackRecord(valueProperty.value, 'event-property-descriptor:' + node.arguments[1].value,
            node.loc.start.line, memberPath(node.callee), node);
        }
      }
      // Reflect.set is another event-property assignment path. Only recognize
      // literal on* keys and direct callable values; dynamic keys are not roots.
      if (node.type === 'CallExpression' &&
          ['Reflect.set', 'globalThis.Reflect.set', 'window.Reflect.set',
            'self.Reflect.set'].includes(memberPath(node.callee)) &&
          node.arguments[1]?.type === 'Literal' &&
          typeof node.arguments[1].value === 'string' &&
          /^on[a-z0-9_]+$/i.test(node.arguments[1].value) &&
          ['Identifier', 'ArrowFunctionExpression', 'FunctionExpression', 'MemberExpression',
            'CallExpression', 'ObjectExpression'].includes(node.arguments[2]?.type)) {
        callbackRecord(node.arguments[2], 'event-property-reflect-set:' + node.arguments[1].value,
          node.loc.start.line, memberPath(node.callee), node);
      }
      // Object.assign can copy statically named event handlers onto a target.
      if (node.type === 'CallExpression' &&
          ['Object.assign', 'globalThis.Object.assign', 'window.Object.assign',
            'self.Object.assign'].includes(memberPath(node.callee))) {
        for (const source of node.arguments.slice(1)) {
          if (source?.type !== 'ObjectExpression') continue;
          for (const property of source.properties) {
            if (property.type !== 'Property' || property.computed ||
                !/^on[a-z0-9_]+$/i.test(property.key?.name || property.key?.value || '') ||
                !['Identifier', 'ArrowFunctionExpression', 'FunctionExpression', 'MemberExpression',
                  'CallExpression', 'ObjectExpression'].includes(property.value?.type)) continue;
            const eventName = property.key.name || property.key.value;
            callbackRecord(property.value, 'event-property-assign:' + eventName,
              node.loc.start.line, memberPath(node.callee), node);
          }
        }
      }
      if (node.type === 'AssignmentExpression' && node.operator === '=' &&
          node.left.type === 'Identifier') {
        const target = bindings.get(node.left), source = bindings.get(node.right);
        if (target && source) {
          aliases.set(target, source);
          if (extensionApiPathBindings.has(source)) extensionApiPathBindings.set(target, extensionApiPathBindings.get(source));
          if (dynamicCallableBindings.has(source)) dynamicCallableBindings.set(target, dynamicCallableBindings.get(source));
          if (vmNamespaceBindings.has(source)) vmNamespaceBindings.add(target);
          if (vmMethodBindings.has(source)) vmMethodBindings.set(target, vmMethodBindings.get(source));
        }
        if (target && ['eval', 'Function', 'AsyncFunction', 'GeneratorFunction', 'AsyncGeneratorFunction', 'setTimeout', 'setInterval'].includes(node.right.name)) {
          dynamicCallableBindings.set(target, node.right.name === 'eval' ? 'eval-alias' :
            ['setTimeout', 'setInterval'].includes(node.right.name) ? 'string-timer-alias' : 'function-constructor-alias');
        }
        if (target && node.right.type === 'MemberExpression') {
          const apiPath = memberPath(node.right);
          if (/^(?:chrome|browser)\./.test(apiPath)) extensionApiPathBindings.set(target, apiPath);
        }
        if (target && node.right.type === 'Identifier') {
          const source = bindings.get(node.right);
          if (source && scriptingNamespaceBindings.has(source)) scriptingNamespaceBindings.add(target);
        }
        if (target && node.right.type === 'Identifier') {
          const source = bindings.get(node.right);
          if (!source && node.right.name === 'Proxy') proxyConstructorBindings.add(target);
          if (!source && node.right.name === 'Reflect') reflectNamespaceBindings.add(target);
          if (!source && node.right.name === 'Object') objectNamespaceBindings.add(target);
          if (source && proxyConstructorBindings.has(source)) proxyConstructorBindings.add(target);
          if (source && reflectNamespaceBindings.has(source)) reflectNamespaceBindings.add(target);
          if (source && objectNamespaceBindings.has(source)) objectNamespaceBindings.add(target);
          if (source && reflectMethodBindings.has(source)) reflectMethodBindings.set(target, reflectMethodBindings.get(source));
          if (source && objectMethodBindings.has(source)) objectMethodBindings.set(target, objectMethodBindings.get(source));
          if (source && proxyRevocableBindings.has(source)) proxyRevocableBindings.add(target);
        }
        if (target && node.right.type === 'MemberExpression') {
          const api = runtimeMetaPath(node.right);
          if (['globalThis.Reflect', 'window.Reflect', 'self.Reflect'].includes(api)) reflectNamespaceBindings.add(target);
          if (['globalThis.Object', 'window.Object', 'self.Object'].includes(api)) objectNamespaceBindings.add(target);
          if (['globalThis.Proxy', 'window.Proxy', 'self.Proxy'].includes(api)) proxyConstructorBindings.add(target);
          const reflectMethod = /(?:^|\.)Reflect\./.test(api) ? api.slice(api.lastIndexOf('Reflect.') + 8) : '';
          const objectMethod = /(?:^|\.)Object\./.test(api) ? api.slice(api.lastIndexOf('Object.') + 7) : '';
          if (reflectMethod) reflectMethodBindings.set(target, reflectMethod);
          if (objectMethod) objectMethodBindings.set(target, objectMethod);
          if (api === 'Proxy.revocable' || api.endsWith('.Proxy.revocable')) proxyRevocableBindings.add(target);
        }
        if (target && node.right.type === 'MemberExpression') {
          const rightPath = memberPath(node.right);
          if (rightPath === 'chrome.scripting') scriptingNamespaceBindings.add(target);
          if (['chrome.scripting.executeScript', 'chrome.scripting.registerContentScripts'].includes(rightPath)) scriptingLoaderMethodBindings.set(target, rightPath.split('.').pop());
          if (['globalThis.eval', 'window.eval', 'self.eval', 'global.eval'].includes(rightPath)) dynamicCallableBindings.set(target, 'eval-alias');
          else if (['globalThis.Function', 'window.Function', 'self.Function'].includes(rightPath)) dynamicCallableBindings.set(target, 'function-constructor-alias');
          else if (['globalThis.setTimeout', 'window.setTimeout', 'self.setTimeout', 'globalThis.setInterval', 'window.setInterval', 'self.setInterval'].includes(rightPath)) {
            dynamicCallableBindings.set(target, 'string-timer-alias');
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
        const target = bindings.get(node.id);
        let source = node.init.type === 'Identifier' ? bindings.get(node.init) : null;
        if (!source && node.init.type === 'CallExpression' && node.init.callee.type === 'MemberExpression' &&
            node.init.callee.property.type === 'Identifier' && node.init.callee.property.name === 'bind' &&
            node.init.callee.object.type === 'Identifier') {
          source = bindings.get(node.init.callee.object);
        }
        if (target && source) {
          aliases.set(target, source);
          if (dynamicCallableBindings.has(source)) dynamicCallableBindings.set(target, dynamicCallableBindings.get(source));
          if (vmNamespaceBindings.has(source)) vmNamespaceBindings.add(target);
          if (vmMethodBindings.has(source)) vmMethodBindings.set(target, vmMethodBindings.get(source));
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
        const key = bindings.get(node.callee); if (key) calledBindings.add(key);
      }
      if (node.type === 'NewExpression' && node.callee.type === 'Identifier') {
        const key = bindings.get(node.callee); if (key) constructedBindings.add(key);
      }
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' &&
          ['setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame'].includes(node.callee.name) &&
          !bindings.get(node.callee) &&
          ![...functionDefs.values()].some(definition =>
            definition.file === file && definition.node.id?.name === node.callee.name)) {
        for (const arg of node.arguments) if (arg.type === 'Identifier') {
          const key = bindings.get(arg); if (key) callbackBindings.add(key);
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = node.callee.computed ? staticValue(node.callee.property, constants, 0, bindings) : node.callee.property.name;
        if (['addEventListener', 'addListener', 'then', 'catch', 'finally'].includes(method)) {
          for (const arg of node.arguments) if (arg.type === 'Identifier') {
            const key = bindings.get(arg); if (key) callbackBindings.add(key);
          }
        }
      }
      if (node.type === 'MemberExpression' && node.computed &&
          staticValue(node.property, constants, 0, bindings) === undefined) {
        const parentNode = parent;
        if (parentNode && parentNode.type === 'VariableDeclarator' && parentNode.init === node &&
            parentNode.id.type === 'Identifier') {
          const key = bindings.get(parentNode.id); if (key) computedValueBindings.set(key, node);
        } else if (parentNode && parentNode.type === 'AssignmentExpression' && parentNode.right === node &&
            parentNode.left.type === 'Identifier') {
          const key = bindings.get(parentNode.left); if (key) computedValueBindings.set(key, node);
        }
      }
    });
    const bindingsUsedAsCalls = new Set(calledBindings), bindingsUsedAsConstructors = new Set(constructedBindings),
      bindingsUsedAsCallbacks = new Set(callbackBindings);
    const propagateAliases = used => {
      let changed = true;
      while (changed) {
        changed = false;
        for (const [alias, source] of aliases) if (used.has(alias) && !used.has(source)) {
          used.add(source); changed = true;
        }
      }
    };
    propagateAliases(bindingsUsedAsCalls);
    propagateAliases(bindingsUsedAsConstructors);
    propagateAliases(bindingsUsedAsCallbacks);
    const computedValueRoles = new Map();
    for (const [key, member] of computedValueBindings) {
      if (bindingsUsedAsCalls.has(key)) computedValueRoles.set(member, 'indirect-call');
      else if (bindingsUsedAsConstructors.has(key)) computedValueRoles.set(member, 'indirect-construct');
      else if (bindingsUsedAsCallbacks.has(key)) computedValueRoles.set(member, 'indirect-callback');
    }
    visit(ast, node => {
      if (node.type === 'ImportDeclaration' && node.source.value) {
        const target = resolveModuleFile(file, node.source.value, fileSet, root, 'import');
        if (target) {
          addEdge(file, target, 'static-import', file, node.loc.start.line, node.source.value);
          for (const spec of node.specifiers) {
            const importedName = spec.imported ? (spec.imported.name || spec.imported.value) : 'default';
            imported.set(spec.local.name, { file: target, imported: importedName });
            const sourceKey = exportsByFile.get(target)?.get(importedName), targetKey = bindings.get(spec.local);
            if (sourceKey && targetKey) edges.push({
              from: rel(root, target) + '::' + sourceKey,
              to: rel(root, file) + '::' + targetKey,
              kind: 'cross-module-binding-import', file: rel(root, file),
              line: spec.loc.start.line, detail: importedName
            });
          }
        } else {
          addSite(file, node, 'static-import', node.source.value, null, 'unresolved-static-import', [], node.source.value);
        }
      }
    });

    visit(ast, (node, parent) => {
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
        const target = bindings.get(node.id);
        if (target && node.init.type === 'Identifier') {
          const source = bindings.get(node.init);
          if (node.init.name === 'Worker' && !bindings.get(node.init)) workerConstructorBindings.add(target);
          if (node.init.name === 'SharedWorker' && !bindings.get(node.init)) sharedWorkerConstructorBindings.add(target);
          if (node.init.name === 'document' || (source && documentNamespaceBindings.has(source))) documentNamespaceBindings.add(target);
          if (source && createElementMethodBindings.has(source)) createElementMethodBindings.add(target);
          if (source && appendChildMethodBindings.has(source)) appendChildMethodBindings.add(target);
          if (source && workerConstructorBindings.has(source)) workerConstructorBindings.add(target);
          if (source && sharedWorkerConstructorBindings.has(source)) sharedWorkerConstructorBindings.add(target);
          if (source && serviceWorkerContainerBindings.has(source)) serviceWorkerContainerBindings.add(target);
          if (source && workletBindings.has(source)) workletBindings.add(target);
          if (source && mutableLoaderCapabilityBindings.has(source)) mutableLoaderCapabilityBindings.add(target);
          if (source && scriptElementBindings.has(source)) scriptElementBindings.add(target);
        }
        if (target && node.init.type === 'MemberExpression') {
          let owner = node.init.object;
          while (owner && owner.type === 'MemberExpression') owner = owner.object;
          const base = owner && owner.type === 'Identifier' ? bindings.get(owner) : null;
          const prop = node.init.computed ? staticValue(node.init.property, constants, 0, bindings) : node.init.property.name;
          const isDocumentOwner = owner?.type === 'Identifier' && (owner.name === 'document' || (base && documentNamespaceBindings.has(base)));
          if (prop === 'createElement' && isDocumentOwner) createElementMethodBindings.add(target);
          if (prop === 'appendChild' && isDocumentOwner) appendChildMethodBindings.add(target);
          const initPath = staticMemberPath(node.init, constants, bindings);
          const initRoot = (() => { let current = node.init; while (current?.type === 'MemberExpression') current = current.object; return current; })();
          const initRootIsGlobal = initRoot?.type === 'Identifier' &&
            ['navigator', 'window', 'globalThis', 'self'].includes(initRoot.name) && !bindings.get(initRoot);
          if (initRootIsGlobal && ['navigator.serviceWorker', 'window.navigator.serviceWorker',
              'globalThis.navigator.serviceWorker', 'self.navigator.serviceWorker'].includes(initPath)) {
            serviceWorkerContainerBindings.add(target);
          }
          if (/(?:^|\.)(?:audioWorklet|paintWorklet|layoutWorklet)$/.test(initPath)) workletBindings.add(target);
          if (initRootIsGlobal && /^(?:window|globalThis|self)\.Worker$/.test(initPath)) {
            workerConstructorBindings.add(target);
          }
          if (initRootIsGlobal && /^(?:window|globalThis|self)\.SharedWorker$/.test(initPath)) {
            sharedWorkerConstructorBindings.add(target);
          }
        }
        if (target && node.init.type === 'CallExpression') {
          const callee = node.init.callee;
          const prop = callee.type === 'MemberExpression' ? (callee.computed ? staticValue(callee.property, constants, 0, bindings) : callee.property.name) : null;
          const base = callee.type === 'MemberExpression' && callee.object.type === 'Identifier' ? bindings.get(callee.object) : null;
          const isCreateElement = prop === 'createElement' && (callee.object.name === 'document' || (base && documentNamespaceBindings.has(base)));
          const isAliasedCreateElement = callee.type === 'Identifier' && createElementMethodBindings.has(bindings.get(callee));
          if ((isCreateElement || isAliasedCreateElement) && node.init.arguments[0]?.value === 'script') scriptElementBindings.add(target);
        }
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const target = bindings.get(node.left);
        if (target && node.right.type === 'Identifier') {
          const source = bindings.get(node.right);
          if (node.right.name === 'document' || (source && documentNamespaceBindings.has(source))) documentNamespaceBindings.add(target);
          if (source && createElementMethodBindings.has(source)) createElementMethodBindings.add(target);
          if (source && scriptElementBindings.has(source)) scriptElementBindings.add(target);
          if (source && serviceWorkerContainerBindings.has(source)) serviceWorkerContainerBindings.add(target);
          if (source && workletBindings.has(source)) workletBindings.add(target);
          if (source && workerConstructorBindings.has(source)) workerConstructorBindings.add(target);
          if (source && sharedWorkerConstructorBindings.has(source)) sharedWorkerConstructorBindings.add(target);
        }
        if (target && node.right.type === 'MemberExpression') {
          const rightPath = staticMemberPath(node.right, constants, bindings);
          let rightRoot = node.right;
          while (rightRoot?.type === 'MemberExpression') rightRoot = rightRoot.object;
          const rightRootIsGlobal = rightRoot?.type === 'Identifier' &&
            ['navigator', 'window', 'globalThis', 'self'].includes(rightRoot.name) && !bindings.get(rightRoot);
          if (rightRootIsGlobal && ['navigator.serviceWorker', 'window.navigator.serviceWorker',
              'globalThis.navigator.serviceWorker', 'self.navigator.serviceWorker'].includes(rightPath)) {
            serviceWorkerContainerBindings.add(target);
          }
          if (/(?:^|\.)(?:audioWorklet|paintWorklet|layoutWorklet)$/.test(rightPath)) workletBindings.add(target);
          if (rightRootIsGlobal && /^(?:window|globalThis|self)\.Worker$/.test(rightPath)) {
            workerConstructorBindings.add(target);
          }
          if (rightRootIsGlobal && /^(?:window|globalThis|self)\.SharedWorker$/.test(rightPath)) {
            sharedWorkerConstructorBindings.add(target);
          }
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.init && node.init.type === 'CallExpression' &&

          node.init.callee.type === 'MemberExpression' &&
          node.init.callee.object.type === 'Identifier' && node.init.callee.object.name === 'document' &&
          node.init.callee.property.name === 'createElement' &&
          node.init.arguments[0] && node.init.arguments[0].type === 'Literal' &&
          node.init.arguments[0].value === 'script') scriptElementBindings.add(bindings.get(node.id));
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
          node.left.object.type === 'Identifier' && scriptElementBindings.has(bindings.get(node.left.object))) {
        const property = node.left.computed ? staticValue(node.left.property, constants, 0, bindings) : node.left.property.name;
        if (property === 'src') {
          const spec = staticValue(node.right, constants, 0, bindings);
          const target = typeof spec === 'string' ? resolveInjected(spec) : null;
          addSite(file, node, 'dom-script-src-injection', spec, target, target ? 'resolved-local' : 'unresolved-dom-script-injection', [], staticPrefix(node.right, constants, bindings));
          const generatedBlobUrl = isGeneratedBlobUrlExpression(node.right);
          const generatedDataUrl = typeof spec === 'string' && /^data:/i.test(spec);
          if (generatedBlobUrl || generatedDataUrl) addSite(file, node, 'generated-script-source',
            generatedDataUrl ? spec : null, null, 'unresolved-generated-source', [],
            generatedDataUrl ? staticPrefix(node.right, constants, bindings) : null);
        }
        if (property === 'text' || property === 'textContent') {
          const source = staticValue(node.right, constants, 0, bindings);
          addSite(file, node, 'dom-script-inline-source', source, null,
            'unresolved-generated-source', [], staticPrefix(node.right, constants, bindings));
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' && scriptElementBindings.has(bindings.get(node.callee.object)) &&
          (node.callee.computed ? staticValue(node.callee.property, constants, 0, bindings) : node.callee.property.name) === 'setAttribute' &&
          node.arguments[0]?.value === 'src') {
        const spec = staticValue(node.arguments[1], constants, 0, bindings);
        const target = typeof spec === 'string' ? resolveInjected(spec) : null;
        addSite(file, node, 'dom-script-setAttribute-injection', spec, target, target ? 'resolved-local' : 'unresolved-dom-script-injection', [], staticPrefix(node.arguments[1], constants, bindings));
        const generatedDataUrl = typeof spec === 'string' && /^data:/i.test(spec);
        const sourceNode = node.arguments[1];
        const generatedBlobUrl = isGeneratedBlobUrlExpression(sourceNode);
        if (generatedDataUrl || generatedBlobUrl) addSite(file, node, 'generated-script-source',
          generatedDataUrl ? spec : null, null, 'unresolved-generated-source', [],
          generatedDataUrl ? staticPrefix(sourceNode, constants, bindings) : null);
      }
      if (node.type === 'ExportNamedDeclaration' && node.source) {
        const target = resolveModuleFile(file, node.source.value, fileSet, root, 'import');
        if (target) addEdge(file, target, 're-export', file, node.loc.start.line, node.source.value);
        else addSite(file, node, 're-export', node.source.value, null, 'unresolved-static-import', [], node.source.value);
      }
      if (node.type === 'ExportAllDeclaration' && node.source) {
        const target = resolveModuleFile(file, node.source.value, fileSet, root, 'import');
        if (target) addEdge(file, target, 're-export-all', file, node.loc.start.line, node.source.value);
        else addSite(file, node, 're-export-all', node.source.value, null, 'unresolved-static-import', [], node.source.value);
      }
      if (node.type === 'ImportExpression') {
        const spec = staticValue(node.source, constants, 0, bindings), target = typeof spec === 'string' ? resolveModuleFile(file, spec, fileSet, root, 'import') : null;
        addSite(file, node, 'dynamic-import', spec, target, target ? 'resolved-local' : 'unresolved-dynamic-import', [], staticPrefix(node.source, constants, bindings));
        if (isGeneratedBlobUrlExpression(node.source) || (typeof spec === 'string' && /^data:/i.test(spec))) {
          addSite(file, node, 'generated-module-source', typeof spec === 'string' ? spec : null, null,
            'unresolved-generated-source', [], typeof spec === 'string' ? staticPrefix(node.source, constants, bindings) : null);
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.id.name === 'fallbackAssignments' && node.init && node.init.type === 'ObjectExpression') {
        for (const entry of node.init.properties) {
          if (entry.type !== 'Property' || entry.value.type !== 'ArrayExpression') continue;
          const fallbackName = entry.value.elements[0];
          const spec = fallbackName && fallbackName.type === 'Literal' ? fallbackName.value : null;
          const target = typeof spec === 'string' ? resolveInjected(spec) : null;
          if (target) addEdge(file, target, 'packaged-data-fallback', file, entry.loc.start.line, spec);
        }
      }
      if (node.type === 'NewExpression') {
        const constructorName = node.callee.type === 'Identifier' ? node.callee.name : null;
        const constructorBinding = node.callee.type === 'Identifier' ? bindings.get(node.callee) : null;
        const constructorPath = staticMemberPath(node.callee, constants, bindings);
        let constructorRoot = node.callee;
        while (constructorRoot?.type === 'MemberExpression') constructorRoot = constructorRoot.object;
        const globalMemberWorker = constructorRoot?.type === 'Identifier' &&
          ['window', 'globalThis', 'self'].includes(constructorRoot.name) && !bindings.get(constructorRoot) &&
          /^(?:window|globalThis|self)\.(?:Worker|SharedWorker)$/.test(constructorPath);
        const workerCapabilityBinding = constructorBinding &&
          (workerConstructorBindings.has(constructorBinding) || sharedWorkerConstructorBindings.has(constructorBinding));
        const workerCapabilityMutable = Boolean(workerCapabilityBinding &&
          mutableLoaderCapabilityBindings.has(constructorBinding));
        const isWorker = (['Worker', 'SharedWorker'].includes(constructorName) && !bindings.get(node.callee)) ||
          globalMemberWorker || (workerCapabilityBinding && !workerCapabilityMutable) || workerCapabilityMutable;
        if (isWorker) {
          const sourceNode = node.arguments[0];
          const spec = staticLoaderSpecifier(sourceNode, constants, bindings);
          const target = !workerCapabilityMutable && typeof spec === 'string' ? resolveFile(file, spec, fileSet) : null;
          const workerKind = constructorName === 'SharedWorker' ||
            (globalMemberWorker && constructorPath.endsWith('.SharedWorker')) ||
            (constructorBinding && sharedWorkerConstructorBindings.has(constructorBinding))
            ? 'shared-worker-constructor' : 'worker-constructor';
          addSite(file, node, workerKind, spec, target,
            target ? 'resolved-local' : (workerKind === 'shared-worker-constructor'
              ? 'unresolved-shared-worker-target' : 'unresolved-worker-target'),
            [], staticPrefix(sourceNode, constants, bindings));
          const generatedBlobUrl = isGeneratedBlobUrlExpression(sourceNode);
          const generatedDataUrl = typeof spec === 'string' && /^data:/i.test(spec);
          if (generatedBlobUrl || generatedDataUrl) {
            const declaration = fileParents?.get(node);
            const instanceKey = declaration?.type === 'VariableDeclarator' && declaration.id?.type === 'Identifier'
              ? bindings.get(declaration.id) : null;
            if (instanceKey) generatedWorkerInstanceBindings.add(instanceKey);
          }
          if (generatedBlobUrl || generatedDataUrl) addSite(file, node,
            workerKind === 'shared-worker-constructor' ? 'generated-shared-worker-source' : 'generated-worker-source',
            generatedDataUrl ? spec : null, null, 'unresolved-generated-source', [],
            generatedDataUrl ? staticPrefix(sourceNode, constants, bindings) : null);
        }
      }
      if (node.type === 'CallExpression') {
        const appendCallee = node.callee;
        const appendMethod = appendCallee.type === 'MemberExpression'
          ? (appendCallee.computed ? staticValue(appendCallee.property, constants, 0, bindings) : appendCallee.property.name)
          : null;
        const appendBinding = appendCallee.type === 'Identifier' ? bindings.get(appendCallee) : null;
        const isAppendChild = appendMethod === 'appendChild' ||
          (appendBinding && appendChildMethodBindings.has(appendBinding));
        if (isAppendChild) {
          for (const arg of node.arguments) {
            if (arg.type !== 'Identifier' || !scriptElementBindings.has(bindings.get(arg))) continue;
            sites.push({ file: rel(root, file), line: node.loc.start.line, kind: 'dom-script-append', expression: arg.name, resolved: null, certainty: 'resolved-script-element-append', affectedRoots: [] });
          }
        }
      }
      if (node.type === 'CallExpression') {
        const callee = node.callee;
        const memberPath = n => { const parts = []; while (n && n.type === 'MemberExpression') { parts.unshift(n.computed ? staticValue(n.property, constants, 0, bindings) : n.property.name); n = n.object; } if (n && n.type === 'Identifier') { const key = bindings.get(n); parts.unshift(key && scriptingNamespaceBindings.has(key) ? 'chrome.scripting' : n.name); } return parts.filter(Boolean).join('.'); };
        const fullPath = memberPath(callee);
        const postMessageMethod = callee.type === 'MemberExpression' &&
          (callee.computed ? staticValue(callee.property, constants, 0, bindings) : callee.property.name) === 'postMessage';
        const workerReceiverKey = callee.type === 'MemberExpression' &&
          callee.object?.type === 'Identifier' ? bindings.get(callee.object) : null;
        if (postMessageMethod && workerReceiverKey && generatedWorkerInstanceBindings.has(workerReceiverKey)) {
          for (const argument of node.arguments) {
            if (argument?.type !== 'ObjectExpression') continue;
            for (const property of argument.properties) {
              if (property.type !== 'Property' || property.value?.type !== 'Identifier' ||
                  !generatedBlobUrlBindings.has(bindings.get(property.value))) continue;
              const payloadName = property.key?.name || property.key?.value || property.value.name;
              addSite(file, property, 'generated-worker-message-payload', payloadName, null,
                'unresolved-generated-source-payload', [], null);
            }
          }
        }
        const documentWrite = ['document.write', 'document.writeln', 'window.document.write',
          'window.document.writeln', 'globalThis.document.write', 'globalThis.document.writeln'].includes(fullPath);
        if (documentWrite) {
          for (const argument of node.arguments) {
            const markup = staticValue(argument, constants, 0, bindings);
            if (typeof markup === 'string' && /<script\b/i.test(markup)) {
              addSite(file, node, 'document-write-script-injection', markup, null,
                'unresolved-generated-source', [], staticPrefix(argument, constants, bindings));
            }
          }
        }
        if (callee.type === 'Identifier' && callee.name === 'fetchPackagedJsonAssignment') {
          const spec = staticValue(node.arguments[0], constants, 0, bindings);
          const target = typeof spec === 'string' ? resolveInjected(spec) : null;
          if (target) addEdge(file, target, 'packaged-data-fetch', file, node.loc.start.line, spec);
          else if (spec !== undefined) addSite(file, node, 'packaged-data-fetch', spec, null, 'unresolved-packaged-data-fetch', [], staticPrefix(node.arguments[0], constants, bindings));
        }
        if (callee.type === 'Identifier' && callee.name === 'importScripts' &&
            (hasLocalImportScriptsBinding || bindings.get(callee))) {
          addSite(file, node, 'importScripts', null, null, 'unresolved-shadowed-importScripts', [], staticPrefix(node.arguments[0], constants, bindings));
        } else if (callee.type === 'Identifier' && importScriptsAliasBindings.has(bindings.get(callee))) {
          const aliasBinding = bindings.get(callee);
          if (mutableImportScriptsAliasBindings.has(aliasBinding)) {
            addSite(file, node, 'importScripts', null, null,
              'unresolved-mutable-aliased-importScripts', [], staticPrefix(node.arguments[0], constants, bindings));
          } else {
            for (const arg of node.arguments) {
              const boundedValues = arg.type === 'Identifier' ? loopValues.get(bindings.get(arg)) : null;
              const specs = Array.isArray(boundedValues) ? boundedValues : [staticValue(arg, constants, 0, bindings)];
              for (const spec of specs) {
                const target = typeof spec === 'string' ? resolveFile(file, spec, fileSet) : null;
                addSite(file, node, 'importScripts', spec, target,
                  target ? 'resolved-local' : 'unresolved-aliased-importScripts',
                  [], staticPrefix(arg, constants, bindings));
              }
            }
          }
        } else if (callee.type === 'Identifier' && callee.name === 'importScripts') {
          for (const arg of node.arguments) {
            const boundedValues = arg.type === 'Identifier' ? loopValues.get(bindings.get(arg)) : null;
            const specs = Array.isArray(boundedValues) ? boundedValues : [staticValue(arg, constants, 0, bindings)];
            for (const spec of specs) {
              const target = typeof spec === 'string' ? resolveFile(file, spec, fileSet) : null;
              addSite(file, node, 'importScripts', spec, target, target ? 'resolved-local' : 'unresolved-importScripts', [], staticPrefix(arg, constants, bindings));
              if (isGeneratedBlobUrlExpression(arg) || (typeof spec === 'string' && /^data:/i.test(spec))) {
                addSite(file, node, 'generated-importScripts-source', typeof spec === 'string' ? spec : null,
                  null, 'unresolved-generated-source', [], typeof spec === 'string' ? staticPrefix(arg, constants, bindings) : null);
              }
            }
          }
        }
        const method = callee.type === 'MemberExpression' ? (callee.computed ? staticValue(callee.property, constants, 0, bindings) : callee.property.name) :
          callee.type === 'Identifier' ? scriptingLoaderMethodBindings.get(bindings.get(callee)) : null;
        const object = callee.type === 'MemberExpression' ? memberPath(callee.object) :
          callee.type === 'Identifier' && scriptingLoaderMethodBindings.has(bindings.get(callee)) ? 'chrome.scripting' : null;
        let serviceWorkerRoot = callee;
        while (serviceWorkerRoot?.type === 'MemberExpression') serviceWorkerRoot = serviceWorkerRoot.object;
        const serviceWorkerGlobalRoot = serviceWorkerRoot?.type === 'Identifier' &&
          ['navigator', 'window', 'globalThis', 'self'].includes(serviceWorkerRoot.name) &&
          !bindings.get(serviceWorkerRoot);
        const serviceWorkerAliasBinding = callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' ? bindings.get(callee.object) : null;
        const serviceWorkerAliasCandidate = Boolean(serviceWorkerAliasBinding &&
          serviceWorkerContainerBindings.has(serviceWorkerAliasBinding));
        const serviceWorkerAliasMutable = Boolean(serviceWorkerAliasCandidate &&
          mutableLoaderCapabilityBindings.has(serviceWorkerAliasBinding));
        const serviceWorkerAlias = serviceWorkerAliasCandidate && !serviceWorkerAliasMutable;
        const serviceWorkerRegister = method === 'register' && (serviceWorkerAlias || serviceWorkerAliasMutable ||
          (serviceWorkerGlobalRoot && ['navigator.serviceWorker.register', 'window.navigator.serviceWorker.register',
            'globalThis.navigator.serviceWorker.register', 'self.navigator.serviceWorker.register'].includes(fullPath)));
        const workletAliasBinding = callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' ? bindings.get(callee.object) : null;
        const workletAliasCandidate = Boolean(workletAliasBinding && workletBindings.has(workletAliasBinding));
        const workletAliasMutable = Boolean(workletAliasCandidate &&
          mutableLoaderCapabilityBindings.has(workletAliasBinding));
        const workletAlias = workletAliasCandidate && !workletAliasMutable;
        const workletModule = method === 'addModule' && (workletAlias || workletAliasMutable ||
          /(?:^|\.)(?:audioWorklet|paintWorklet|layoutWorklet)\.addModule$/.test(fullPath));
        if (serviceWorkerRegister || workletModule) {
          const sourceNode = node.arguments[0];
          const spec = staticLoaderSpecifier(sourceNode, constants, bindings);
          const loaderAliasMutable = serviceWorkerAliasMutable || workletAliasMutable;
          const target = !loaderAliasMutable && typeof spec === 'string' ? resolveFile(file, spec, fileSet) : null;
          const kind = serviceWorkerRegister ? 'service-worker-register' : 'worklet-module';
          addSite(file, node, kind, spec, target,
            target ? 'resolved-local' : (serviceWorkerRegister
              ? 'unresolved-service-worker-target' : 'unresolved-worklet-module'),
            [], staticPrefix(sourceNode, constants, bindings));
          const generatedBlobUrl = isGeneratedBlobUrlExpression(sourceNode);
          const generatedDataUrl = typeof spec === 'string' && /^data:/i.test(spec);
          if (generatedBlobUrl || generatedDataUrl) {
            const generatedKind = workletModule ? 'generated-worklet-source' : 'generated-service-worker-source';
            addSite(file, node, generatedKind, generatedDataUrl ? spec : null, null,
              'unresolved-generated-source', [], generatedDataUrl
                ? staticPrefix(sourceNode, constants, bindings) : null);
          }
        }
        if (method === 'executeScript' && object === 'chrome.scripting') {
          let foundFiles = [];
          let foundFilesProperty = false;
          let foundFunction = false;
          for (const arg of node.arguments) visit(arg, child => {
            if (child.type === 'Property' && (child.key.name === 'files' || child.key.value === 'files')) {
              foundFilesProperty = true;
              const candidates = staticValue(child.value, constants, 0, bindings);
              if (Array.isArray(candidates)) {
                for (const spec of candidates) {
                  const target = typeof spec === 'string' ? resolveInjected(spec) : null;
                  addSite(file, child, 'chrome.scripting.executeScript.files', spec, target, target ? 'resolved-local' : 'unresolved-script-injection', [], typeof spec === 'string' ? spec : null);
                  if (target) foundFiles.push(target);
                }
              } else {
                addSite(file, child, 'chrome.scripting.executeScript.files', null, null, 'unresolved-script-injection', [], staticPrefix(child.value, constants, bindings));
              }
            }
            if (child.type === 'Property' && (child.key.name === 'func' || child.key.value === 'func')) {
              foundFunction = true;
              sites.push({ file: rel(root, file), line: child.loc.start.line, kind: 'chrome.scripting.executeScript.func', expression: '[function value]', resolved: null, certainty: 'inline-function-body', affectedRoots: [] });
            }
          });
          if (!foundFilesProperty && !foundFunction) uncertainty.push({ file: rel(root, file), line: node.loc.start.line, kind: 'chrome.scripting.executeScript', certainty: 'unresolved-injection-target', affectedRoots: [] });
        }
        if (method === 'registerContentScripts' && object === 'chrome.scripting') {
          let foundJsProperty = false;
          visit(node.arguments[0], child => {
            if (child.type !== 'Property' || (child.key.name !== 'js' && child.key.value !== 'js')) return;
            foundJsProperty = true;
            const entries = child.value.type === 'ArrayExpression'
              ? child.value.elements.map(entry => ({
                node: entry,
                spec: entry && entry.type === 'ObjectExpression'
                  ? entry.properties.find(property => property.type === 'Property' &&
                    (property.key.name === 'file' || property.key.value === 'file'))?.value
                  : entry
              }))
              : staticValue(child.value, constants, 0, bindings);
            if (Array.isArray(entries)) {
              for (const entry of entries) {
                const spec = entry && Object.prototype.hasOwnProperty.call(entry, 'spec') ? entry.spec : entry;
                const value = typeof spec === 'string' ? spec : staticValue(spec, constants, 0, bindings);
                const target = typeof value === 'string' ? resolveInjected(value) : null;
                addSite(file, entry && entry.node || child, 'chrome.scripting.registerContentScripts', value, target,
                  target ? 'resolved-local' : 'unresolved-registered-script', [],
                  typeof value === 'string' ? value : staticPrefix(spec, constants, bindings));
              }
            } else {
              addSite(file, child, 'chrome.scripting.registerContentScripts', null, null,
                'unresolved-registered-script', [], staticPrefix(child.value, constants, bindings));
            }
          });
          // Options assembled by a helper, alias, or object spread are not
          // statically visible here. Preserve uncertainty instead of silently
          // treating the registration as if it loaded no code.
          if (!foundJsProperty) {
            addSite(file, node, 'chrome.scripting.registerContentScripts', null, null,
              'unresolved-registered-script', [], staticPrefix(node.arguments[0], constants, bindings));
          }
        }
        const isDirectRequire = (callee.type === 'Identifier' &&
          (isUnshadowedRequire(callee) || requireFunctionBindings.has(bindings.get(callee)))) ||
          (callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && callee.object.name === 'module' &&
            !bindings.get(callee.object) &&
            (callee.computed ? staticValue(callee.property, constants, 0, bindings) : callee.property.name) === 'require');
        const isCreatedRequire = callee.type === 'Identifier' && createRequireResultBindings.has(bindings.get(callee));
        const wrapperKey = bindings.get(callee) || callee.name;
        const isRequireWrapper = callee.type === 'Identifier' && loaderWrapperBindings.has(wrapperKey);
        if (isRequireWrapper) {
          const spec = staticValue(node.arguments[0], constants, 0, bindings);
          const wrapperBase = loaderWrapperBaseFiles.has(bindings.get(callee))
            ? loaderWrapperBaseFiles.get(bindings.get(callee)) : file;
          const target = typeof spec === 'string' && wrapperBase
            ? resolveModuleFile(wrapperBase, spec, fileSet, root, 'require') : null;
          if (target) addEdge(file, target, 'commonjs-require-wrapper', file, node.loc.start.line, spec);
          else addSite(file, node, 'require-wrapper', spec, null,
            wrapperBase === null ? 'unresolved-createRequire-base-context' : 'unresolved-require-wrapper-argument',
            [], staticPrefix(node.arguments[0], constants, bindings));
        }
        if (isDirectRequire || isCreatedRequire) {
          const spec = staticValue(node.arguments[0], constants, 0, bindings);
          const requireBase = isCreatedRequire ? createRequireResultBindings.get(bindings.get(callee)) : file;
          const target = typeof spec === 'string' && requireBase ? resolveModuleFile(requireBase, spec, fileSet, root, 'require') : null;
          if (target) addEdge(file, target, isCreatedRequire ? 'commonjs-createRequire' : 'commonjs-require', file, node.loc.start.line, spec);
          else addSite(file, node, isCreatedRequire ? 'createRequire' : 'require', spec, null,
            isCreatedRequire && !requireBase ? 'unresolved-createRequire-base-context' :
              (typeof spec === 'string' && !spec.startsWith('.') ? 'unresolved-package-require' : 'unresolved-dynamic-require'),
            [], staticPrefix(node.arguments[0], constants, bindings));
        }
        if (isCreateRequireFactoryExpression(callee)) {
          addSite(file, node, 'createRequire-factory', staticValue(node.arguments[0], constants, 0, bindings), null,
            'createRequire-base-context', [], staticPrefix(node.arguments[0], constants, bindings));
        }
        // Interprocedural direct-call and callback argument edges. Imported function
        // aliases are resolved to the declaring module; unresolved names are not guessed.
        if (callee.type === 'Identifier') {
          const resolvedTarget = resolveCallableOwner(file, callee);
          const targetFunction = resolvedTarget ? { file: resolvedTarget.file, node: resolvedTarget.node } : null;
          if (targetFunction) {
            addEdge(file, targetFunction.file, 'function-call', file, node.loc.start.line, callee.name);
            for (let i = 0; i < Math.min(node.arguments.length, targetFunction.node.params.length); i++) {
              const arg = node.arguments[i], param = targetFunction.node.params[i];
              if (arg.type === 'FunctionExpression' || arg.type === 'ArrowFunctionExpression') {
                sites.push({ file: rel(root, file), line: arg.loc.start.line, kind: 'callback-argument', expression: callee.name + '[' + i + ']', resolved: null, certainty: 'resolved-inline-callback', affectedRoots: [] });
                if (param.type === 'Identifier') {
                  const targetKey = bindingByFile.get(targetFunction.file).get(param);
                  if (targetKey) edges.push({ from: rel(root, file) + '::function@' + arg.loc.start.line, to: rel(root, targetFunction.file) + '::' + targetKey, kind: 'cross-module-callback-parameter', file: rel(root, file), line: node.loc.start.line, detail: callee.name });
                }
              }
              if (arg.type === 'Identifier' && param.type === 'Identifier') {
                const sourceKey = bindings.get(arg), targetKey = bindingByFile.get(targetFunction.file).get(param);
                if (sourceKey && targetKey) edges.push({ from: rel(root, file) + '::' + sourceKey, to: rel(root, targetFunction.file) + '::' + targetKey, kind: 'function-argument', file: rel(root, file), line: node.loc.start.line, detail: callee.name });
              }
            }
            const returnedIdentifiers = [];
            visit(targetFunction.node.body, returned => {
              if (returned.type === 'ReturnStatement' && returned.argument && returned.argument.type === 'Identifier') {
                returnedIdentifiers.push(returned.argument);
              }
            });
            if (returnedIdentifiers.length) addEdge(targetFunction.file, file, 'cross-module-function-return', file, node.loc.start.line, callee.name);
            const assigned = parent && parent.type === 'VariableDeclarator' && parent.init === node && parent.id.type === 'Identifier'
              ? bindings.get(parent.id) : null;
            if (assigned) for (const returnedIdentifier of returnedIdentifiers) {
              const sourceKey = bindingByFile.get(targetFunction.file).get(returnedIdentifier);
              if (sourceKey) edges.push({
                from: rel(root, targetFunction.file) + '::' + sourceKey,
                to: rel(root, file) + '::' + assigned,
                kind: 'cross-module-returned-binding', file: rel(root, file),
                line: node.loc.start.line, detail: callee.name
              });
            }
          }
        }
      }
      if (node.type === 'MemberExpression' && node.object.type === 'Identifier' && imported.has(node.object.name)) {
        const info = imported.get(node.object.name);
        const property = node.computed ? staticValue(node.property, constants, 0, bindings) : node.property.name;
        sites.push({
          file: rel(root, file), line: node.loc.start.line,
          kind: 'cross-module-property-read', expression: node.object.name + '[' + (property === undefined ? 'dynamic' : String(property)) + ']',
          resolved: rel(root, info.file), certainty: property === undefined ? 'unresolved-dynamic-property' : 'resolved-property-key',
          affectedRoots: []
        });
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init && node.init.type === 'Identifier') {
        const from = bindings.get(node.init), to = bindings.get(node.id);
        if (from && to) edges.push({ from: rel(root, file) + '::' + from, to: rel(root, file) + '::' + to, kind: 'binding-alias', file: rel(root, file), line: node.loc.start.line, detail: node.id.name });
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = node.callee.computed ? staticValue(node.callee.property, constants, 0, bindings) : node.callee.property.name;
        if (['set', 'add', 'push', 'unshift'].includes(method)) {
          const receiver = node.callee.object.type === 'Identifier' ? bindings.get(node.callee.object) : null;
          for (const arg of node.arguments) if (arg.type === 'Identifier') {
            const value = bindings.get(arg);
            if (receiver && value) edges.push({ from: rel(root, file) + '::' + value, to: rel(root, file) + '::' + receiver, kind: 'container-store', file: rel(root, file), line: node.loc.start.line, detail: method });
          }
        }
        if (['get', 'pop', 'shift'].includes(method)) {
          const receiver = node.callee.object.type === 'Identifier' ? bindings.get(node.callee.object) : null;
          const assigned = parent && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier' ? bindings.get(parent.id) : null;
          if (receiver && assigned) edges.push({ from: rel(root, file) + '::' + receiver, to: rel(root, file) + '::' + assigned, kind: 'container-read', file: rel(root, file), line: node.loc.start.line, detail: method });
        }
      }
      if (node.type === 'MemberExpression' && node.computed) {
        const key = staticValue(node.property, constants, 0, bindings);
        const finiteLoopKeys = node.property.type === 'Identifier'
          ? immutableLiteralLoopValuesByFile.get(file)?.get(bindings.get(node.property))
          : null;
        const finiteArgumentKeys = node.property.type === 'Identifier'
          ? computedFunctionArgumentValuesByFile.get(file)?.get(bindings.get(node.property))
          : null;
        const finiteCallbackKeys = node.property.type === 'Identifier'
          ? computedCallbackArgumentValuesByFile.get(file)?.get(bindings.get(node.property))
          : null;
        const finiteKeys = Array.isArray(finiteLoopKeys) ? finiteLoopKeys
          : Array.isArray(finiteArgumentKeys) ? finiteArgumentKeys : finiteCallbackKeys;
        if (key === undefined && Array.isArray(finiteKeys) && finiteKeys.length) {
          for (const finiteKey of finiteKeys) sites.push({
            file: rel(root, file), line: node.loc.start.line, kind: 'constant-computed-property',
            expression: String(finiteKey), resolved: null, certainty: 'resolved-constant-key', affectedRoots: []
          });
        } else if (key === undefined) {
          const accessRole = parent && parent.type === 'CallExpression' && parent.callee === node ? 'call' :
            parent && parent.type === 'NewExpression' && parent.callee === node ? 'construct' :
            computedValueRoles.get(node) ||
            (parent && parent.type === 'MemberExpression' && ['call', 'apply', 'bind'].includes(parent.property.name) &&
              parents.get(parent) && parents.get(parent).type === 'CallExpression' ? 'indirect-call' : null) ||
            (parent && parent.type === 'CallExpression' && parent.arguments.includes(node) &&
              ((parent.callee.type === 'Identifier' && ['setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback'].includes(parent.callee.name)) ||
               (parent.callee.type === 'MemberExpression' && ['addEventListener', 'addListener', 'then', 'catch', 'finally'].includes(parent.callee.computed ? staticValue(parent.callee.property, constants, 0, bindings) : parent.callee.property.name))) ? 'indirect-callback' : null) ||
            (parent && parent.type === 'AssignmentExpression' && parent.left === node ? 'write' :
            parent && parent.type === 'UpdateExpression' && parent.argument === node ? 'update' : 'read-or-other');
          uncertainty.push({
            file: rel(root, file), line: node.loc.start.line, kind: 'unresolved-computed-property',
            certainty: 'unresolved-computed-property', expression: sourceText.slice(node.start, node.end).slice(0, 240),
            propertyExpression: sourceText.slice(node.property.start, node.property.end).slice(0, 120),
            accessRole, parentType: parent ? parent.type : null, affectedRoots: []
          });
        } else sites.push({ file: rel(root, file), line: node.loc.start.line, kind: 'constant-computed-property', expression: String(key), resolved: null, certainty: 'resolved-constant-key', affectedRoots: [] });
      }
    });
  }

  // Fold the existing per-file runtime-flow evidence into this unified graph.
  // These binding-level edges are deliberately namespaced by source file so
  // same-named locals in different modules cannot be conflated.
  const runtimeFlow = require('./ast-runtime-flow-reachability-audit');
  const runtimeFlowProfile = [];
  const runtimeFlowStarted = process.hrtime.bigint();
  for (const [file, ast] of asts) {
    const fileStarted = process.hrtime.bigint();
    // Reuse the AST parsed above. This removes a second disk read and Acorn
    // parse per file while retaining the runtime-flow analyzer's own scope and
    // flow analysis over the same syntax tree.
    const local = runtimeFlow.analyzeFile(root, file, ast, bindingByFile.get(file).scopeManager);
    runtimeFlowProfile.push({
      file: rel(root, file),
      durationMs: Number(process.hrtime.bigint() - fileStarted) / 1e6,
      flowEdges: local.flowEdges.length,
      findings: local.findings.length,
      phaseProfile: runtimeFlow.getPhaseProfile(local)
    });
    for (const edge of local.flowEdges) {
      edges.push({
        from: rel(root, file) + '::' + edge.from,
        to: rel(root, file) + '::' + edge.to,
        kind: 'runtime-flow:' + edge.kind,
        file: rel(root, file),
        line: edge.line,
        detail: edge.detail || null
      });
    }
  }

  // Reachability and uncertainty are scoped to individual roots. A dynamic site
  // only taints descendants of the root that can reach its source file.
  const outgoing = new Map();
  for (const edge of edges) {
    if (!edge.from.includes('::')) {
      if (!outgoing.has(edge.from)) outgoing.set(edge.from, new Set());
      outgoing.get(edge.from).add(edge.to);
    }
  }
  const rootReach = new Map();
  for (const entry of roots) {
    const seen = new Set([entry]), queue = [entry];
    while (queue.length) { const current = queue.shift(); for (const next of outgoing.get(rel(root, current)) || []) { const absolute = path.resolve(root, next); if (!seen.has(absolute)) { seen.add(absolute); queue.push(absolute); } } }
    rootReach.set(entry, seen);
  }
  for (const site of uncertainty) {
    const source = path.resolve(root, site.file);
    site.affectedRoots = [...rootReach].filter(([, seen]) => seen.has(source)).map(([entry]) => rel(root, entry)).sort();
  }
  const reachable = new Set([...rootReach.values()].flatMap(set => [...set]));
  const unresolvedByRoot = {}, uncertainFileRoots = new Map();
  const loaderUncertainty = uncertainty.filter(site => [
    'dynamic-import', 'importScripts', 'chrome.scripting.executeScript.files',
    'chrome.scripting.registerContentScripts', 'worker-constructor', 'dom-script-src-injection',
    'dom-script-setAttribute-injection', 'require',
    // Generated source may hide additional loaders or references. Keep the
    // affected root's otherwise-unreached files uncertain rather than dead.
    'unresolved-dynamic-execution', 'string-timer-execution'
  ].includes(site.kind));
  // Root reachability is already known for every uncertainty site. Group
  // loader uncertainty by its source file and scope so candidate path matching
  // is performed once per distinct scope, not once per root and site. The
  // affected-root sets are then unioned onto the same candidate inventory.
  for (const [entry] of rootReach) unresolvedByRoot[rel(root, entry)] = [];
  for (const site of uncertainty) {
    for (const entry of site.affectedRoots || []) {
      unresolvedByRoot[entry]?.push({
        file: site.file, line: site.line, kind: site.kind, scopePath: site.scopePath || null
      });
    }
  }
  const loaderGroups = new Map();
  for (const site of loaderUncertainty) {
    const prefix = typeof site.scopePath === 'string' && site.scopePath.length ? site.scopePath : null;
    const key = JSON.stringify([site.file, prefix]);
    if (!loaderGroups.has(key)) loaderGroups.set(key, { file: site.file, prefix, affectedRoots: new Set() });
    const group = loaderGroups.get(key);
    for (const entry of site.affectedRoots || []) group.affectedRoots.add(entry);
  }
  // The file inventory is already sorted by absolute path. Use a lower-bound
  // lookup for scoped prefixes instead of rescanning all files for every
  // distinct loader group. Unscoped uncertainty still intentionally covers the
  // complete inventory.
  const firstAtOrAfter = target => {
    let low = 0, high = files.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (files[middle] < target) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  for (const group of loaderGroups.values()) {
    if (!group.affectedRoots.size) continue;
    const source = path.resolve(root, group.file);
    const base = group.prefix ? path.resolve(path.dirname(source), group.prefix) : null;
    const candidates = [];
    if (!base) candidates.push(...files);
    else {
      if (fileSet.has(base)) candidates.push(base);
      const descendantPrefix = base.endsWith(path.sep) ? base : base + path.sep;
      for (let index = firstAtOrAfter(descendantPrefix);
        index < files.length && files[index].startsWith(descendantPrefix); index++) {
        candidates.push(files[index]);
      }
    }
    for (const candidate of candidates) {
      if (reachable.has(candidate)) continue;
      if (!uncertainFileRoots.has(candidate)) uncertainFileRoots.set(candidate, new Set());
      const affected = uncertainFileRoots.get(candidate);
      for (const entry of group.affectedRoots) affected.add(entry);
    }
  }
  const uncertainFiles = [...uncertainFileRoots].map(([file, affectedRoots]) => ({
    file: rel(root, file), status: 'uncertain-dynamic-target', affectedRoots: [...affectedRoots].sort()
  })).sort((a, b) => a.file.localeCompare(b.file));
  const uncertainSet = new Set([...uncertainFileRoots.keys()]);
  const unreachableInventory = files.filter(file => !reachable.has(file)).map(file => rel(root, file));
  const definiteUnreachable = files.filter(file => !reachable.has(file) && !uncertainSet.has(file)).map(file => rel(root, file));
  const uncertaintyByKind = new Map();
  const uncertaintyByFile = new Map();
  const uncertaintyByRoot = new Map();
  for (const site of uncertainty) {
    uncertaintyByKind.set(site.kind, (uncertaintyByKind.get(site.kind) || 0) + 1);
    if (!uncertaintyByFile.has(site.file)) uncertaintyByFile.set(site.file, new Map());
    const kinds = uncertaintyByFile.get(site.file);
    kinds.set(site.kind, (kinds.get(site.kind) || 0) + 1);
    for (const affectedRoot of site.affectedRoots || []) {
      if (!uncertaintyByRoot.has(affectedRoot)) uncertaintyByRoot.set(affectedRoot, new Map());
      const rootKinds = uncertaintyByRoot.get(affectedRoot);
      rootKinds.set(site.kind, (rootKinds.get(site.kind) || 0) + 1);
    }
  }
  const topUncertaintyFiles = [...uncertaintyByFile].map(([file, kinds]) => ({
    file, total: [...kinds.values()].reduce((sum, count) => sum + count, 0), kinds: Object.fromEntries(kinds)
  })).sort((a, b) => b.total - a.total || a.file.localeCompare(b.file)).slice(0, 25);
  const computedPropertyRoles = new Map();
  const computedPropertyKeys = new Map();
  for (const site of uncertainty) {
    if (site.kind !== 'unresolved-computed-property') continue;
    const role = site.accessRole || 'unclassified';
    computedPropertyRoles.set(role, (computedPropertyRoles.get(role) || 0) + 1);
    const key = site.propertyExpression || '[unknown]';
    if (!computedPropertyKeys.has(key)) computedPropertyKeys.set(key, { count: 0, examples: [] });
    const entry = computedPropertyKeys.get(key);
    entry.count++;
    if (entry.examples.length < 3) entry.examples.push({ file: site.file, line: site.line, role });
  }
  const topComputedPropertyKeys = [...computedPropertyKeys].map(([expression, value]) => ({
    expression, count: value.count, examples: value.examples
  })).sort((a, b) => b.count - a.count || a.expression.localeCompare(b.expression)).slice(0, 40);
  const computedPropertyCallSites = uncertainty.filter(site =>
    site.kind === 'unresolved-computed-property' && ['call', 'construct', 'indirect-call', 'indirect-construct', 'indirect-callback'].includes(site.accessRole)
  ).map(site => ({ file: site.file, line: site.line, expression: site.expression, propertyExpression: site.propertyExpression, role: site.accessRole, affectedRoots: site.affectedRoots }));
  const unresolvedExternalCallbackOwners = uncertainty.filter(site =>
    site.kind === 'unresolved-external-callback-owner'
  );
  const callbackRegistrationSites = sites.filter(site => site.kind === 'external-callback-registration');
  const callbackRegistrationByLocation = new Map();
  for (const site of callbackRegistrationSites) {
    const key = [site.file, site.line, site.column ?? '', site.sourceOffset ?? '', site.expression, site.registrationApi || ''].join('::');
    if (!callbackRegistrationByLocation.has(key)) callbackRegistrationByLocation.set(key, []);
    callbackRegistrationByLocation.get(key).push(site);
  }
  const callbackObservationGroups = new Map();
  for (const observation of unresolvedExternalCallbackOwners) {
    const key = [observation.file, observation.line, observation.column ?? '', observation.sourceOffset ?? '', observation.expression, observation.registrationApi || ''].join('::');
    const registrations = callbackRegistrationByLocation.get(key) || [];
    if (!callbackObservationGroups.has(key)) callbackObservationGroups.set(key, {
      file: observation.file, line: observation.line, column: observation.column ?? null,
      sourceOffset: observation.sourceOffset ?? null, expression: observation.expression,
      registrationApi: observation.registrationApi || null, observationCount: 0,
      certainty: observation.certainty || null, callbackNames: [], callbackTargets: [],
      receiverExpressions: [], receiverNodeTypes: [], receiverBindings: [], receiverCallees: [],
      ownershipCertainties: []
    });
    const group = callbackObservationGroups.get(key);
    group.observationCount++;
    if (observation.receiverExpression && !group.receiverExpressions.includes(observation.receiverExpression)) {
      group.receiverExpressions.push(observation.receiverExpression);
    }
    if (observation.receiverNodeType && !group.receiverNodeTypes.includes(observation.receiverNodeType)) {
      group.receiverNodeTypes.push(observation.receiverNodeType);
    }
    if (observation.receiverBinding && !group.receiverBindings.includes(observation.receiverBinding)) {
      group.receiverBindings.push(observation.receiverBinding);
    }
    if (observation.receiverCallee && !group.receiverCallees.includes(observation.receiverCallee)) {
      group.receiverCallees.push(observation.receiverCallee);
    }
    for (const registration of registrations) {
      if (registration.callback && !group.callbackNames.includes(registration.callback)) {
        group.callbackNames.push(registration.callback);
      }
      for (const target of registration.callbackTargets || []) {
        if (target && !group.callbackTargets.includes(target)) group.callbackTargets.push(target);
      }
      if (registration.certainty && !group.ownershipCertainties.includes(registration.certainty)) {
        group.ownershipCertainties.push(registration.certainty);
      }
    }
  }
  const callbackGroups = [...callbackObservationGroups.values()].map(group => ({
    ...group,
    callback: group.callbackNames.length === 1 ? group.callbackNames[0]
      : group.callbackNames.length ? '[multiple callback expressions]' : null,
    callbackTarget: group.callbackTargets.length === 1 ? group.callbackTargets[0] : null,
    ownership: group.ownershipCertainties.length === 1 ? group.ownershipCertainties[0]
      : group.ownershipCertainties.length ? 'multiple-registration-ownership-states'
        : group.certainty || 'unresolved',
    ownershipCertainties: group.ownershipCertainties
  })).sort((a, b) =>
    a.file.localeCompare(b.file) || a.line - b.line || String(a.expression).localeCompare(String(b.expression)));
  const callbackGroupsByFile = new Map();
  for (const group of callbackGroups) {
    if (!callbackGroupsByFile.has(group.file)) callbackGroupsByFile.set(group.file, {
      observations: 0, uniqueSourceLocations: 0, sourceLocations: []
    });
    const entry = callbackGroupsByFile.get(group.file);
    entry.observations += group.observationCount;
    entry.uniqueSourceLocations++;
    entry.sourceLocations.push({ line: group.line, column: group.column, sourceOffset: group.sourceOffset,
      expression: group.expression, registrationApi: group.registrationApi,
      observationCount: group.observationCount,
      ownership: group.ownership, callbackTargets: group.callbackTargets,
      receiverExpressions: group.receiverExpressions, receiverNodeTypes: group.receiverNodeTypes,
      receiverBindings: group.receiverBindings, receiverCallees: group.receiverCallees });
  }
  const uniqueCallbackSourceExpressions = new Set(callbackGroups.map(group =>
    [group.file, group.expression, group.registrationApi || ''].join('::')));
  const unresolvedExternalCallbackSites = {
    total: unresolvedExternalCallbackOwners.length,
    uniqueSourceExpressions: uniqueCallbackSourceExpressions.size,
    uniqueSourceLocations: callbackGroups.length,
    additionalObservationsBeyondUniqueExpressions:
      unresolvedExternalCallbackOwners.length - uniqueCallbackSourceExpressions.size,
    duplicateObservationsAtSameLocation: unresolvedExternalCallbackOwners.length - callbackGroups.length,
    byOwnership: Object.fromEntries([...callbackGroups.reduce((counts, group) => {
      counts.set(group.ownership, (counts.get(group.ownership) || 0) + group.observationCount);
      return counts;
    }, new Map())].sort((a, b) => b[1] - a[1])),
    byFile: Object.fromEntries([...callbackGroupsByFile].sort((a, b) => a[0].localeCompare(b[0]))),
    groups: callbackGroups,
    samples: callbackGroups.slice(0, 40)
  };
  const unresolvedLoaderSites = uncertainty.filter(site => [
    'dynamic-import', 'importScripts', 'chrome.scripting.executeScript.files',
    'chrome.scripting.executeScript', 'chrome.scripting.registerContentScripts',
    'worker-constructor', 'shared-worker-constructor', 'dom-script-src-injection', 'dom-script-setAttribute-injection', 'require'
  ].includes(site.kind)).map(site => ({
    file: site.file, line: site.line, kind: site.kind, expression: site.expression,
    scopePath: site.scopePath || null, affectedRoots: site.affectedRoots
  }));
  const dynamicExecutionBoundaries = uncertainty.filter(site =>
    ['unresolved-dynamic-execution', 'string-timer-execution'].includes(site.kind)
  );
  // This is provenance metadata only: test harnesses still execute dynamic source,
  // so their uncertainty remains visible and is never removed from the inventory.
  const executionSourceContext = file => {
    const normalized = String(file || '').replace(/\\\\/g, '/');
    return normalized.startsWith('tests/') || normalized.startsWith('scripts/test-')
      ? 'test-source'
      : 'non-test-source';
  };
  const executionBoundaryCounts = new Map();
  const executionSourceContextCounts = new Map();
  const executionSourceArgumentFormCounts = new Map();
  const executionSourceConstructionFormCounts = new Map();
  for (const site of dynamicExecutionBoundaries) {
    const boundary = site.executionBoundary || '[unclassified]';
    executionBoundaryCounts.set(boundary, (executionBoundaryCounts.get(boundary) || 0) + 1);
    const context = executionSourceContext(site.file);
    executionSourceContextCounts.set(context, (executionSourceContextCounts.get(context) || 0) + 1);
    const form = site.sourceArgumentForm || '[not-applicable]';
    executionSourceArgumentFormCounts.set(form, (executionSourceArgumentFormCounts.get(form) || 0) + 1);
    const construction = site.sourceConstructionForm || '[not-applicable]';
    executionSourceConstructionFormCounts.set(construction, (executionSourceConstructionFormCounts.get(construction) || 0) + 1);
  }
  const generatedSourceKinds = new Set([
    'generated-script-source', 'generated-worker-source', 'generated-shared-worker-source', 'generated-worklet-source', 'generated-module-source', 'generated-importScripts-source',
    'generated-service-worker-source', 'dom-script-inline-source',
    'document-write-script-injection'
  ]);
  const generatedSourceBoundaries = uncertainty.filter(site => generatedSourceKinds.has(site.kind)).map(site => ({
    file: site.file, line: site.line, kind: site.kind, expression: site.expression || null,
    affectedRoots: site.affectedRoots
  }));
  const workerWorkletSiteKinds = new Set([
    'worker-constructor', 'shared-worker-constructor', 'service-worker-register', 'worklet-module', 'importScripts',
    'generated-worker-source', 'generated-shared-worker-source', 'generated-worklet-source', 'generated-service-worker-source', 'generated-module-source', 'generated-importScripts-source', 'generated-worker-message-payload'
  ]);
  const workerWorkletSites = sites.filter(site => workerWorkletSiteKinds.has(site.kind)).map(site => ({
    file: site.file, line: site.line, kind: site.kind, expression: site.expression || null,
    certainty: site.certainty || null, affectedRoots: site.affectedRoots || []
  }));
  const uncertaintySummary = {
    byKind: Object.fromEntries([...uncertaintyByKind].sort((a, b) => b[1] - a[1])),
    byAffectedRoot: Object.fromEntries([...uncertaintyByRoot].sort((a, b) => a[0].localeCompare(b[0])).map(([rootName, kinds]) => [rootName, Object.fromEntries(kinds)])),
    computedPropertyRoles: Object.fromEntries([...computedPropertyRoles].sort((a, b) => b[1] - a[1])),
    computedPropertyCallSites,
    unresolvedExternalCallbackSites,
    unresolvedLoaderSites,
    executionBoundaryCounts: Object.fromEntries([...executionBoundaryCounts].sort((a, b) => b[1] - a[1])),
    executionSourceContextCounts: Object.fromEntries([...executionSourceContextCounts].sort((a, b) => a[0].localeCompare(b[0]))),
    executionSourceArgumentFormCounts: Object.fromEntries([...executionSourceArgumentFormCounts].sort((a, b) => a[0].localeCompare(b[0]))),
    executionSourceConstructionFormCounts: Object.fromEntries([...executionSourceConstructionFormCounts].sort((a, b) => a[0].localeCompare(b[0]))),
    dynamicExecutionBoundaries: dynamicExecutionBoundaries.map(site => ({
      file: site.file, line: site.line, executionBoundary: site.executionBoundary || null,
      sourceContext: executionSourceContext(site.file),
      sourceArgumentForm: site.sourceArgumentForm || null,
      sourceConstructionForm: site.sourceConstructionForm || null,
      sourceScope: site.scopePath || null,
      sourceOriginScopes: site.sourceOriginPaths || [],
      expression: site.expression, affectedRoots: site.affectedRoots
    })),
    generatedSourceBoundaries,
    workerWorkletSites,
    topComputedPropertyKeys,
    topFiles: topUncertaintyFiles
  };
  runtimeFlowProfile.sort((left, right) =>
    right.durationMs - left.durationMs || left.file.localeCompare(right.file));
  const runtimeFlowDurationMs = Number(process.hrtime.bigint() - runtimeFlowStarted) / 1e6;
  return {
    analysisProfile: { ...analysisProfile },
    runtimeFlowProfile: {
      durationMs: runtimeFlowDurationMs,
      filesAnalyzed: runtimeFlowProfile.length,
      slowestFiles: runtimeFlowProfile.slice(0, 12)
    },
    filesAnalyzed: asts.size, parseErrors: errors, roots: [...roots].map(file => rel(root, file)).sort(),
    edges, dynamicSites: sites, uncertainty, uncertaintySummary, functionArraySummaries, reachable: [...reachable].map(file => rel(root, file)).sort(),
    unresolvedByRoot, uncertainFiles, unreachableInventory, definiteUnreachable,
    initializerProvenanceDiagnostics: { unknownGlobalInitializerAccessFiles: [...unknownGlobalInitializerAccessFiles].sort(), unknownGlobalInitializerAccessSites }
  };
}
function run(root) {
  const result = analyze(root || path.resolve(__dirname, '..'));
  console.log('Unified dynamic/runtime reachability audit (conservative; not a dead-code proof)');
  console.log('Files analyzed: ' + result.filesAnalyzed);
  console.log('Parse errors: ' + result.parseErrors.length);
  console.log('Execution roots: ' + result.roots.length);
  console.log('Graph edges: ' + result.edges.length);
  console.log('Unified analyzer traversal/binding profile: ' + JSON.stringify(result.analysisProfile));
  console.log('Runtime-flow phase profile: ' + JSON.stringify(result.runtimeFlowProfile));
  console.log('Dynamic/runtime sites: ' + result.dynamicSites.length);
  console.log('Scoped uncertainty sites: ' + result.uncertainty.length);
  console.log('Initializer global-object escape blockers by file: ' + JSON.stringify(result.initializerProvenanceDiagnostics.unknownGlobalInitializerAccessFiles));
  console.log('Initializer global-object escape blocker sites: ' + JSON.stringify(result.initializerProvenanceDiagnostics.unknownGlobalInitializerAccessSites));
  console.log('Reachable files: ' + result.reachable.length);
  console.log('Unreachable inventory only (not deletion candidates): ' + result.unreachableInventory.length);
  console.log('Unreachable files scoped as uncertain dynamic targets: ' + result.uncertainFiles.length);
  console.log('Files not reached from configured execution roots (inventory only; not a dead-code proof): ' + result.definiteUnreachable.length);
  const unreachedByArea = new Map();
  for (const file of result.definiteUnreachable) {
    const area = file.split('/')[0] || '[root]';
    unreachedByArea.set(area, (unreachedByArea.get(area) || 0) + 1);
  }
  console.log('Not-reached inventory by top-level area: ' + JSON.stringify(Object.fromEntries([...unreachedByArea].sort((a, b) => b[1] - a[1]))));
  console.log('Not-reached extension files (review inventory only): ' + JSON.stringify(result.definiteUnreachable.filter(file => file.startsWith('extension/'))));
  console.log('Not-reached scripts files (review inventory only): ' + JSON.stringify(result.definiteUnreachable.filter(file => file.startsWith('scripts/'))));
  console.log('Complete not-reached file inventory (review only): ' + JSON.stringify(result.definiteUnreachable));
  console.log('Files conservatively held back by unresolved dynamic targets: ' + JSON.stringify(result.uncertainFiles));
  console.log('Static function array-return summaries: ' + JSON.stringify(result.functionArraySummaries));
  console.log('Uncertainty observations by kind: ' + JSON.stringify(result.uncertaintySummary.byKind));
  console.log('Uncertainty observations by affected root: ' + JSON.stringify(result.uncertaintySummary.byAffectedRoot));
  console.log('Unresolved computed-property use roles: ' + JSON.stringify(result.uncertaintySummary.computedPropertyRoles));
  console.log('Unresolved computed-property call/construct sites: ' + JSON.stringify(result.uncertaintySummary.computedPropertyCallSites));
  console.log('Unresolved external callback-owner census (observations, unique source locations, duplicate observations): ' + JSON.stringify({
    total: result.uncertaintySummary.unresolvedExternalCallbackSites.total,
    uniqueSourceExpressions: result.uncertaintySummary.unresolvedExternalCallbackSites.uniqueSourceExpressions,
    uniqueSourceLocations: result.uncertaintySummary.unresolvedExternalCallbackSites.uniqueSourceLocations,
    additionalObservationsBeyondUniqueExpressions:
      result.uncertaintySummary.unresolvedExternalCallbackSites.additionalObservationsBeyondUniqueExpressions,
    duplicateObservationsAtSameLocation:
      result.uncertaintySummary.unresolvedExternalCallbackSites.duplicateObservationsAtSameLocation,
    byOwnership: result.uncertaintySummary.unresolvedExternalCallbackSites.byOwnership
  }));
  console.log('Complete unresolved external callback-owner groups by source location: ' + JSON.stringify(result.uncertaintySummary.unresolvedExternalCallbackSites.groups));
  console.log('Unresolved external callback-owner groups by file: ' + JSON.stringify(result.uncertaintySummary.unresolvedExternalCallbackSites.byFile));
  console.log('Dynamic execution boundaries by kind: ' + JSON.stringify(result.uncertaintySummary.executionBoundaryCounts));
  console.log('Dynamic execution boundary inventory: ' + JSON.stringify(result.uncertaintySummary.dynamicExecutionBoundaries));
  console.log('Generated-source boundary inventory: ' + JSON.stringify(result.uncertaintySummary.generatedSourceBoundaries));
  console.log('Worker/worklet loader inventory: ' + JSON.stringify(result.uncertaintySummary.workerWorkletSites));
  console.log('Unresolved loader sites with affected roots: ' + JSON.stringify(result.uncertaintySummary.unresolvedLoaderSites));
  console.log('Most common unresolved computed-property expressions: ' + JSON.stringify(result.uncertaintySummary.topComputedPropertyKeys));
  console.log('Top uncertainty source files: ' + JSON.stringify(result.uncertaintySummary.topFiles));
  for (const error of result.parseErrors) console.error(error.file + ': ' + error.error);
  if (result.parseErrors.length) process.exitCode = 1;
  return result;
}
if (require.main === module) run(process.argv[2]);
module.exports = { analyze, run, staticValue, resolveFile, resolveModuleFile };
24