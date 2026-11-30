'use strict';

const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');

const SKIP = new Set(['.git', 'coverage', 'test-results', 'playwright-report']);
const JS_EXTENSIONS = ['.js', '.mjs', '.cjs'];

function walk(directory, predicate, output = [], symlinkPaths = [], rootDirectory = directory) {
  if (!fs.existsSync(directory)) return output;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) walk(absolute, predicate, output, symlinkPaths, rootDirectory);
    } else if (entry.isFile()) {
      if (predicate(absolute)) output.push(absolute);
    } else if (entry.isSymbolicLink()) {
      let real = null, isFile = false, isDirectory = false;
      try {
        real = fs.realpathSync(absolute);
        const stat = fs.statSync(real);
        isFile = stat.isFile();
        isDirectory = stat.isDirectory();
      } catch {}
      const withinRoot = !!real && (real === rootDirectory || real.startsWith(rootDirectory + path.sep));
      symlinkPaths.push({ path: absolute, real, isFile, isDirectory, withinRoot });
      if (withinRoot && isFile && predicate(absolute)) output.push(absolute);
    }
  }
  return output.sort();
}
function normalize(root, filename) {
  return path.relative(root, filename).split(path.sep).join('/');
}
function localPath(root, fromDirectory, request) {
  if (typeof request !== 'string' || !request.trim() || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(request)) return null;
  let decoded;
  try { decoded = decodeURIComponent(request.split(/[?#]/, 1)[0]); } catch { return null; }
  const relative = decoded.replace(/^\/+/, '');
  const resolved = path.resolve(decoded.startsWith('/') ? root : fromDirectory, relative);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  const candidates = path.extname(resolved) ? [resolved] :
    [resolved, ...JS_EXTENSIONS.map(ext => resolved + ext), ...JS_EXTENSIONS.map(ext => path.join(resolved, 'index' + ext))];
  return candidates.find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
}
function parse(source, filename) {
  let lastError;
  for (const sourceType of ['script', 'module']) {
    try {
      return acorn.parse(source, { ecmaVersion: 'latest', sourceType, locations: true, ranges: true, allowHashBang: true });
    } catch (error) { lastError = error; }
  }
  const error = new Error(filename + ': ' + lastError.message);
  error.cause = lastError;
  throw error;
}
function visit(node, callback, parent = null) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  callback(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'start', 'end'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(child => visit(child, callback, node));
    else if (value && typeof value.type === 'string') visit(value, callback, node);
  }
}
function literal(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}
function staticArray(node) {
  if (!node || node.type !== 'ArrayExpression') return null;
  const values = [];
  for (const item of node.elements) {
    const value = literal(item);
    if (value === null) return null;
    values.push(value);
  }
  return values;
}
function property(node, name) {
  if (!node || node.type !== 'ObjectExpression') return null;
  const item = node.properties.find(entry => entry.type === 'Property' &&
    ((entry.key.type === 'Identifier' && entry.key.name === name) || literal(entry.key) === name));
  return item ? item.value : null;
}
function discover(root) {
  root = path.resolve(root);
  if (fs.existsSync(root)) root = fs.realpathSync(root);
  const extension = path.join(root, 'extension');
  const backgroundEntryFiles = new Set();
  const symlinkPaths = [];
  const extensionFiles = walk(extension, () => true, [], symlinkPaths);
  const jsFiles = extensionFiles.filter(file => JS_EXTENSIONS.includes(path.extname(file).toLowerCase()));
  const htmlFiles = extensionFiles.filter(file => file.toLowerCase().endsWith('.html'));
  const known = new Set(jsFiles);
  const roots = new Map();
  const symlinkTargetByPath = new Map(symlinkPaths
    .filter(item => item.withinRoot && item.isFile && item.real)
    .map(item => [item.path, item.real]));
  const dynamicSites = symlinkPaths.map(item => ({
    file: normalize(root, item.path), line: null, api: 'extension-source-symlink',
    target: item.real ? normalize(root, item.real) : null,
    certainty: !item.real ? 'broken-symlink' : !item.withinRoot ? 'symlink-outside-extension-root' :
      item.isDirectory ? 'internal-directory-symlink-not-traversed' : 'internal-file-symlink'
  }));
  const parsed = new Map();
  // Some generated .js files are fetched as text and parsed as JSON; they are
  // packaged data resources, not executable entrypoints. Track those separately.
  const packagedDataResources = new Map();
  const addPackagedDataResource = (request, owner, kind) => {
    if (typeof request !== 'string' || !request.trim()) return;
    const target = localPath(extension, extension, request);
    if (!target || !known.has(target)) return;
    if (!packagedDataResources.has(target)) packagedDataResources.set(target, []);
    const record = { owner, kind };
    if (!packagedDataResources.get(target).some(item => item.owner === owner && item.kind === kind)) {
      packagedDataResources.get(target).push(record);
    }
  };
  const add = (file, owner, kind) => {
    if (!file || !known.has(file)) return;
    if (!roots.has(file)) roots.set(file, []);
    const record = { owner, kind };
    if (!roots.get(file).some(item => item.owner === owner && item.kind === kind)) roots.get(file).push(record);
    const realTarget = symlinkTargetByPath.get(file);
    if (realTarget && realTarget !== file && known.has(realTarget)) add(realTarget, owner, kind);
  };
  const addRequest = (request, fromDirectory, owner, kind) => {
    const target = localPath(extension, fromDirectory, request);
    if (target) add(target, owner, kind);
    else if (typeof request === 'string' && request.trim() && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(request)) {
      dynamicSites.push({ file: owner, line: null, api: kind, target: request, certainty: 'unresolved-local-target' });
    }
    return target;
  };

  const manifestPath = path.join(extension, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
    catch (error) {
      dynamicSites.push({ file: 'extension/manifest.json', line: null, api: 'manifest-parse', certainty: 'invalid-manifest', detail: error.message });
      manifest = {};
    }
    if (manifest.background?.service_worker) {
      const backgroundFile = localPath(extension, extension, manifest.background.service_worker);
      if (backgroundFile) backgroundEntryFiles.add(backgroundFile);
      addRequest(manifest.background.service_worker, extension, 'extension/manifest.json', 'manifest-service-worker');
    }
    for (const file of manifest.background?.scripts || []) {
      const backgroundFile = localPath(extension, extension, file);
      if (backgroundFile) backgroundEntryFiles.add(backgroundFile);
      addRequest(file, extension, 'extension/manifest.json', 'manifest-background-script');
    }
    for (const [index, entry] of (manifest.content_scripts || []).entries()) {
      for (const file of entry.js || []) addRequest(file, extension, 'extension/manifest.json', 'manifest-content-script-' + index);
    }
    for (const [page, file] of Object.entries(manifest.chrome_url_overrides || {})) {
      if (typeof file === 'string' && file.toLowerCase().endsWith('.html')) {
        const html = path.resolve(extension, file.replace(/^\/+/, ''));
        if (html.startsWith(extension + path.sep) && fs.existsSync(html)) {
          // The HTML page's scripts are discovered by the HTML pass below.
          dynamicSites.push({ file: 'extension/manifest.json', line: null, api: 'chrome_url_overrides.' + page, target: file, certainty: 'resolved-html-page' });
        } else dynamicSites.push({ file: 'extension/manifest.json', line: null, api: 'chrome_url_overrides.' + page, target: file, certainty: 'unresolved-html-page' });
      }
    }
  }

  // Extension HTML is parsed as a resource inventory, including quoted and
  // unquoted script src attributes, inline scripts and inline event handlers.
  for (const htmlFile of htmlFiles) {
    const html = fs.readFileSync(htmlFile, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const owner = normalize(root, htmlFile);
    const tagPattern = /<([a-z][\w:-]*)\b([^>]*)>/gi;
    let match;
    while ((match = tagPattern.exec(html))) {
      const tag = match[1].toLowerCase();
      const attributes = new Map();
      const attrPattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
      let attr;
      while ((attr = attrPattern.exec(match[2]))) {
        attributes.set(attr[1].toLowerCase(), attr[2] ?? attr[3] ?? attr[4] ?? '');
      }
      if (tag === 'script' && attributes.has('src')) {
        addRequest(attributes.get('src'), path.dirname(htmlFile), owner, 'html-script');
      }
      for (const [name, value] of attributes) {
        if (/^on[a-z]+$/i.test(name) && value.trim()) {
          dynamicSites.push({ file: owner, line: null, api: 'html-inline-event-handler', target: name, certainty: 'inline-executable-source-not-in-js-file' });
        }
        if (name === 'href' && /^javascript:/i.test(value.trim())) {
          dynamicSites.push({ file: owner, line: null, api: 'html-javascript-url', target: value.trim().slice(0, 120), certainty: 'inline-executable-source-not-in-js-file' });
        }
        if (name === 'srcdoc' && value.trim()) {
          dynamicSites.push({ file: owner, line: null, api: 'html-srcdoc', certainty: 'inline-document-source-not-in-js-file' });
        }
      }
    }
    const inlineScripts = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    while ((match = inlineScripts.exec(html))) {
      const attributes = match[1];
      const src = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes);
      if (src || !match[2].trim()) continue;
      const type = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes);
      const scriptType = (type?.[1] ?? type?.[2] ?? type?.[3] ?? '').toLowerCase();
      if (scriptType === 'importmap') {
        dynamicSites.push({ file: owner, line: null, api: 'html-import-map', certainty: 'module-specifier-resolution-map-not-applied' });
      } else if (!/^(?:application\/(?:ld\+json|json)|speculationrules)$/.test(scriptType)) {
        dynamicSites.push({ file: owner, line: null, api: 'html-inline-script', certainty: 'inline-executable-source-not-in-js-file' });
      }
    }
  }

  // Parse every extension source file once. Parse failures remain explicit
  // uncertainty rather than silently disappearing from the inventory.
  for (const file of jsFiles) {
    try { parsed.set(file, parse(fs.readFileSync(file, 'utf8'), normalize(root, file))); }
    catch (error) {
      dynamicSites.push({ file: normalize(root, file), line: null, api: 'source-parse', certainty: 'unparsed-source', detail: error.message });
    }
  }

  // Resolve immutable string exports through bounded local import/re-export
  // graphs. A fixed point handles barrels and cycles; conflicting or unresolved
  // exports remain absent rather than being guessed.
  const moduleExportedStrings = new Map();
  const moduleExportDescriptors = new Map();
  for (const [moduleFile, moduleAst] of parsed) {
    const topLevelCounts = new Map();
    const topLevelStrings = new Map();
    const descriptors = [];
    const importedBindings = new Map();
    for (const statement of moduleAst.body) {
      if (statement.type === 'ImportDeclaration') {
        const request = literal(statement.source);
        for (const specifier of statement.specifiers || []) {
          if (specifier.type === 'ImportNamespaceSpecifier') continue;
          const importedName = specifier.type === 'ImportDefaultSpecifier'
            ? 'default' : specifier.imported?.name ?? specifier.imported?.value;
          importedBindings.set(specifier.local.name, { request, importedName });
        }
      }
      const declaration = statement.type === 'ExportNamedDeclaration'
        ? statement.declaration : statement;
      if (declaration?.type === 'VariableDeclaration') {
        for (const item of declaration.declarations) {
          if (item.id?.type !== 'Identifier') continue;
          const name = item.id.name;
          topLevelCounts.set(name, (topLevelCounts.get(name) || 0) + 1);
          if (declaration.kind === 'const') {
            const value = literal(item.init);
            if (value !== null) topLevelStrings.set(name, value);
          }
        }
      }
      if (statement.type === 'ExportNamedDeclaration') {
        if (statement.declaration?.type === 'VariableDeclaration') {
          for (const item of statement.declaration.declarations) {
            if (item.id?.type === 'Identifier') {
              descriptors.push({ exportedName: item.id.name, localName: item.id.name });
            }
          }
        }
        for (const specifier of statement.specifiers || []) {
          const exportedName = specifier.exported?.name ?? specifier.exported?.value;
          const localName = specifier.local?.name ?? specifier.local?.value;
          if (!exportedName || !localName) continue;
          descriptors.push(statement.source
            ? { exportedName, request: literal(statement.source), importedName: localName }
            : { exportedName, localName });
        }
      } else if (statement.type === 'ExportAllDeclaration') {
        descriptors.push({ exportAll: true, request: literal(statement.source),
          exportedName: statement.exported?.name ?? statement.exported?.value ?? null });
      }
    }
    moduleExportDescriptors.set(moduleFile, { topLevelCounts, topLevelStrings, importedBindings, descriptors });
    moduleExportedStrings.set(moduleFile, new Map());
  }
  const resolveModuleRequest = (moduleFile, request) =>
    typeof request === 'string' ? localPath(extension, path.dirname(moduleFile), request) : null;
  for (let pass = 0; pass <= parsed.size; pass += 1) {
    let changed = false;
    for (const [moduleFile, info] of moduleExportDescriptors) {
      const candidates = new Map();
      const addCandidate = (name, value) => {
        if (!candidates.has(name)) candidates.set(name, new Set());
        candidates.get(name).add(value);
      };
      for (const descriptor of info.descriptors) {
        if (descriptor.exportAll) {
          // Namespace re-exports expose one namespace binding, not each member.
          // Namespace-object member provenance is not modeled here.
          if (descriptor.exportedName !== null) continue;
          const target = resolveModuleRequest(moduleFile, descriptor.request);
          const exports = target ? moduleExportedStrings.get(target) : null;
          if (!exports) continue;
          for (const [name, value] of exports) {
            if (name !== 'default') addCandidate(name, value);
          }
          continue;
        }
        let value;
        if (descriptor.request !== undefined) {
          const target = resolveModuleRequest(moduleFile, descriptor.request);
          value = target ? moduleExportedStrings.get(target)?.get(descriptor.importedName) : undefined;
        } else if (info.topLevelCounts.get(descriptor.localName) === 1 &&
            info.topLevelStrings.has(descriptor.localName)) {
          value = info.topLevelStrings.get(descriptor.localName);
        } else {
          const imported = info.importedBindings.get(descriptor.localName);
          const target = imported ? resolveModuleRequest(moduleFile, imported.request) : null;
          value = target ? moduleExportedStrings.get(target)?.get(imported.importedName) : undefined;
        }
        if (typeof value === 'string') addCandidate(descriptor.exportedName, value);
      }
      const resolved = new Map();
      for (const [name, values] of candidates) {
        if (values.size === 1) resolved.set(name, values.values().next().value);
      }
      const current = moduleExportedStrings.get(moduleFile);
      if (resolved.size !== current.size ||
          [...resolved].some(([name, value]) => current.get(name) !== value)) {
        moduleExportedStrings.set(moduleFile, resolved);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const queue = [...roots.keys()];
  const visited = new Set();
  while (queue.length) {
    const file = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);
    const ast = parsed.get(file);
    if (!ast) continue;
    const literalArrays = new Map(), literalArrayNodes = new Map(), literalObjects = new Map();
    const stringAliases = new Map(), runtimeUrlBaseAliases = new Set(), workerUrlAliases = new Map();
    const loaderAliases = new Map();
    const blobConstructorAliases = new Set(['Blob']);
    const objectUrlFunctionAliases = new Set();
    const objectUrlValueAliases = new Set();
    const workerConstructorAliases = new Map([['Worker', 'Worker'], ['SharedWorker', 'SharedWorker']]);
    const reflectApplyAliases = new Set();
    const reflectConstructAliases = new Set();
    const globalObjectAliases = new Map([['globalThis', 'globalThis'], ['window', 'window'], ['self', 'self']]);
    const expressionPath = node => {
      if (!node) return '';
      if (node.type === 'Identifier') return node.name;
      if (node.type === 'MemberExpression') {
        const key = node.computed ? literal(node.property) :
          node.property.type === 'Identifier' ? node.property.name : null;
        return key === null ? '' : expressionPath(node.object) + '.' + key;
      }
      return '';
    };
    const globalBlobPaths = new Set(['globalThis.Blob', 'window.Blob', 'self.Blob',
      'globalThis[Blob]', 'window[Blob]', 'self[Blob]']);
    const globalObjectUrlPaths = new Set(['URL.createObjectURL', 'globalThis.URL.createObjectURL',
      'window.URL.createObjectURL', 'self.URL.createObjectURL']);
    const globalRootForPath = value => value.split('.')[0];
    const isBoundObjectUrlMethod = expression => {
      if (expression?.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression' ||
          expression.callee.property?.type !== 'Identifier' || expression.callee.property.name !== 'bind') return false;
      const target = expression.callee.object;
      if (target?.type === 'MemberExpression') {
        const api = expressionPath(target);
        return globalObjectUrlPaths.has(api) && !declarationCounts.has(globalRootForPath(api));
      }
      return target?.type === 'Identifier' && objectUrlFunctionAliases.has(target.name) &&
        declarationCounts.get(target.name) === 1 && !declarationCounts.has('URL') &&
        !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name));
    };
    const isBoundObjectUrlInvocation = expression =>
      expression?.type === 'CallExpression' && isBoundObjectUrlMethod(expression.callee);

    const supportedLoaderApis = new Set([
      'importScripts', 'globalThis.importScripts', 'window.importScripts', 'self.importScripts',
      'chrome.scripting.executeScript', 'browser.scripting.executeScript',
      'chrome.tabs.executeScript', 'browser.tabs.executeScript',
      'chrome.scripting.registerContentScripts', 'browser.scripting.registerContentScripts',
      'chrome.userScripts.register', 'browser.userScripts.register',
      'chrome.runtime.getURL', 'browser.runtime.getURL',
      'navigator.serviceWorker.register'
    ]);
    const isUnshadowedGlobalLoaderApi = api => {
      const rootName = api.split('.')[0];
      return !['globalThis', 'window', 'self'].includes(rootName) || !declarationCounts.has(rootName);
    };
    const normalizeLoaderApi = api =>
      ['globalThis.importScripts', 'window.importScripts', 'self.importScripts'].includes(api)
        ? 'importScripts' : api;
    const uncertainBoundLoaderAliases = new Set();
    const reflectiveImportScriptsInfo = expression => {
      if (expression?.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression' ||
          expressionPath(expression.callee) !== 'Reflect.get' || declarationCounts.has('Reflect')) return null;
      const receiver = expression.arguments[0];
      const receiverRoot = receiver?.type === 'Identifier'
        ? globalObjectAliases.get(receiver.name) || receiver.name : null;
      const safeReceiver = receiverRoot && ['globalThis', 'window', 'self'].includes(receiverRoot) &&
        (['globalThis', 'window', 'self'].includes(receiver?.name) ? !declarationCounts.has(receiver.name) :
          declarationCounts.get(receiver.name) === 1) && !declarationCounts.has(receiverRoot);
      const key = literal(expression.arguments[1]);
      if (key === 'importScripts' && safeReceiver) return { api: 'importScripts', uncertain: false };
      if (key === null && safeReceiver || key === 'importScripts' && !safeReceiver) {
        return { api: null, uncertain: true };
      }
      return null;
    };
    const boundImportScriptsInfo = expression => {
      if (expression?.type !== 'CallExpression' || expression.callee?.type !== 'MemberExpression' ||
          (expression.callee.computed ? literal(expression.callee.property) : expression.callee.property?.name) !== 'bind') return null;
      const target = expression.callee.object;
      const targetPath = target?.type === 'MemberExpression' ? expressionPath(target) : '';
      const globalObjectImportScripts = ['globalThis.importScripts', 'window.importScripts', 'self.importScripts']
        .includes(targetPath) && isUnshadowedGlobalLoaderApi(targetPath);
      const isGlobalObjectImportScripts = ['globalThis.importScripts', 'window.importScripts', 'self.importScripts']
        .includes(targetPath) && isUnshadowedGlobalLoaderApi(targetPath);
      const isImportScripts = target?.type === 'Identifier' &&
        (target.name === 'importScripts' || loaderAliases.get(target.name) === 'importScripts') ||
        isGlobalObjectImportScripts;
      if (!isImportScripts) return null;
      const receiver = expression.arguments[0];
      const receiverRoot = receiver?.type === 'Identifier' ?
        (globalObjectAliases.get(receiver.name) || receiver.name) : null;
      const receiverIsDirectGlobal = receiver?.type === 'Identifier' &&
        ['self', 'globalThis'].includes(receiver.name) && !declarationCounts.has(receiver.name);
      const receiverIsUniqueGlobalAlias = receiver?.type === 'Identifier' &&
        !['self', 'globalThis'].includes(receiver.name) && declarationCounts.get(receiver.name) === 1;
      const safeReceiver = receiverRoot && ['self', 'globalThis'].includes(receiverRoot) &&
        (receiverIsDirectGlobal || receiverIsUniqueGlobalAlias) && !declarationCounts.has(receiverRoot);
      return safeReceiver ? { api: 'importScripts', uncertain: false } : { api: null, uncertain: true };
    };

    const declarationCounts = new Map();
    const importedLoaderAliases = new Set();
    const importedNamespaceAliases = new Set();
    const staticGeneratorValues = new Map();
    const staticSetValues = node => node?.type === 'NewExpression' &&
      node.callee?.type === 'Identifier' && node.callee.name === 'Set' &&
      !declarationCounts.has('Set') && node.arguments[0]?.type === 'ArrayExpression'
        ? staticArray(node.arguments[0]) : null;
    const staticIterableValues = node => {
      const arrayValues = staticArray(node);
      if (arrayValues) return arrayValues;
      const setValues = staticSetValues(node);
      if (setValues) return setValues;
      if (node?.type === 'CallExpression' && node.callee?.type === 'Identifier' &&
          declarationCounts.get(node.callee.name) === 1 && staticGeneratorValues.has(node.callee.name)) {
        return staticGeneratorValues.get(node.callee.name);
      }
      if (node?.type === 'CallExpression' && expressionPath(node.callee) === 'Array.from' &&
          !declarationCounts.has('Array') && node.arguments.length === 1) {
        return staticIterableValues(node.arguments[0]);
      }
      return null;
    };
    const collectPatternIdentifiers = (pattern, identifiers) => {
      if (!pattern) return;
      if (pattern.type === 'Identifier') identifiers.push(pattern.name);
      else if (pattern.type === 'RestElement') collectPatternIdentifiers(pattern.argument, identifiers);
      else if (pattern.type === 'AssignmentPattern') collectPatternIdentifiers(pattern.left, identifiers);
      else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(item => collectPatternIdentifiers(item, identifiers));
      else if (pattern.type === 'ObjectPattern') {
        for (const item of pattern.properties) {
          if (item.type === 'RestElement') collectPatternIdentifiers(item.argument, identifiers);
          else collectPatternIdentifiers(item.value, identifiers);
        }
      }
    };
    visit(ast, node => {
      const identifiers = [];
      if (node.type === 'ImportDeclaration') {
        for (const specifier of node.specifiers) {
          identifiers.push(specifier.local.name);
          if (specifier.type === 'ImportNamespaceSpecifier') {
            importedNamespaceAliases.add(specifier.local.name);
          } else {
            const importedName = specifier.type === 'ImportDefaultSpecifier'
              ? specifier.local.name : specifier.imported?.name || specifier.imported?.value;
            if (/^(?:importScripts|loadScripts?|executeScript|registerScripts?|injectScripts?)$/i.test(importedName || '') ||
                /^(?:importScripts|loadScripts?|executeScript|registerScripts?|injectScripts?)$/i.test(specifier.local.name)) {
              importedLoaderAliases.add(specifier.local.name);
            }
          }
        }
      }
      if (node.type === 'VariableDeclarator') collectPatternIdentifiers(node.id, identifiers);
      if (['FunctionDeclaration', 'FunctionExpression', 'ClassDeclaration', 'ClassExpression'].includes(node.type) && node.id) identifiers.push(node.id.name);
      if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
        for (const parameter of node.params || []) collectPatternIdentifiers(parameter, identifiers);
      }
      if (node.type === 'CatchClause') collectPatternIdentifiers(node.param, identifiers);
      for (const name of identifiers) declarationCounts.set(name, (declarationCounts.get(name) || 0) + 1);
    });
    visit(ast, node => {
      if (node.type !== 'FunctionDeclaration' || !node.generator || !node.id?.name ||
          declarationCounts.get(node.id.name) !== 1) return;
      const values = [];
      let bounded = true;
      const collectYields = (child, isRoot = false) => {
        if (!child || !bounded) return;
        if (!isRoot && ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(child.type)) return;
        if (child.type === 'YieldExpression') {
          const value = child.delegate ? null : literal(child.argument);
          if (value === null) bounded = false;
          else values.push(value);
          return;
        }
        for (const [key, value] of Object.entries(child)) {
          if (['loc', 'start', 'end'].includes(key)) continue;
          if (Array.isArray(value)) value.forEach(item => {
            if (item && typeof item.type === 'string') collectYields(item);
          });
          else if (value && typeof value.type === 'string') collectYields(value);
        }
      };
      collectYields(node.body, true);
      if (bounded && values.length) staticGeneratorValues.set(node.id.name, values);
    });
    visit(ast, node => {
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' &&
          node.callee.name === 'fetchPackagedJsonAssignment') {
        addPackagedDataResource(literal(node.arguments[0]), normalize(root, file), 'packaged-data-text-fallback');
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' &&
          node.id.name === 'fallbackAssignments' && node.init?.type === 'ObjectExpression') {
        for (const entry of node.init.properties) {
          if (entry.type !== 'Property' || entry.value?.type !== 'ArrayExpression') continue;
          addPackagedDataResource(literal(entry.value.elements[0]), normalize(root, file), 'packaged-data-text-fallback');
        }
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const stringValue = literal(node.init);
        if (stringValue !== null) stringAliases.set(node.id.name, stringValue);
        else if (node.init?.type === 'Identifier' && stringAliases.has(node.init.name)) stringAliases.set(node.id.name, stringAliases.get(node.init.name));
        else stringAliases.delete(node.id.name);
        const runtimeUrlCall = node.init?.type === 'CallExpression' &&
          ((node.init.callee.type === 'MemberExpression' &&
            ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(node.init.callee))) ||
           (node.init.callee.type === 'Identifier' &&
            ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(node.init.callee.name))));
        if (runtimeUrlCall || node.init?.type === 'Identifier' && runtimeUrlBaseAliases.has(node.init.name)) runtimeUrlBaseAliases.add(node.id.name);
        else runtimeUrlBaseAliases.delete(node.id.name);
        if (node.init?.type === 'NewExpression' && node.init.callee.type === 'Identifier' && node.init.callee.name === 'URL' && !declarationCounts.has('URL')) {
          const requestValue = literal(node.init.arguments[0]) ??
            (node.init.arguments[0]?.type === 'Identifier' ? stringAliases.get(node.init.arguments[0].name) ?? null : null);
          const baseValue = node.init.arguments[1];
          let baseDirectory = null, resolutionKind = 'worker-script-url-alias';
          if (baseValue?.type === 'MemberExpression' && baseValue.object.type === 'MetaProperty') {
            baseDirectory = path.dirname(file);
            resolutionKind = 'worker-script-import-meta-url-alias';
          } else if (baseValue?.type === 'CallExpression' &&
              ((baseValue.callee.type === 'MemberExpression' &&
                ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(baseValue.callee))) ||
               (baseValue.callee.type === 'Identifier' &&
                ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(baseValue.callee.name))))) {
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url-alias';
          } else if (baseValue?.type === 'Identifier' && runtimeUrlBaseAliases.has(baseValue.name)) {
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url-alias';
          }
          if (requestValue !== null && baseDirectory) workerUrlAliases.set(node.id.name, { request: requestValue, baseDirectory, resolutionKind });
          else workerUrlAliases.delete(node.id.name);
        } else if (node.init?.type === 'Identifier' && workerUrlAliases.has(node.init.name)) {
          workerUrlAliases.set(node.id.name, workerUrlAliases.get(node.init.name));
        } else workerUrlAliases.delete(node.id.name);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const sourceName = node.init?.type === 'Identifier' ? node.init.name : null;
        const sourceRoot = sourceName ? globalObjectAliases.get(sourceName) : null;
        if (sourceRoot) globalObjectAliases.set(node.id.name, sourceRoot);
        else globalObjectAliases.delete(node.id.name);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        const boundReflectMethod = node.init?.type === 'CallExpression' &&
          node.init.callee.type === 'MemberExpression' && node.init.callee.property.type === 'Identifier' &&
          node.init.callee.property.name === 'bind' ? node.init.callee.object : null;
        const boundReflectApply = boundReflectMethod &&
          (boundReflectMethod.type === 'MemberExpression' && expressionPath(boundReflectMethod) === 'Reflect.apply' && !declarationCounts.has('Reflect') ||
            boundReflectMethod.type === 'Identifier' && reflectApplyAliases.has(boundReflectMethod.name));
        const boundReflectConstruct = boundReflectMethod &&
          (boundReflectMethod.type === 'MemberExpression' && expressionPath(boundReflectMethod) === 'Reflect.construct' && !declarationCounts.has('Reflect') ||
            boundReflectMethod.type === 'Identifier' && reflectConstructAliases.has(boundReflectMethod.name));
        if ((node.init?.type === 'MemberExpression' && expressionPath(node.init) === 'Reflect.apply' && !declarationCounts.has('Reflect')) ||
            (node.init?.type === 'Identifier' && reflectApplyAliases.has(node.init.name)) || boundReflectApply) reflectApplyAliases.add(node.id.name);
        else reflectApplyAliases.delete(node.id.name);
        if ((node.init?.type === 'MemberExpression' && expressionPath(node.init) === 'Reflect.construct' && !declarationCounts.has('Reflect')) ||
            (node.init?.type === 'Identifier' && reflectConstructAliases.has(node.init.name)) || boundReflectConstruct) reflectConstructAliases.add(node.id.name);
        else reflectConstructAliases.delete(node.id.name);
        if (node.init?.type === 'Identifier' && workerConstructorAliases.has(node.init.name)) {
          workerConstructorAliases.set(node.id.name, workerConstructorAliases.get(node.init.name));
        } else {
          workerConstructorAliases.delete(node.id.name);
        }
        const objectUrlInitializer = node.init?.type === 'CallExpression' &&
          ((node.init.callee.type === 'MemberExpression' && globalObjectUrlPaths.has(expressionPath(node.init.callee))) ||
            (node.init.callee.type === 'Identifier' && objectUrlFunctionAliases.has(node.init.callee.name)) ||
            isBoundObjectUrlInvocation(node.init)) ||
          node.init?.type === 'Identifier' && objectUrlValueAliases.has(node.init.name);
        if (objectUrlInitializer) objectUrlValueAliases.add(node.id.name);
        else objectUrlValueAliases.delete(node.id.name);
        if ((node.init?.type === 'Identifier' &&
            (node.init.name === 'Blob' || blobConstructorAliases.has(node.init.name))) ||
            (node.init?.type === 'MemberExpression' && globalBlobPaths.has(expressionPath(node.init)))) {
          blobConstructorAliases.add(node.id.name);
        } else {
          blobConstructorAliases.delete(node.id.name);
        }
        if ((node.init?.type === 'MemberExpression' && globalObjectUrlPaths.has(expressionPath(node.init))) ||
            (node.init?.type === 'Identifier' && objectUrlFunctionAliases.has(node.init.name)) ||
            isBoundObjectUrlMethod(node.init)) {
          objectUrlFunctionAliases.add(node.id.name);
        } else {
          objectUrlFunctionAliases.delete(node.id.name);
        }
        const boundLoaderInfo = boundImportScriptsInfo(node.init) || reflectiveImportScriptsInfo(node.init);
        if (boundLoaderInfo?.api) {
          loaderAliases.set(node.id.name, boundLoaderInfo.api);
          uncertainBoundLoaderAliases.delete(node.id.name);
        } else if (boundLoaderInfo?.uncertain) {
          loaderAliases.delete(node.id.name);
          uncertainBoundLoaderAliases.add(node.id.name);
        } else if (node.init?.type === 'Identifier' &&
            (node.init.name === 'importScripts' || loaderAliases.has(node.init.name))) {
          loaderAliases.set(node.id.name, node.init.name === 'importScripts' ? 'importScripts' : loaderAliases.get(node.init.name));
          uncertainBoundLoaderAliases.delete(node.id.name);
        } else {
          loaderAliases.delete(node.id.name);
          uncertainBoundLoaderAliases.delete(node.id.name);
        }
        if (node.init?.type === 'MemberExpression') {
          const api = expressionPath(node.init);
          if (supportedLoaderApis.has(api) && isUnshadowedGlobalLoaderApi(api)) loaderAliases.set(node.id.name, normalizeLoaderApi(api));
        }
        if (node.init?.type === 'ArrayExpression') {
          literalArrayNodes.set(node.id.name, node.init);
          const values = staticIterableValues(node.init);
          if (values) literalArrays.set(node.id.name, values);
        } else {
          const setValues = staticIterableValues(node.init);
          if (setValues) literalArrays.set(node.id.name, setValues);
        }
        if (node.init?.type === 'ObjectExpression') literalObjects.set(node.id.name, node.init);
      }
        if (node.id?.type === 'ObjectPattern' && node.init?.type === 'Identifier') {
          const sourceRoot = globalObjectAliases.get(node.init.name) || node.init.name;
          if (['globalThis', 'window', 'self'].includes(sourceRoot) && !declarationCounts.has(sourceRoot)) {
            for (const entry of node.id.properties) {
              if (entry.type !== 'Property') continue;
              const key = entry.computed ? literal(entry.key) :
                entry.key.type === 'Identifier' ? entry.key.name : literal(entry.key);
              if (key === 'importScripts' && entry.value?.type === 'Identifier' &&
                  declarationCounts.get(entry.value.name) === 1) {
                loaderAliases.set(entry.value.name, 'importScripts');
                uncertainBoundLoaderAliases.delete(entry.value.name);
              }
            }
          }
        }
      if (node.type === 'VariableDeclarator' && node.id.type === 'ArrayPattern') {
        const values = staticIterableValues(node.init);
        if (values) {
          node.id.elements.forEach((element, index) => {
            if (element?.type === 'Identifier' && declarationCounts.get(element.name) === 1 &&
                index < values.length) literalArrays.set(element.name, [values[index]]);
            else if (element?.type === 'RestElement' && element.argument.type === 'Identifier' &&
                declarationCounts.get(element.argument.name) === 1) {
              literalArrays.set(element.argument.name, values.slice(index));
            }
          });
        }
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const stringValue = literal(node.right);
        if (stringValue !== null) stringAliases.set(node.left.name, stringValue);
        else if (node.right.type === 'Identifier' && stringAliases.has(node.right.name)) stringAliases.set(node.left.name, stringAliases.get(node.right.name));
        else stringAliases.delete(node.left.name);
        const runtimeUrlCall = node.right.type === 'CallExpression' &&
          ((node.right.callee.type === 'MemberExpression' &&
            ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(node.right.callee))) ||
           (node.right.callee.type === 'Identifier' &&
            ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(node.right.callee.name))));
        if (runtimeUrlCall || node.right.type === 'Identifier' && runtimeUrlBaseAliases.has(node.right.name)) runtimeUrlBaseAliases.add(node.left.name);
        else runtimeUrlBaseAliases.delete(node.left.name);
        if (node.right.type === 'NewExpression' && node.right.callee.type === 'Identifier' && node.right.callee.name === 'URL' && !declarationCounts.has('URL')) {
          const requestValue = literal(node.right.arguments[0]) ??
            (node.right.arguments[0]?.type === 'Identifier' ? stringAliases.get(node.right.arguments[0].name) ?? null : null);
          const baseValue = node.right.arguments[1];
          let baseDirectory = null, resolutionKind = 'worker-script-url-alias';
          if (baseValue?.type === 'MemberExpression' && baseValue.object.type === 'MetaProperty') {
            baseDirectory = path.dirname(file);
            resolutionKind = 'worker-script-import-meta-url-alias';
          } else if (baseValue?.type === 'CallExpression' &&
              ((baseValue.callee.type === 'MemberExpression' &&
                ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(baseValue.callee))) ||
               (baseValue.callee.type === 'Identifier' &&
                ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(baseValue.callee.name))))) {
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url-alias';
          } else if (baseValue?.type === 'Identifier' && runtimeUrlBaseAliases.has(baseValue.name)) {
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url-alias';
          }
          if (requestValue !== null && baseDirectory) workerUrlAliases.set(node.left.name, { request: requestValue, baseDirectory, resolutionKind });
          else workerUrlAliases.delete(node.left.name);
        } else if (node.right.type === 'Identifier' && workerUrlAliases.has(node.right.name)) {
          workerUrlAliases.set(node.left.name, workerUrlAliases.get(node.right.name));
        } else workerUrlAliases.delete(node.left.name);
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const sourceName = node.right.type === 'Identifier' ? node.right.name : null;
        const sourceRoot = sourceName ? globalObjectAliases.get(sourceName) : null;
        if (sourceRoot) globalObjectAliases.set(node.left.name, sourceRoot);
        else globalObjectAliases.delete(node.left.name);
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') {
        const boundReflectMethod = node.right.type === 'CallExpression' &&
          node.right.callee.type === 'MemberExpression' && node.right.callee.property.type === 'Identifier' &&
          node.right.callee.property.name === 'bind' ? node.right.callee.object : null;
        const boundReflectApply = boundReflectMethod &&
          (boundReflectMethod.type === 'MemberExpression' && expressionPath(boundReflectMethod) === 'Reflect.apply' ||
            boundReflectMethod.type === 'Identifier' && reflectApplyAliases.has(boundReflectMethod.name));
        const boundReflectConstruct = boundReflectMethod &&
          (boundReflectMethod.type === 'MemberExpression' && expressionPath(boundReflectMethod) === 'Reflect.construct' ||
            boundReflectMethod.type === 'Identifier' && reflectConstructAliases.has(boundReflectMethod.name));
        if ((node.right.type === 'MemberExpression' && expressionPath(node.right) === 'Reflect.apply' && !declarationCounts.has('Reflect')) ||
            (node.right.type === 'Identifier' && reflectApplyAliases.has(node.right.name)) || boundReflectApply) reflectApplyAliases.add(node.left.name);
        else reflectApplyAliases.delete(node.left.name);
        if ((node.right.type === 'MemberExpression' && expressionPath(node.right) === 'Reflect.construct' && !declarationCounts.has('Reflect')) ||
            (node.right.type === 'Identifier' && reflectConstructAliases.has(node.right.name)) || boundReflectConstruct) reflectConstructAliases.add(node.left.name);
        else reflectConstructAliases.delete(node.left.name);
        if (node.right.type === 'Identifier' && workerConstructorAliases.has(node.right.name)) {
          workerConstructorAliases.set(node.left.name, workerConstructorAliases.get(node.right.name));
        } else {
          workerConstructorAliases.delete(node.left.name);
        }
        const objectUrlAssignment = node.right.type === 'CallExpression' &&
          ((node.right.callee.type === 'MemberExpression' && globalObjectUrlPaths.has(expressionPath(node.right.callee))) ||
            (node.right.callee.type === 'Identifier' && objectUrlFunctionAliases.has(node.right.callee.name)) ||
            isBoundObjectUrlInvocation(node.right)) ||
          node.right.type === 'Identifier' && objectUrlValueAliases.has(node.right.name);
        if (objectUrlAssignment) objectUrlValueAliases.add(node.left.name);
        else objectUrlValueAliases.delete(node.left.name);
        if ((node.right.type === 'Identifier' &&
            (node.right.name === 'Blob' || blobConstructorAliases.has(node.right.name))) ||
            (node.right.type === 'MemberExpression' && globalBlobPaths.has(expressionPath(node.right)))) {
          blobConstructorAliases.add(node.left.name);
        } else {
          blobConstructorAliases.delete(node.left.name);
        }
        if ((node.right.type === 'MemberExpression' && globalObjectUrlPaths.has(expressionPath(node.right))) ||
            (node.right.type === 'Identifier' && objectUrlFunctionAliases.has(node.right.name)) ||
            isBoundObjectUrlMethod(node.right)) {
          objectUrlFunctionAliases.add(node.left.name);
        } else {
          objectUrlFunctionAliases.delete(node.left.name);
        }
        const boundLoaderInfo = boundImportScriptsInfo(node.right) || reflectiveImportScriptsInfo(node.right);
        if (boundLoaderInfo?.api) {
          loaderAliases.set(node.left.name, boundLoaderInfo.api);
          uncertainBoundLoaderAliases.delete(node.left.name);
        } else if (boundLoaderInfo?.uncertain) {
          loaderAliases.delete(node.left.name);
          uncertainBoundLoaderAliases.add(node.left.name);
        } else if (node.right.type === 'Identifier' &&
            (node.right.name === 'importScripts' || loaderAliases.has(node.right.name))) {
          loaderAliases.set(node.left.name, node.right.name === 'importScripts' ? 'importScripts' : loaderAliases.get(node.right.name));
          uncertainBoundLoaderAliases.delete(node.left.name);
        } else {
          loaderAliases.delete(node.left.name);
          uncertainBoundLoaderAliases.delete(node.left.name);
        }
        if (node.right.type === 'MemberExpression') {
          const api = expressionPath(node.right);
          if (supportedLoaderApis.has(api) && isUnshadowedGlobalLoaderApi(api)) loaderAliases.set(node.left.name, normalizeLoaderApi(api));
        }
      }
    });
        // Snapshot top-level loader alias identity at each call site. The existing
    // inventory pass also retains a final alias map for nested/conditional code,
    // but a later reassignment must not erase an earlier proven call.
    const loaderAliasEvents = [], loaderAliasCalls = [], loaderAliasesAtCall = new Map();
    const invalidatedLoaderAliases = new Set(), everLoaderAliases = new Set();
    const loaderParentByNode = new WeakMap();
    const hasUnmodeledAliasControlFlow = node => {
      let current = loaderParentByNode.get(node);
      while (current) {
        if (['IfStatement', 'ConditionalExpression', 'SwitchCase', 'TryStatement',
          'LogicalExpression', 'ForStatement', 'ForInStatement', 'ForOfStatement',
          'WhileStatement', 'DoWhileStatement', 'FunctionDeclaration',
          'FunctionExpression', 'ArrowFunctionExpression'].includes(current.type)) return true;
        current = loaderParentByNode.get(current);
      }
      return false;
    };
    visit(ast, (node, parent) => {
      loaderParentByNode.set(node, parent);
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
        loaderAliasEvents.push({ position: node.end, name: node.id.name, expression: node.init, forceUnknown: hasUnmodeledAliasControlFlow(node), order: loaderAliasEvents.length });
      } else if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' &&
          node.init?.type === 'Identifier') {
        const sourceRoot = globalObjectAliases.get(node.init.name) || node.init.name;
        if (['globalThis', 'window', 'self'].includes(sourceRoot) && !declarationCounts.has(sourceRoot)) {
          for (const entry of node.id.properties) {
            if (entry.type !== 'Property') continue;
            const key = entry.computed ? literal(entry.key) :
              entry.key.type === 'Identifier' ? entry.key.name : literal(entry.key);
            if (key === 'importScripts' && entry.value?.type === 'Identifier' &&
                declarationCounts.get(entry.value.name) === 1) {
              loaderAliasEvents.push({ position: node.end, name: entry.value.name,
                api: 'importScripts', forceUnknown: hasUnmodeledAliasControlFlow(node), order: loaderAliasEvents.length });
            }
          }
        }
      } else if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        loaderAliasEvents.push({ position: node.end, name: node.left.name, expression: node.right, forceUnknown: hasUnmodeledAliasControlFlow(node), order: loaderAliasEvents.length });
      }
      if (node.type === 'CallExpression' &&
          (node.callee?.type === 'Identifier' ||
            node.callee?.type === 'MemberExpression' &&
            (node.callee.object?.type === 'Identifier' &&
              ['call', 'apply'].includes(node.callee.property?.type === 'Identifier'
                ? node.callee.property.name : literal(node.callee.property)) ||
              expressionPath(node.callee) === 'Reflect.apply' && !declarationCounts.has('Reflect')))) loaderAliasCalls.push(node);
    });
    loaderAliasEvents.sort((left, right) => left.position - right.position || left.order - right.order);
    loaderAliasCalls.sort((left, right) => left.start - right.start);
    const activeLoaderAliases = new Map();
    const loaderApiForExpression = expression => {
      if (expression?.type === 'Identifier') {
        if (expression.name === 'importScripts') return 'importScripts';
        return activeLoaderAliases.get(expression.name) || null;
      }
      const boundInfo = boundImportScriptsInfo(expression) || reflectiveImportScriptsInfo(expression);
      if (boundInfo?.api) return boundInfo.api;
      if (expression?.type === 'MemberExpression') {
        const api = expressionPath(expression);
        return supportedLoaderApis.has(api) ? normalizeLoaderApi(api) : null;
      }
      return null;
    };
    let loaderEventIndex = 0;
    for (const call of loaderAliasCalls) {
      while (loaderEventIndex < loaderAliasEvents.length &&
          loaderAliasEvents[loaderEventIndex].position <= call.start) {
        const event = loaderAliasEvents[loaderEventIndex++];
        const api = event.forceUnknown ? null : event.api || loaderApiForExpression(event.expression);
        if (api) {
          activeLoaderAliases.set(event.name, api);
          everLoaderAliases.add(event.name);
          invalidatedLoaderAliases.delete(event.name);
        } else {
          if (event.forceUnknown || activeLoaderAliases.has(event.name) || everLoaderAliases.has(event.name)) {
            invalidatedLoaderAliases.add(event.name);
          }
          activeLoaderAliases.delete(event.name);
        }
      }
      const parent = loaderParentByNode.get(call);
      const parentStatement = parent?.type === 'ExpressionStatement' &&
        loaderParentByNode.get(parent)?.type === 'Program';
      const parentInitializer = parent?.type === 'VariableDeclarator' &&
        loaderParentByNode.get(parent)?.type === 'VariableDeclaration' &&
        loaderParentByNode.get(loaderParentByNode.get(parent))?.type === 'Program';
      const callAliasName = call.callee.type === 'Identifier'
        ? reflectApplyAliases.has(call.callee.name)
          ? call.arguments[0]?.type === 'Identifier' ? call.arguments[0].name : null
          : call.callee.name
        : call.callee.type === 'MemberExpression' && expressionPath(call.callee) === 'Reflect.apply' &&
          !declarationCounts.has('Reflect')
          ? call.arguments[0]?.type === 'Identifier' ? call.arguments[0].name : null
        : call.callee.type === 'MemberExpression' &&
          ['call', 'apply'].includes(call.callee.property?.type === 'Identifier'
            ? call.callee.property.name : literal(call.callee.property)) &&
          call.callee.object?.type === 'Identifier' ? call.callee.object.name : null;
      if (callAliasName && (parentStatement || parentInitializer) &&
          declarationCounts.get(callAliasName) === 1) {
        const api = activeLoaderAliases.get(callAliasName);
        if (api) loaderAliasesAtCall.set(call.start, api);
      }
    }
// Resolve simple for-of loader loops when their iterable is a statically
    // declared literal filename array. Restrict propagation to a uniquely
    // declared loop variable so shadowed bindings remain conservative.
    const scriptElementBindings = new Set();
    const generatedSourceAliases = new Map();
    const timerSourceAliases = new Set();
    visit(ast, node => {
      if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
          node.init?.type !== 'CallExpression' || expressionPath(node.init.callee) !== 'document.createElement' ||
          literal(node.init.arguments[0])?.toLowerCase() !== 'script') return;
      scriptElementBindings.add(node.id.name);
    });
    // Preserve script-element identity through immutable local copies, but
    // invalidate aliases whose binding is assigned later. This keeps script
    // insertion/text-source accounting from missing copied element handles.
    const scriptElementAliasCandidates = new Map(), reassignedScriptElementNames = new Set();
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          node.init?.type === 'Identifier' && declarationCounts.get(node.id.name) === 1) {
        scriptElementAliasCandidates.set(node.id.name, node.init.name);
      }
      if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') {
        reassignedScriptElementNames.add(node.left.name);
      }
    });
    let scriptAliasesChanged = true;
    while (scriptAliasesChanged) {
      scriptAliasesChanged = false;
      for (const [alias, source] of scriptElementAliasCandidates) {
        if (!scriptElementBindings.has(alias) && !reassignedScriptElementNames.has(alias) &&
            !reassignedScriptElementNames.has(source) && scriptElementBindings.has(source)) {
          scriptElementBindings.add(alias);
          scriptAliasesChanged = true;
        }
      }
    }
    visit(ast, node => {
      const left = node.type === 'VariableDeclarator' && node.id.type === 'Identifier'
        ? node.id : node.type === 'AssignmentExpression' && node.left.type === 'Identifier'
          ? node.left : null;
      const right = node.type === 'VariableDeclarator' ? node.init :
        node.type === 'AssignmentExpression' ? node.right : null;
      if (!left || !right) return;
      let kind = null;
      if (right.type === 'Identifier' && generatedSourceAliases.has(right.name)) {
        kind = generatedSourceAliases.get(right.name);
      } else if (right.type === 'Identifier' && ['eval', 'Function'].includes(right.name) &&
          !declarationCounts.has(right.name)) {
        kind = right.name === 'eval' ? 'eval-source-execution' : 'function-constructor-source';
      } else if (right.type === 'CallExpression' && right.callee.type === 'MemberExpression' &&
          (right.callee.computed ? literal(right.callee.property) : right.callee.property.name) === 'bind') {
        const boundTarget = right.callee.object;
        if (boundTarget.type === 'Identifier') {
          kind = generatedSourceAliases.get(boundTarget.name) ||
            (!declarationCounts.has(boundTarget.name) && boundTarget.name === 'eval'
              ? 'eval-source-execution' : !declarationCounts.has(boundTarget.name) &&
                boundTarget.name === 'Function' ? 'function-constructor-source' : null);
        } else if (boundTarget.type === 'MemberExpression') {
          const targetPath = expressionPath(boundTarget);
          const [targetRoot, targetName] = targetPath.split('.');
          if (['globalThis', 'window', 'self'].includes(targetRoot) &&
              !declarationCounts.has(targetRoot) && ['eval', 'Function'].includes(targetName)) {
            kind = targetName === 'eval' ? 'eval-source-execution' : 'function-constructor-source';
          }
        }
      } else if (right.type === 'MemberExpression' &&
          ['eval', 'Function', 'constructor'].includes(
            right.computed ? literal(right.property) : right.property.name)) {
        kind = right.property.name === 'constructor' || literal(right.property) === 'constructor'
          ? 'indirect-constructor-source' : right.property.name === 'eval' || literal(right.property) === 'eval'
            ? 'eval-source-execution' : 'function-constructor-source';
      }
      if (kind) generatedSourceAliases.set(left.name, kind);
      else if (node.type === 'AssignmentExpression') generatedSourceAliases.delete(left.name);
      if (right.type === 'Identifier' &&
          (right.name === 'setTimeout' || right.name === 'setInterval' || timerSourceAliases.has(right.name))) {
        timerSourceAliases.add(left.name);
      } else if (node.type === 'AssignmentExpression') timerSourceAliases.delete(left.name);
    });
    const functionValueNames = new Set();
    visit(ast, node => {
      if (node.type === 'FunctionDeclaration' && node.id?.type === 'Identifier' &&
          declarationCounts.get(node.id.name) === 1) functionValueNames.add(node.id.name);
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' &&
          ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.init?.type) &&
          declarationCounts.get(node.id.name) === 1) functionValueNames.add(node.id.name);
    });
    const literalStringBindings = new Map();
    for (const declaration of ast.body) {
      if (declaration.type !== 'ImportDeclaration') continue;
      const request = literal(declaration.source);
      const importedFile = localPath(extension, path.dirname(file), request);
      const exportedValues = importedFile ? moduleExportedStrings.get(importedFile) : null;
      if (!exportedValues) continue;
      for (const specifier of declaration.specifiers) {
        if (specifier.type === 'ImportNamespaceSpecifier') continue;
        const importedName = specifier.type === 'ImportDefaultSpecifier'
          ? 'default' : specifier.imported?.name ?? specifier.imported?.value;
        const localName = specifier.local.name;
        const value = exportedValues.get(importedName);
        if (typeof value === 'string' && declarationCounts.get(localName) === 1) {
          literalStringBindings.set(localName, value);
        }
      }
    }
    visit(ast, node => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
        const value = literal(node.init);
        if (value !== null && declarationCounts.get(node.id.name) === 1) literalStringBindings.set(node.id.name, value);
      }
    });
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      visit(ast, node => {
        const left = node.type === 'VariableDeclarator' && node.id?.type === 'Identifier'
          ? node.id : node.type === 'AssignmentExpression' && node.left?.type === 'Identifier' ? node.left : null;
        const right = node.type === 'VariableDeclarator' ? node.init :
          node.type === 'AssignmentExpression' ? node.right : null;
        if (!left || declarationCounts.get(left.name) !== 1) return;
        if (right?.type === 'Identifier' && functionValueNames.has(right.name)) {
          if (!functionValueNames.has(left.name)) { functionValueNames.add(left.name); changed = true; }
        } else if (node.type === 'AssignmentExpression') {
          functionValueNames.delete(left.name);
        }
        if (right?.type === 'Identifier' && literalStringBindings.has(right.name)) {
          const value = literalStringBindings.get(right.name);
          if (literalStringBindings.get(left.name) !== value) {
            literalStringBindings.set(left.name, value);
            changed = true;
          }
        } else if (node.type === 'AssignmentExpression') {
          literalStringBindings.delete(left.name);
        }
      });
      if (!changed) break;
    }
    const collectDynamicImportAliasPatternNames = (pattern, names) => {
      if (!pattern) return;
      if (pattern.type === 'Identifier') names.add(pattern.name);
      else if (pattern.type === 'RestElement') collectDynamicImportAliasPatternNames(pattern.argument, names);
      else if (pattern.type === 'AssignmentPattern') collectDynamicImportAliasPatternNames(pattern.left, names);
      else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(item => collectDynamicImportAliasPatternNames(item, names));
      else if (pattern.type === 'ObjectPattern') pattern.properties.forEach(item =>
        collectDynamicImportAliasPatternNames(item.type === 'RestElement' ? item.argument : item.value, names));
    };
    // Complex writes are not part of the simple alias propagation above.
    // Invalidate both string and URL aliases rather than retaining stale roots.
    const invalidatedImportAliasNames = new Set();
    visit(ast, node => {
      if (node.type === 'AssignmentExpression' &&
          !['Identifier', 'MemberExpression'].includes(node.left?.type)) {
        collectDynamicImportAliasPatternNames(node.left, invalidatedImportAliasNames);
      }
      if ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') &&
          node.left?.type !== 'VariableDeclaration') {
        collectDynamicImportAliasPatternNames(node.left, invalidatedImportAliasNames);
      }
      if (node.type === 'UpdateExpression') {
        collectDynamicImportAliasPatternNames(node.argument, invalidatedImportAliasNames);
      }
    });
    for (const name of invalidatedImportAliasNames) {
      literalStringBindings.delete(name);
      workerUrlAliases.delete(name);
    }
    const literalStringValue = node => {
      const direct = literal(node);
      return direct !== null ? direct : node?.type === 'Identifier' ? literalStringBindings.get(node.name) ?? null : null;
    };
    const dynamicImportSpecifierValue = (node, depth = 0) => {
      if (!node || depth > 8) return null;
      if (node.type === 'ParenthesizedExpression' || node.type === 'ChainExpression') {
        return dynamicImportSpecifierValue(node.expression, depth + 1);
      }
      const direct = literal(node);
      if (direct !== null) return direct;
      if (node.type === 'Identifier') {
        return declarationCounts.get(node.name) === 1
          ? literalStringBindings.get(node.name) ?? null : null;
      }
      if (node.type === 'BinaryExpression' && node.operator === '+') {
        const left = dynamicImportSpecifierValue(node.left, depth + 1);
        const right = dynamicImportSpecifierValue(node.right, depth + 1);
        return left !== null && right !== null ? left + right : null;
      }
      if (node.type === 'TemplateLiteral') {
        let value = '';
        for (let index = 0; index < node.quasis.length; index += 1) {
          value += node.quasis[index].value.cooked ?? '';
          if (index < node.expressions.length) {
            const expression = dynamicImportSpecifierValue(node.expressions[index], depth + 1);
            if (expression === null) return null;
            value += expression;
          }
        }
        return value;
      }
      if (node.type === 'ConditionalExpression') {
        const consequent = dynamicImportSpecifierValue(node.consequent, depth + 1);
        const alternate = dynamicImportSpecifierValue(node.alternate, depth + 1);
        return consequent !== null && consequent === alternate ? consequent : null;
      }
      if (node.type === 'MemberExpression') {
        let receiver = node.object;
        while (receiver?.type === 'ParenthesizedExpression' || receiver?.type === 'ChainExpression') {
          receiver = receiver.expression;
        }
        if (receiver?.type !== 'ObjectExpression') return null;
        // Any spread, accessor, method, or unknown computed key can change the
        // effective property value. Keep this object member unresolved.
        if (receiver.properties.some(entry => entry.type !== 'Property' ||
            entry.kind !== 'init' || entry.method ||
            entry.computed && dynamicImportSpecifierValue(entry.key, depth + 1) === null)) return null;
        const key = node.computed
          ? dynamicImportSpecifierValue(node.property, depth + 1)
          : node.property?.type === 'Identifier' ? node.property.name : null;
        if (key === null) return null;
        const matches = receiver.properties.filter(entry => {
          if (entry.type !== 'Property' || entry.kind !== 'init' || entry.method) return false;
          const propertyKey = entry.computed
            ? dynamicImportSpecifierValue(entry.key, depth + 1)
            : entry.key?.type === 'Identifier' ? entry.key.name : literal(entry.key);
          return propertyKey === key;
        });
        if (matches.length !== 1) return null;
        return dynamicImportSpecifierValue(matches[0].value, depth + 1);
      }
      return null;
    };
    const urlScopeManager = require('eslint-scope').analyze(ast, {
      ecmaVersion: 2022,
      sourceType: ast.sourceType || 'script',
      optimistic: false,
      ignoreEval: false,
      impliedStrict: false
    });
    const isShadowedAt = (name, node) => (urlScopeManager.scopes || []).some(scope => {
      const block = scope.block;
      return block && typeof block.start === 'number' && typeof block.end === 'number' &&
        node.start >= block.start && node.end <= block.end && scope.set?.has(name);
    });
    const dynamicImportUrlInfo = node => {
      let urlNode = node;
      if (urlNode?.type === 'MemberExpression' &&
          !urlNode.computed && urlNode.property?.type === 'Identifier' &&
          urlNode.property.name === 'href') urlNode = urlNode.object;
      if (urlNode?.type !== 'NewExpression' ||
          urlNode.callee?.type !== 'Identifier' || urlNode.callee.name !== 'URL' ||
          isShadowedAt('URL', urlNode)) return null;
      const request = dynamicImportSpecifierValue(urlNode.arguments[0]);
      const base = urlNode.arguments[1];
      const importMetaUrl = base?.type === 'MemberExpression' &&
        !base.computed && base.property?.type === 'Identifier' &&
        base.property.name === 'url' && base.object?.type === 'MetaProperty' &&
        base.object.meta?.name === 'import' && base.object.property?.name === 'meta';
      const runtimeUrlBase = base?.type === 'CallExpression' &&
        base.callee?.type === 'MemberExpression' &&
        ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(base.callee)) &&
        !declarationCounts.has(base.callee.object?.object?.name) &&
        literal(base.arguments[0]) === '';
      if (request === null || request.startsWith('//') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(request) || request.includes('\\') ||
          !(importMetaUrl || runtimeUrlBase)) return null;
      return { request, baseDirectory: importMetaUrl ? path.dirname(file) : extension };
    };
    const loopLiteralArrays = new Map();
    visit(ast, node => {
      if (node.type !== 'ForOfStatement' || node.left.type !== 'VariableDeclaration' ||
          node.left.declarations.length !== 1 || node.left.declarations[0].id.type !== 'Identifier') return;
      const name = node.left.declarations[0].id.name;
      const values = node.right.type === 'Identifier'
        ? literalArrays.get(node.right.name) || staticIterableValues(node.right)
        : staticIterableValues(node.right);
      if (values && declarationCounts.get(name) === 1) loopLiteralArrays.set(name, values);
    });
    // contentScriptFilesForTab returns alternative statically-known file lists
    // selected by site and toggle state. Record every possible script as a
    // runtime root without pretending that every file is injected on every tab.
    const resolveStaticArray = (node, depth = 0) => {
      if (!node || depth > 4) return null;
      if (node.type === 'Identifier') return literalArrays.get(node.name) || null;
      if (node.type !== 'ArrayExpression') return null;
      const values = [];
      for (const item of node.elements) {
        if (item?.type === 'SpreadElement') {
          const spread = resolveStaticArray(item.argument, depth + 1);
          if (!spread) return null;
          values.push(...spread);
        } else {
          const value = literal(item);
          if (value === null) return null;
          values.push(value);
        }
      }
      return values;
    };
    const functionNodes = new Map();
    const functionReturns = new Map();
    const parentByNode = new WeakMap();
    visit(ast, (node, parent) => {
      if (parent) parentByNode.set(node, parent);
      if (node.type === 'FunctionDeclaration' && node.id?.name) {
        functionNodes.set(node.id.name, node);
      }
    });
    const returnsForFunction = node => {
      const values = new Set();
      visit(node.body, child => {
        if (child.type !== 'ReturnStatement' || !child.argument) return;
        const returned = resolveStaticArray(child.argument);
        if (returned) for (const value of returned) values.add(value);
      });
      return values.size ? [...values] : null;
    };
    for (const [name, node] of functionNodes) {
      const returned = returnsForFunction(node);
      if (returned) functionReturns.set(name, returned);
    }
    const enclosingFunction = node => {
      let current = node;
      while (current) {
        if (current.type === 'FunctionDeclaration' || current.type === 'FunctionExpression' ||
            current.type === 'ArrowFunctionExpression') return current;
        current = parentByNode.get(current);
      }
      return null;
    };
    const functionName = node => node?.id?.name || '';
    const parameterValues = new Map();
    const callResultArrays = new Map();
    const scopedNameKey = (owner, name) => functionName(owner) + ':' + name;
    const parameterKey = (name, index) => name + ':' + index;
    const mergeParameterValues = (name, index, values) => {
      if (!values?.length) return false;
      const key = parameterKey(name, index);
      if (!parameterValues.has(key)) parameterValues.set(key, new Set());
      const current = parameterValues.get(key);
      const before = current.size;
      for (const value of values) current.add(value);
      return current.size !== before;
    };
    const resolveForFunction = (node, owner, depth = 0) => {
      if (!node || depth > 5) return null;
      const direct = resolveStaticArray(node, depth);
      if (direct) return direct;
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
        return functionReturns.get(node.callee.name) || null;
      }
      if (node.type !== 'Identifier' || !owner) return null;
      const localValues = callResultArrays.get(scopedNameKey(owner, node.name));
      if (localValues?.size) return [...localValues];
      const params = owner.params || [];
      const index = params.findIndex(param =>
        (param.type === 'Identifier' && param.name === node.name) ||
        (param.type === 'AssignmentPattern' && param.left.type === 'Identifier' && param.left.name === node.name));
      if (index < 0) return null;
      const inferred = parameterValues.get(parameterKey(functionName(owner), index));
      return inferred?.size ? [...inferred] : null;
    };
    // Propagate statically known arrays through local selector results and
    // function parameters. This models the actual files -> ensure -> register
    // helper chain without assuming a dynamic argument is static.
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      visit(ast, node => {
        if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' ||
            node.init?.type !== 'CallExpression' || node.init.callee.type !== 'Identifier') return;
        const values = functionReturns.get(node.init.callee.name);
        const owner = enclosingFunction(node);
        if (values?.length && owner) {
          const key = scopedNameKey(owner, node.id.name);
          if (!callResultArrays.has(key)) callResultArrays.set(key, new Set());
          const local = callResultArrays.get(key);
          const before = local.size;
          for (const value of values) local.add(value);
          if (local.size !== before) changed = true;
        }
      });
      visit(ast, node => {
        if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier') return;
        const callee = functionNodes.get(node.callee.name);
        if (!callee) return;
        const caller = enclosingFunction(node);
        const args = node.arguments || [];
        for (let index = 0; index < callee.params.length; index++) {
          const parameter = callee.params[index];
          const name = parameter.type === 'Identifier' ? parameter.name :
            parameter.type === 'AssignmentPattern' && parameter.left.type === 'Identifier' ? parameter.left.name : null;
          if (!name) continue;
          let values = index < args.length ? resolveForFunction(args[index], caller) : null;
          if (!values && parameter.type === 'AssignmentPattern') values = resolveForFunction(parameter.right, callee);
          if (mergeParameterValues(callee.id.name, index, values)) changed = true;
        }
      });
      if (!changed) break;
    }
    const contentScriptFunction = node =>
      node.type === 'FunctionDeclaration' && /contentScript.*Files/i.test(node.id?.name || '');
    for (const [name, node] of functionNodes) {
      if (!contentScriptFunction(node)) continue;
      const values = functionReturns.get(name) || [];
      for (const value of values) {
        const target = addRequest(value, extension, normalize(root, file), 'runtime-content-script-selection');
        if (target && !visited.has(target)) queue.push(target);
      }
    }
    const globalObjectRootForExpression = expression => {
      if (expression?.type !== 'Identifier') return null;
      const rootName = globalObjectAliases.get(expression.name);
      if (!rootName || declarationCounts.has(rootName)) return null;
      if (['globalThis', 'window', 'self'].includes(expression.name)) return rootName;
      return declarationCounts.get(expression.name) === 1 ? rootName : null;
    };
    visit(ast, (node, parent) => {
      if (node.type === 'CallExpression') {
        const importedAlias = node.callee.type === 'Identifier' &&
          importedLoaderAliases.has(node.callee.name) ? node.callee.name :
          node.callee.type === 'MemberExpression' && node.callee.object?.type === 'Identifier' &&
            importedNamespaceAliases.has(node.callee.object.name) &&
            /^(?:importScripts|loadScripts?|executeScript|registerScripts?|injectScripts?)$/i.test(
              node.callee.computed ? literal(node.callee.property) || '' : node.callee.property.name || '')
            ? expressionPath(node.callee) : null;
        if (importedAlias) dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line, api: 'runtime-loader-import-alias',
          expression: importedAlias, certainty: 'cross-module-loader-identity-unresolved'
        });
      }
      if (node.type === 'NewExpression' && node.callee.type === 'Identifier' &&
          node.callee.name === 'Proxy' && !declarationCounts.has('Proxy')) {
        const rootName = globalObjectRootForExpression(node.arguments[0]);
        if (rootName) dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line, api: 'global-object-proxy',
          target: rootName, certainty: 'global-loader-property-access-may-be-trapped'
        });
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
        const rootName = globalObjectRootForExpression(node.left.object);
        const key = node.left.computed ? literal(node.left.property) :
          node.left.property.type === 'Identifier' ? node.left.property.name : null;
        if (rootName && (key === 'importScripts' || key === null)) dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line, api: 'global-loader-property-assignment',
          target: rootName + (key ? '.' + key : '.[dynamic]'),
          certainty: key === 'importScripts' ? 'global-loader-property-reassigned' : 'dynamic-global-property-reassignment'
        });
      }
      if (node.type === 'CallExpression') {
        const apiPath = expressionPath(node.callee);
        const isObjectMutation = ['Object.defineProperty', 'Object.defineProperties',
          'Object.assign', 'Object.setPrototypeOf'].includes(apiPath) && !declarationCounts.has('Object');
        const isReflectMutation = ['Reflect.defineProperty', 'Reflect.set',
          'Reflect.setPrototypeOf'].includes(apiPath) && !declarationCounts.has('Reflect');
        if (isObjectMutation || isReflectMutation) {
          const rootName = globalObjectRootForExpression(node.arguments[0]);
          if (rootName) {
            const key = ['Object.defineProperty', 'Reflect.defineProperty', 'Reflect.set'].includes(apiPath)
              ? literal(node.arguments[1]) : null;
            dynamicSites.push({
              file: normalize(root, file), line: node.loc.start.line, api: 'global-loader-property-mutation',
              target: rootName + (key ? '.' + key : key === null ? '.[dynamic-or-bulk]' : ''),
              certainty: key === 'importScripts' ? 'global-loader-property-may-be-mutated' :
                'global-object-property-or-prototype-may-be-mutated'
            });
          }
        }
      }
      if (node.type === 'CallExpression') {
        const callee = node.callee.type === 'Identifier' ? node.callee.name : expressionPath(node.callee);
        const generatedAliasKind = node.callee.type === 'Identifier'
          ? generatedSourceAliases.get(node.callee.name) : null;
        const globalCodePath = expressionPath(node.callee);
        const globalCodeRoot = globalCodePath.split('.')[0];
        const resolvedGlobalCodeRoot = globalObjectAliases.get(globalCodeRoot);
        const directGlobalCodeRoot = ['globalThis', 'window', 'self'].includes(globalCodeRoot) &&
          !declarationCounts.has(globalCodeRoot);
        const aliasedGlobalCodeRoot = resolvedGlobalCodeRoot &&
          !['globalThis', 'window', 'self'].includes(globalCodeRoot) &&
          declarationCounts.get(globalCodeRoot) === 1 &&
          !declarationCounts.has(resolvedGlobalCodeRoot);
        const unshadowedGlobalCodeRoot = directGlobalCodeRoot || aliasedGlobalCodeRoot;
        const normalizedGlobalCodePath = resolvedGlobalCodeRoot
          ? resolvedGlobalCodeRoot + globalCodePath.slice(globalCodeRoot.length) : globalCodePath;
        if (unshadowedGlobalCodeRoot && /^(?:globalThis|window|self)\.eval$/.test(normalizedGlobalCodePath)) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
            api: 'eval-source-execution', certainty: 'global-object-runtime-generated-source' });
        }
        if (unshadowedGlobalCodeRoot && /^(?:globalThis|window|self)\.Function$/.test(normalizedGlobalCodePath)) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
            api: 'function-constructor-source', certainty: 'global-object-runtime-generated-source' });
        }
        if (callee === 'eval' || generatedAliasKind === 'eval-source-execution') {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'eval-source-execution', certainty: generatedAliasKind ? 'possible-aliased-runtime-generated-source' : 'possible-runtime-generated-source' });
        }
        if (callee === 'Function' || callee.endsWith('.constructor') && node.callee.type === 'MemberExpression' ||
            ['function-constructor-source', 'indirect-constructor-source'].includes(generatedAliasKind)) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: generatedAliasKind === 'indirect-constructor-source' ? 'indirect-constructor-source' : 'function-constructor-source', certainty: generatedAliasKind ? 'aliased-runtime-generated-source' : 'runtime-generated-source' });
        }
        if ((['setTimeout', 'setInterval'].includes(callee) ||
             node.callee.type === 'Identifier' && timerSourceAliases.has(node.callee.name)) &&
            literalStringValue(node.arguments[0]) !== null) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'string-timer-source-execution', certainty: 'runtime-generated-source' });
        }
        if (node.callee.type === 'MemberExpression' && node.callee.property.name === 'appendChild' &&
            node.arguments[0]?.type === 'Identifier' && scriptElementBindings.has(node.arguments[0].name)) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'dom-script-node-insertion', certainty: 'runtime-injected-script-node' });
        }
      }
      if (node.type === 'NewExpression' && node.callee.type === 'Identifier' &&
          (node.callee.name === 'Function' || generatedSourceAliases.has(node.callee.name))) {
        const aliasKind = generatedSourceAliases.get(node.callee.name);
        dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line,
          api: aliasKind === 'indirect-constructor-source' ? aliasKind : 'function-constructor-source',
          certainty: aliasKind ? 'possible-aliased-runtime-generated-source' : 'possible-runtime-generated-source'
        });
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
          node.left.object.type === 'Identifier' && scriptElementBindings.has(node.left.object.name) &&
          ['text', 'textContent', 'innerHTML'].includes(node.left.computed ? literal(node.left.property) : node.left.property.name)) {
        dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'dom-script-text-source', certainty: 'runtime-generated-source' });
      }
      if (node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' ||
          (node.type === 'ExportNamedDeclaration' && node.source)) {
        const request = node.source.value;
        if (!request.startsWith('.') && !request.startsWith('/')) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'bare-module-specifier', target: request, certainty: 'external-or-import-map' });
        } else {
          const target = addRequest(request, path.dirname(file), normalize(root, file), 'static-module-import');
          if (target && !visited.has(target)) queue.push(target);
        }
      }
      const reflectedImportScriptsInfo = node.type === 'CallExpression'
        ? reflectiveImportScriptsInfo(node.callee) : null;
      const importScriptsPath = node.type === 'CallExpression' ? expressionPath(node.callee) : '';
      const importScriptsGlobalRoot = importScriptsPath.split('.')[0];
      const isGlobalObjectImportScripts = ['globalThis', 'window', 'self'].includes(importScriptsGlobalRoot) &&
        importScriptsPath === importScriptsGlobalRoot + '.importScripts' && !declarationCounts.has(importScriptsGlobalRoot);
      if (node.type === 'CallExpression' && reflectedImportScriptsInfo?.uncertain) {
        dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
          api: 'runtime-loader-reflective-access', certainty: 'dynamic-reflective-loader-target' });
      }
      if (node.type === 'CallExpression' && (
          node.callee.type === 'Identifier' &&
            (node.callee.name === 'importScripts' && !declarationCounts.has('importScripts') ||
              loaderAliasesAtCall.get(node.start) === 'importScripts' ||
              !invalidatedLoaderAliases.has(node.callee.name) &&
                loaderAliases.get(node.callee.name) === 'importScripts') ||
          isGlobalObjectImportScripts || reflectedImportScriptsInfo?.api === 'importScripts')) {
        for (const arg of node.arguments) {
          const requests = arg.type === 'SpreadElement'
            ? staticIterableValues(arg.argument) ||
              (arg.argument.type === 'Identifier'
                ? literalArrays.get(arg.argument.name) || loopLiteralArrays.get(arg.argument.name) || null : null)
            : arg.type === 'Identifier'
              ? loopLiteralArrays.get(arg.name) || literalArrays.get(arg.name) || null
              : (() => { const value = literal(arg); return value === null ? null : [value]; })();
          if (requests) {
            for (const request of requests) {
              const target = addRequest(request, path.dirname(file), normalize(root, file), 'static-importScripts');
              if (target && !visited.has(target)) queue.push(target);
            }
          } else dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'importScripts', certainty: 'dynamic-script-target' });
        }
      }
      const reflectiveImportScripts = node.type === 'CallExpression' &&
        node.callee?.type === 'MemberExpression' &&
        ['call', 'apply'].includes(node.callee.property?.type === 'Identifier'
          ? node.callee.property.name : literal(node.callee.property)) &&
        (() => {
          const target = node.callee.object;
          if (target?.type === 'Identifier') {
            return target.name === 'importScripts' || loaderAliases.get(target.name) === 'importScripts';
          }
          const api = expressionPath(target);
          const rootName = api.split('.')[0];
          return ['globalThis.importScripts', 'window.importScripts', 'self.importScripts'].includes(api) &&
            !declarationCounts.has(rootName);
        })();
      if (reflectiveImportScripts) {
        const method = node.callee.property.type === 'Identifier'
          ? node.callee.property.name : literal(node.callee.property);
        const args = method === 'call' ? node.arguments.slice(1) :
          node.arguments[1]?.type === 'ArrayExpression' ? node.arguments[1].elements : null;
        if (args) {
          for (const arg of args) {
            const value = literal(arg);
            const requests = value !== null ? [value] :
              arg?.type === 'SpreadElement' && arg.argument.type === 'ArrayExpression'
                ? staticArray(arg.argument) : arg?.type === 'Identifier'
                  ? literalArrays.get(arg.name) || loopLiteralArrays.get(arg.name) || null : null;
            if (requests) {
              for (const request of requests) {
                const target = addRequest(request, path.dirname(file), normalize(root, file), 'static-importScripts');
                if (target && !visited.has(target)) queue.push(target);
              }
            } else {
              dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
                api: 'importScripts.' + method, certainty: 'dynamic-script-target' });
            }
          }
        } else {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
            api: 'importScripts.' + method, certainty: 'dynamic-script-target' });
        }
      }
      const reflectiveLoaderAliasName = node.type === 'CallExpression' &&
        node.callee?.type === 'MemberExpression' &&
        ['call', 'apply'].includes(node.callee.property?.type === 'Identifier'
          ? node.callee.property.name : literal(node.callee.property)) &&
        node.callee.object?.type === 'Identifier' ? node.callee.object.name : null;
      if (reflectiveLoaderAliasName && !reflectiveImportScripts &&
          invalidatedLoaderAliases.has(reflectiveLoaderAliasName)) {
        dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
          api: 'runtime-loader-alias', expression: reflectiveLoaderAliasName,
          certainty: 'reassigned-loader-alias-target' });
      } else if (reflectiveLoaderAliasName && !reflectiveImportScripts &&
          uncertainBoundLoaderAliases.has(reflectiveLoaderAliasName)) {
        dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
          api: 'runtime-loader-alias', expression: reflectiveLoaderAliasName,
          certainty: 'bound-loader-target-uncertain' });
      }
      const reflectApplyLoaderCall = node.type === 'CallExpression' &&
        ((node.callee?.type === 'MemberExpression' && expressionPath(node.callee) === 'Reflect.apply' &&
          !declarationCounts.has('Reflect')) ||
          (node.callee?.type === 'Identifier' && reflectApplyAliases.has(node.callee.name) &&
            declarationCounts.get(node.callee.name) === 1));
      const reflectApplyLoaderTarget = node.arguments?.[0];
      const reflectApplyLoaderApi = reflectApplyLoaderTarget?.type === 'Identifier'
        ? (reflectApplyLoaderTarget.name === 'importScripts' && !declarationCounts.has('importScripts') ||
          loaderAliasesAtCall.get(node.start) === 'importScripts' ||
          !invalidatedLoaderAliases.has(reflectApplyLoaderTarget.name) &&
            loaderAliases.get(reflectApplyLoaderTarget.name) === 'importScripts')
          ? 'importScripts' : null
        : reflectApplyLoaderTarget?.type === 'MemberExpression' &&
          ['globalThis.importScripts', 'window.importScripts', 'self.importScripts']
            .includes(expressionPath(reflectApplyLoaderTarget)) &&
          isUnshadowedGlobalLoaderApi(expressionPath(reflectApplyLoaderTarget))
          ? 'importScripts' : null;
      if (reflectApplyLoaderCall && reflectApplyLoaderApi) {
        const argsExpression = node.arguments[2];
        const requests = argsExpression?.type === 'ArrayExpression'
          ? staticArray(argsExpression)
          : argsExpression?.type === 'Identifier'
            ? literalArrays.get(argsExpression.name) || null : null;
        if (requests) {
          for (const request of requests) {
            const target = addRequest(request, path.dirname(file), normalize(root, file), 'static-importScripts');
            if (target && !visited.has(target)) queue.push(target);
          }
        } else {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
            api: 'importScripts.reflect-apply', certainty: 'dynamic-script-target' });
        }
      }
      if (reflectApplyLoaderCall && !reflectApplyLoaderApi &&
          reflectApplyLoaderTarget?.type === 'Identifier' &&
          invalidatedLoaderAliases.has(reflectApplyLoaderTarget.name)) {
        dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
          api: 'runtime-loader-alias', expression: reflectApplyLoaderTarget.name,
          certainty: 'reassigned-loader-alias-target' });
      } else if (reflectApplyLoaderCall && !reflectApplyLoaderApi &&
          reflectApplyLoaderTarget?.type === 'Identifier' &&
          uncertainBoundLoaderAliases.has(reflectApplyLoaderTarget.name)) {
        dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
          api: 'runtime-loader-alias', expression: reflectApplyLoaderTarget.name,
          certainty: 'bound-loader-target-uncertain' });
      }
      if (node.type === 'ImportExpression') {
        // Reuse the bounded immutable-string provenance already collected for
        // loader URLs. A later unknown assignment removes the binding proof.
        const request = dynamicImportSpecifierValue(node.source);
        const urlInfo = dynamicImportUrlInfo(node.source) ||
          (node.source?.type === 'Identifier' && declarationCounts.get(node.source.name) === 1
            ? workerUrlAliases.get(node.source.name) : null);
        if (urlInfo) {
          const target = addRequest(urlInfo.request, urlInfo.baseDirectory,
            normalize(root, file), 'static-dynamic-import-url');
          if (target && !visited.has(target)) queue.push(target);
        } else if (request !== null && (request.startsWith('.') || request.startsWith('/'))) {
          const target = addRequest(request, path.dirname(file), normalize(root, file), 'static-dynamic-import');
          if (target && !visited.has(target)) queue.push(target);
        } else dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'dynamic-import', target: request, certainty: request === null ? 'dynamic-module-target' : 'external-or-import-map' });
      }
      if (node.type === 'NewExpression' &&
          ((node.callee.type === 'Identifier' && blobConstructorAliases.has(node.callee.name) &&
              !declarationCounts.has('Blob') && !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name)) &&
              (node.callee.name === 'Blob' || declarationCounts.get(node.callee.name) === 1)) ||
            (node.callee.type === 'MemberExpression' && globalBlobPaths.has(expressionPath(node.callee)) &&
              !declarationCounts.has(globalRootForPath(expressionPath(node.callee)))))) {
        const parts = node.arguments[0]?.type === 'ArrayExpression' ? node.arguments[0].elements : [];
        const sourceParts = parts.map(part => literalStringValue(part));
        const knownSource = parts.length > 0 && sourceParts.every(value => value !== null);
        dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line, api: 'blob-generated-source',
          certainty: knownSource ? 'statically-known-blob-source' : 'blob-source-alias-or-runtime-content',
        });
      }
      if (node.type === 'CallExpression' &&
          ((node.callee.type === 'MemberExpression' && globalObjectUrlPaths.has(expressionPath(node.callee)) &&
              !declarationCounts.has(globalRootForPath(expressionPath(node.callee)))) ||
            (node.callee.type === 'Identifier' && objectUrlFunctionAliases.has(node.callee.name) &&
              !declarationCounts.has('URL') && !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name)) &&
              declarationCounts.get(node.callee.name) === 1) ||
            isBoundObjectUrlInvocation(node))) {
        const blobArg = node.arguments[0];
        const isBlob = blobArg?.type === 'NewExpression' &&
          ((blobArg.callee.type === 'Identifier' && blobConstructorAliases.has(blobArg.callee.name) &&
              !declarationCounts.has('Blob') && !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name)) &&
              (blobArg.callee.name === 'Blob' || declarationCounts.get(blobArg.callee.name) === 1)) ||
            (blobArg.callee.type === 'MemberExpression' && globalBlobPaths.has(expressionPath(blobArg.callee)) &&
              !declarationCounts.has(globalRootForPath(expressionPath(blobArg.callee)))));
        dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line, api: 'blob-object-url',
          certainty: isBlob ? 'object-url-for-inline-blob-source' : 'object-url-source-provenance-uncertain'
        });
      }
      const reflectiveForwarderMethod = node.callee?.type === 'MemberExpression'
        ? node.callee.property?.type === 'Identifier' ? node.callee.property.name
          : literalStringValue(node.callee.property) : null;
      const reflectConstructForwarderMethod = node.type === 'CallExpression' &&
        node.callee.type === 'MemberExpression' && ['call', 'apply'].includes(reflectiveForwarderMethod) &&
        ((node.callee.object.type === 'MemberExpression' && expressionPath(node.callee.object) === 'Reflect.construct') ||
          (node.callee.object.type === 'Identifier' && reflectConstructAliases.has(node.callee.object.name) &&
            declarationCounts.get(node.callee.object.name) === 1)) ? reflectiveForwarderMethod : null;
      const reflectConstructBoundCall = node.type === 'CallExpression' &&
        node.callee.type === 'CallExpression' && node.callee.callee.type === 'MemberExpression' &&
        node.callee.callee.property.type === 'Identifier' && node.callee.callee.property.name === 'bind' &&
        ((node.callee.callee.object.type === 'MemberExpression' &&
          expressionPath(node.callee.callee.object) === 'Reflect.construct') ||
          (node.callee.callee.object.type === 'Identifier' &&
            reflectConstructAliases.has(node.callee.callee.object.name) &&
            declarationCounts.get(node.callee.callee.object.name) === 1));
      const reflectConstructArguments = reflectConstructForwarderMethod === 'call' ? node.arguments.slice(1) :
        reflectConstructForwarderMethod === 'apply' && node.arguments[1]?.type === 'ArrayExpression'
          ? node.arguments[1].elements : node.arguments;
      const isReflectConstructCall = node.type === 'CallExpression' &&
        ((node.callee.type === 'MemberExpression' && expressionPath(node.callee) === 'Reflect.construct') ||
          (node.callee.type === 'Identifier' && reflectConstructAliases.has(node.callee.name) &&
            declarationCounts.get(node.callee.name) === 1) || reflectConstructForwarderMethod ||
          reflectConstructBoundCall);
      if (isReflectConstructCall && !declarationCounts.has('Reflect')) {
        const target = reflectConstructArguments[0];
        const isBlobConstructor = target?.type === 'Identifier' && blobConstructorAliases.has(target.name) &&
          !declarationCounts.has('Blob') && !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name)) &&
          (target.name === 'Blob' || declarationCounts.get(target.name) === 1) ||
          target?.type === 'MemberExpression' && globalBlobPaths.has(expressionPath(target)) &&
            !declarationCounts.has(globalRootForPath(expressionPath(target)));
        if (isBlobConstructor) {
          const constructorArgs = reflectConstructArguments[1];
          const blobParts = constructorArgs?.type === 'ArrayExpression' &&
            constructorArgs.elements[0]?.type === 'ArrayExpression' ? constructorArgs.elements[0].elements : [];
          const knownSource = blobParts.length > 0 && blobParts.every(part => literalStringValue(part) !== null);
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
            api: 'blob-generated-source', certainty: knownSource
              ? 'reflective-Blob-construction-source' : 'reflective-Blob-source-provenance-uncertain' });
        }
      }
      const reflectApplyForwarderMethod = node.type === 'CallExpression' &&
        node.callee.type === 'MemberExpression' && ['call', 'apply'].includes(reflectiveForwarderMethod) &&
        ((node.callee.object.type === 'MemberExpression' && expressionPath(node.callee.object) === 'Reflect.apply') ||
          (node.callee.object.type === 'Identifier' && reflectApplyAliases.has(node.callee.object.name) &&
            declarationCounts.get(node.callee.object.name) === 1)) ? reflectiveForwarderMethod : null;
      const reflectApplyBoundCall = node.type === 'CallExpression' &&
        node.callee.type === 'CallExpression' && node.callee.callee.type === 'MemberExpression' &&
        node.callee.callee.property.type === 'Identifier' && node.callee.callee.property.name === 'bind' &&
        ((node.callee.callee.object.type === 'MemberExpression' &&
          expressionPath(node.callee.callee.object) === 'Reflect.apply') ||
          (node.callee.callee.object.type === 'Identifier' &&
            reflectApplyAliases.has(node.callee.callee.object.name) &&
            declarationCounts.get(node.callee.callee.object.name) === 1));
      const reflectApplyArguments = reflectApplyForwarderMethod === 'call' ? node.arguments.slice(1) :
        reflectApplyForwarderMethod === 'apply' && node.arguments[1]?.type === 'ArrayExpression'
          ? node.arguments[1].elements : node.arguments;
      const isReflectApplyCall = node.type === 'CallExpression' &&
        ((node.callee.type === 'MemberExpression' && expressionPath(node.callee) === 'Reflect.apply') ||
          (node.callee.type === 'Identifier' && reflectApplyAliases.has(node.callee.name) &&
            declarationCounts.get(node.callee.name) === 1) || reflectApplyForwarderMethod ||
          reflectApplyBoundCall);
      if (isReflectApplyCall && !declarationCounts.has('Reflect')) {
        const target = reflectApplyArguments[0];
        const isCreateObjectURL = target?.type === 'MemberExpression' &&
          globalObjectUrlPaths.has(expressionPath(target)) &&
          !declarationCounts.has(globalRootForPath(expressionPath(target))) ||
          target?.type === 'Identifier' && objectUrlFunctionAliases.has(target.name) &&
            !declarationCounts.has('URL') && !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name)) &&
            declarationCounts.get(target.name) === 1;
        if (isCreateObjectURL) {
          const applyArgs = reflectApplyArguments[2];
          const blobArg = applyArgs?.type === 'ArrayExpression' ? applyArgs.elements[0] : null;
          const isBlob = blobArg?.type === 'NewExpression' && blobArg.callee.type === 'Identifier' &&
            blobConstructorAliases.has(blobArg.callee.name) && !declarationCounts.has('Blob') &&
            (blobArg.callee.name === 'Blob' || declarationCounts.get(blobArg.callee.name) === 1);
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line,
            api: 'blob-object-url', certainty: isBlob
              ? 'object-url-for-inline-blob-source' : 'reflective-object-url-source-provenance-uncertain' });
        }
      }
      if (node.type === 'NewExpression' && node.callee.type === 'Identifier' &&
          workerConstructorAliases.has(node.callee.name) &&
          !declarationCounts.has(workerConstructorAliases.get(node.callee.name)) &&
          (node.callee.name === workerConstructorAliases.get(node.callee.name) ||
            declarationCounts.get(node.callee.name) === 1)) {
        const workerApi = workerConstructorAliases.get(node.callee.name);
        const arg = node.arguments[0];
        let request = null, baseDirectory = null, resolutionKind = 'worker-script';
        if (arg?.type === 'Identifier' && workerUrlAliases.has(arg.name)) {
          const resolvedUrl = workerUrlAliases.get(arg.name);
          request = resolvedUrl.request;
          baseDirectory = resolvedUrl.baseDirectory;
          resolutionKind = resolvedUrl.resolutionKind;
        } else if (arg?.type === 'NewExpression' && arg.callee.type === 'Identifier' && arg.callee.name === 'URL') {
          request = literal(arg.arguments[0]) ??
            (arg.arguments[0]?.type === 'Identifier' ? stringAliases.get(arg.arguments[0].name) ?? null : null);
          const base = arg.arguments[1];
          if (base?.type === 'MemberExpression' && base.object.type === 'MetaProperty') {
            baseDirectory = path.dirname(file);
            resolutionKind = 'worker-script-import-meta-url';
          } else if (base?.type === 'CallExpression' &&
              ((base.callee.type === 'MemberExpression' &&
                ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(base.callee))) ||
               (base.callee.type === 'Identifier' &&
                ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(base.callee.name))))) {
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url';
          } else if (base?.type === 'Identifier' && runtimeUrlBaseAliases.has(base.name)) {
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url-alias';
          }
        } else if (arg?.type === 'CallExpression' && arg.callee.type === 'MemberExpression') {
          const api = (function memberName(value) {
            if (!value) return '';
            if (value.type === 'Identifier') return value.name;
            if (value.type === 'MemberExpression') return memberName(value.object) + '.' +
              (value.computed ? literal(value.property) : value.property.name);
            return '';
          })(arg.callee);
          if (['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(api)) {
            request = literalStringValue(arg.arguments[0]);
            baseDirectory = extension;
            resolutionKind = 'worker-script-runtime-url';
          }
        } else if (arg) {
          const literalRequest = literalStringValue(arg);
          if (literalRequest !== null) {
            request = literalRequest;
            // A string Worker URL is resolved against the document/global base,
            // not necessarily the source file containing this constructor.
            // Keep the literal visible without inventing an extension root.
            resolutionKind = 'worker-script-literal-document-base-uncertain';
          }
        }
        const target = request !== null && baseDirectory
          ? addRequest(request, baseDirectory, normalize(root, file), resolutionKind) : null;
        const objectUrlExpression = arg?.type === 'CallExpression' &&
          ((arg.callee.type === 'MemberExpression' && globalObjectUrlPaths.has(expressionPath(arg.callee)) &&
              !declarationCounts.has(globalRootForPath(expressionPath(arg.callee)))) ||
            (arg.callee.type === 'Identifier' && objectUrlFunctionAliases.has(arg.callee.name) &&
              !declarationCounts.has('URL') && !['globalThis', 'window', 'self'].some(name => declarationCounts.has(name)) &&
              declarationCounts.get(arg.callee.name) === 1) ||
            isBoundObjectUrlInvocation(arg));
        const objectUrlAlias = arg?.type === 'Identifier' && objectUrlValueAliases.has(arg.name) &&
          !declarationCounts.has('URL') && declarationCounts.get(arg.name) === 1;
        const dataUrlSource = typeof request === 'string' &&
          /^data:(?:text|application)\/(?:javascript|ecmascript)(?:[;,])/i.test(request);
        const blobUrlSource = typeof request === 'string' && /^blob:/i.test(request);
        dynamicSites.push({
          file: normalize(root, file), line: node.loc.start.line, api: workerApi, target: request,
          certainty: target ? 'resolved-worker-target' : objectUrlExpression || objectUrlAlias
            ? 'worker-source-from-blob-object-url' : dataUrlSource
              ? 'worker-data-url-generated-source' : blobUrlSource
                ? 'worker-blob-url-source-provenance-uncertain' :
                  resolutionKind === 'worker-script-literal-document-base-uncertain'
                    ? 'worker-script-literal-document-base-uncertain' : 'worker-target-runtime-base-uncertain'
        });
        if (target && !visited.has(target)) queue.push(target);
      }
      if (node.type === 'CallExpression' && (node.callee.type === 'MemberExpression' ||
          (node.callee.type === 'Identifier' &&
            (loaderAliases.has(node.callee.name) || loaderAliasesAtCall.has(node.start) ||
              invalidatedLoaderAliases.has(node.callee.name) ||
              uncertainBoundLoaderAliases.has(node.callee.name))))) {
        const aliasAtCall = node.callee.type === 'Identifier' && loaderAliasesAtCall.has(node.start)
          ? loaderAliasesAtCall.get(node.start) : null;
        const calleePath = node.callee.type === 'Identifier'
          ? aliasAtCall || (invalidatedLoaderAliases.has(node.callee.name)
            ? null : loaderAliases.get(node.callee.name) || null) : expressionPath(node.callee);
        if (node.callee.type === 'Identifier' && !calleePath &&
            invalidatedLoaderAliases.has(node.callee.name)) {
          dynamicSites.push({
            file: normalize(root, file), line: node.loc.start.line,
            api: 'runtime-loader-alias', expression: node.callee.name,
            certainty: 'reassigned-loader-alias-target'
          });
        }
        if (node.callee.type === 'Identifier' && !calleePath &&
            uncertainBoundLoaderAliases.has(node.callee.name)) {
          dynamicSites.push({
            file: normalize(root, file), line: node.loc.start.line,
            api: 'runtime-loader-alias', expression: node.callee.name,
            certainty: 'bound-loader-target-uncertain'
          });
        }
        // Resolve the terminal member directly as well as through the full
        // alias path. This keeps method classification reliable when a
        // computed/member-chain path is partially unresolved.
        const directMethod = node.callee.type === 'MemberExpression'
          ? (node.callee.computed ? literal(node.callee.property) :
            node.callee.property.type === 'Identifier' ? node.callee.property.name : null)
          : null;
        const method = directMethod || (calleePath ? calleePath.split('.').pop() : '');
        if (method === 'registerContentScripts') {
          let options = node.arguments[0];
          if (options?.type === 'Identifier') options = literalArrayNodes.get(options.name) || null;
          const scripts = options?.type === 'ArrayExpression' ? options.elements : [];
          for (let script of scripts) {
            if (script?.type === 'Identifier') script = literalObjects.get(script.name) || script;
            for (const key of ['js', 'css']) {
              const source = property(script, key);
              // js/css are optional registration fields. An omitted field is
              // not a dynamic target; only a present but non-static value is.
              if (!source) continue;
              const values = staticArray(source) || resolveForFunction(source, enclosingFunction(node));
              if (values) for (const value of values) {
                const target = addRequest(value, extension, normalize(root, file), 'runtime-registered-' + key);
                if (target && !visited.has(target) && key === 'js') queue.push(target);
              }
              else dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'registerContentScripts.' + key, certainty: 'dynamic-registration-target' });
            }
          }
          if (!scripts.length) dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'registerContentScripts', certainty: 'dynamic-registration-target' });
        }
        if (method === 'executeScript') {
          let options = [...node.arguments].reverse().find(argument =>
            argument.type === 'ObjectExpression' || (argument.type === 'Identifier' && literalObjects.has(argument.name)));
          if (options?.type === 'Identifier') options = literalObjects.get(options.name) || null;
          const func = property(options, 'func');
          const code = property(options, 'code');
          if (func && (['FunctionExpression', 'ArrowFunctionExpression'].includes(func.type) ||
              func.type === 'Identifier' && functionValueNames.has(func.name))) {
            dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'executeScript.function-source', certainty: 'runtime-injected-function-source' });
          }
          if (literalStringValue(code) !== null) {
            dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'executeScript.code-source', certainty: 'runtime-generated-source' });
          }
          let values = staticArray(property(options, 'files'));
          const singleFile = literal(property(options, 'file'));
          if (!values && singleFile !== null) values = [singleFile];
          if (values) for (const value of values) {
            const target = addRequest(value, extension, normalize(root, file), 'runtime-executeScript-file');
            if (target && !visited.has(target)) queue.push(target);
          }
          else dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'executeScript', certainty: 'injected-function-or-dynamic-files' });
        }
        if (method === 'addModule' && /(?:audioWorklet|paintWorklet|layoutWorklet|worklet)\.addModule$/.test(calleePath)) {
          const argument = node.arguments[0];
          let request = literalStringValue(argument), baseDirectory = null;
          if (argument?.type === 'Identifier' && workerUrlAliases.has(argument.name)) {
            const resolvedUrl = workerUrlAliases.get(argument.name);
            request = resolvedUrl.request;
            baseDirectory = resolvedUrl.baseDirectory;
          } else if (argument?.type === 'NewExpression' && argument.callee.type === 'Identifier' &&
              argument.callee.name === 'URL') {
            request = literal(argument.arguments[0]) ??
              (argument.arguments[0]?.type === 'Identifier' ? stringAliases.get(argument.arguments[0].name) ?? null : null);
            const baseValue = argument.arguments[1];
            if (baseValue?.type === 'MemberExpression' && baseValue.object.type === 'MetaProperty') {
              baseDirectory = path.dirname(file);
            } else if (baseValue?.type === 'CallExpression' &&
                ((baseValue.callee.type === 'MemberExpression' &&
                  ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(baseValue.callee))) ||
                 (baseValue.callee.type === 'Identifier' &&
                  ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(baseValue.callee.name))))) {
              baseDirectory = extension;
            } else if (baseValue?.type === 'Identifier' && runtimeUrlBaseAliases.has(baseValue.name)) {
              baseDirectory = extension;
            }
          }
          if (request !== null && baseDirectory === null && backgroundEntryFiles.has(file) &&
              !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(request)) baseDirectory = path.dirname(file);
          const target = request !== null && baseDirectory
            ? addRequest(request, baseDirectory, normalize(root, file), 'runtime-worklet-module') : null;
          dynamicSites.push({
            file: normalize(root, file), line: node.loc.start.line, api: 'worklet.addModule',
            target: request, certainty: target ? 'resolved-worklet-module' : 'runtime-worklet-module-target'
          });
          if (target && !visited.has(target)) queue.push(target);
        }
        if (method === 'register' && /(?:^|\.)serviceWorker\.register$/.test(calleePath)) {
          const argument = node.arguments[0];
          let request = literal(argument), baseDirectory = null, resolutionKind = 'service-worker-document-base-uncertain';
          if (argument?.type === 'Identifier' && workerUrlAliases.has(argument.name)) {
            const resolvedUrl = workerUrlAliases.get(argument.name);
            request = resolvedUrl.request;
            baseDirectory = resolvedUrl.baseDirectory;
            resolutionKind = resolvedUrl.resolutionKind;
          } else if (argument?.type === 'NewExpression' && argument.callee.type === 'Identifier' && argument.callee.name === 'URL') {
            request = literal(argument.arguments[0]) ??
              (argument.arguments[0]?.type === 'Identifier' ? stringAliases.get(argument.arguments[0].name) ?? null : null);
            const base = argument.arguments[1];
            if (base?.type === 'MemberExpression' && base.object.type === 'MetaProperty') {
              baseDirectory = path.dirname(file);
              resolutionKind = 'service-worker-import-meta-url';
            } else if (base?.type === 'CallExpression' &&
                ((base.callee.type === 'MemberExpression' &&
                  ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(expressionPath(base.callee))) ||
                 (base.callee.type === 'Identifier' &&
                  ['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(loaderAliases.get(base.callee.name))))) {
              baseDirectory = extension;
              resolutionKind = 'service-worker-runtime-url';
            } else if (base?.type === 'Identifier' && runtimeUrlBaseAliases.has(base.name)) {
              baseDirectory = extension;
              resolutionKind = 'service-worker-runtime-url-alias';
            }
          }
          const target = request !== null && baseDirectory
            ? addRequest(request, baseDirectory, normalize(root, file), 'runtime-service-worker-register') : null;
          dynamicSites.push({
            file: normalize(root, file), line: node.loc.start.line, api: 'serviceWorker.register',
            target: request,
            certainty: target ? 'resolved-service-worker-target' : 'runtime-document-base-or-dynamic-target',
            resolutionKind: target ? resolutionKind : undefined
          });
        }
        if (['chrome.runtime.getURL', 'browser.runtime.getURL'].includes(calleePath)) {
          const request = literal(node.arguments[0]);
          if (request !== null) {
            const decoded = (() => { try { return decodeURIComponent(request.split(/[?#]/, 1)[0]); } catch { return null; } })();
            const candidate = decoded === null ? null : path.resolve(extension, decoded.replace(/^\/+/, ''));
            const isDirectoryBase = candidate && (candidate === extension || candidate.startsWith(extension + path.sep)) &&
              fs.existsSync(candidate) && fs.statSync(candidate).isDirectory();
            if (!isDirectoryBase) {
              const target = addRequest(request, extension, normalize(root, file), 'runtime-getURL-alias');
              if (target && !visited.has(target)) queue.push(target);
            }
          } else dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'runtime.getURL', certainty: 'dynamic-runtime-resource-target' });
        }
        if (method === 'register' && /(?:^|\.)userScripts\.register$/.test(calleePath)) {
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'userScripts.register', certainty: 'runtime-registered-user-script' });
          let descriptors = node.arguments[0];
          if (descriptors?.type === 'Identifier') descriptors = literalArrayNodes.get(descriptors.name) || null;
          const entries = descriptors?.type === 'ArrayExpression' ? descriptors.elements : [];
          for (let descriptor of entries) {
            if (descriptor?.type === 'Identifier') descriptor = literalObjects.get(descriptor.name) || descriptor;
            for (const key of ['js', 'css']) {
              const scripts = property(descriptor, key);
              const scriptEntries = scripts?.type === 'Identifier' ? literalArrayNodes.get(scripts.name)?.elements :
                scripts?.type === 'ArrayExpression' ? scripts.elements : [];
              for (let script of scriptEntries || []) {
                if (script?.type === 'Identifier') script = literalObjects.get(script.name) || script;
                const request = literal(property(script, 'file'));
                if (request !== null) {
                  const target = addRequest(request, extension, normalize(root, file), 'runtime-userScripts-' + key);
                  if (target && !visited.has(target) && key === 'js') queue.push(target);
                } else if (literalStringValue(property(script, 'code')) !== null) {
                  dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'userScripts.inline-code', certainty: 'runtime-generated-script-code' });
                }
              }
            }
          }
        }
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
        const key = node.left.computed ? literal(node.left.property) :
          node.left.property.type === 'Identifier' ? node.left.property.name : null;
        if (key === 'src' && node.left.object.type === 'Identifier') {
          const request = literal(node.right);
          const target = request !== null ? addRequest(request, path.dirname(file), normalize(root, file), 'dynamic-script-src') : null;
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'element.src', target: request, certainty: target ? 'resolved-script-src' : 'dynamic-script-src' });
          if (target && !visited.has(target)) queue.push(target);
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = node.callee.computed ? literal(node.callee.property) :
          node.callee.property.type === 'Identifier' ? node.callee.property.name : null;
        if (['write', 'writeln', 'insertAdjacentHTML'].includes(method)) {
          const markup = node.arguments.map(literal).filter(value => value !== null).join(' ');
          const targets = [...markup.matchAll(/<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi)]
            .map(match => match[1] || match[2] || match[3]);
          const isDocumentWrite = ['write', 'writeln'].includes(method) &&
            node.callee.object?.type === 'Identifier' && node.callee.object.name === 'document' &&
            !declarationCounts.has('document');
          if (isDocumentWrite && path.dirname(file) === extension) for (const request of targets) {
            const target = addRequest(request, extension, normalize(root, file), 'document-write-script');
            if (target && !visited.has(target)) queue.push(target);
          }
          dynamicSites.push({
            file: normalize(root, file), line: node.loc.start.line, api: 'dynamic-html-script-insertion',
            targets, certainty: targets.length ? 'static-script-path-with-runtime-base' : 'dynamic-markup-or-script-target'
          });
        }
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression') {
        const key = node.left.computed ? literal(node.left.property) :
          node.left.property.type === 'Identifier' ? node.left.property.name : null;
        if (['innerHTML', 'outerHTML'].includes(key)) {
          const markup = literal(node.right);
          const targets = markup === null ? [] :
            [...markup.matchAll(/<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi)]
              .map(match => match[1] || match[2] || match[3]);
          dynamicSites.push({
            file: normalize(root, file), line: node.loc.start.line, api: 'dynamic-html-property-insertion',
            targets, certainty: targets.length ? 'static-script-path-with-runtime-base' : 'dynamic-markup-or-script-target'
          });
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = node.callee.property.name;
        if (method === 'setAttribute' && node.arguments[0]?.type === 'Literal' && node.arguments[0].value === 'src') {
          const request = literal(node.arguments[1]);
          const target = request !== null ? addRequest(request, path.dirname(file), normalize(root, file), 'dynamic-setAttribute-src') : null;
          dynamicSites.push({ file: normalize(root, file), line: node.loc.start.line, api: 'setAttribute(src)', target: request, certainty: target ? 'resolved-script-src' : 'dynamic-script-src' });
          if (target && !visited.has(target)) queue.push(target);
        }
      }
    });
  }

  const entries = jsFiles.map(file => ({
    file: normalize(root, file),
    roots: roots.get(file) || [],
    dataReferences: packagedDataResources.get(file) || [],
    parseStatus: parsed.has(file) ? 'parsed' : 'unparsed',
    classification: roots.has(file) ? 'statically-rooted-or-imported' :
      packagedDataResources.has(file) ? 'packaged-data-resource' : 'unaccounted-for'
  }));
  return {
    entries, dynamicSites,
    summary: {
      javascriptFiles: jsFiles.length,
      parsedFiles: parsed.size,
      rootedOrImported: entries.filter(item => item.roots.length).length,
      packagedDataResources: entries.filter(item => item.classification === 'packaged-data-resource').length,
      unaccountedFor: entries.filter(item => item.classification === 'unaccounted-for').length,
      dynamicSites: dynamicSites.length
    }
  };
}
function run(root = path.resolve(__dirname, '..')) {
  const result = discover(root);
  console.log('Extension executable-source root coverage (inventory, not dead-code proof)');
  console.log('JavaScript files: ' + result.summary.javascriptFiles);
  console.log('Parsed files: ' + result.summary.parsedFiles);
  console.log('Statically rooted/imported: ' + result.summary.rootedOrImported);
  console.log('Packaged data resources: ' + result.summary.packagedDataResources);
  console.log('Unaccounted for: ' + result.summary.unaccountedFor);
  console.log('Dynamic/uncertain sites: ' + result.summary.dynamicSites);
  for (const item of result.entries) if (item.classification === 'packaged-data-resource') {
    console.log('DATA RESOURCE ' + item.file + ' — fetched as text/parsed data; not an executable root');
  }
  for (const item of result.entries) if (item.classification === 'unaccounted-for') {
    console.log('UNACCOUNTED ' + item.file + ' — requires ownership review; not classified as unused');
  }
  for (const item of result.dynamicSites) {
    console.log('UNCERTAIN ' + item.file + (item.line ? ':' + item.line : '') + ' ' + item.api + ' [' + item.certainty + ']' + (item.target ? ' ' + item.target : ''));
  }
  return result;
}
if (require.main === module) {
  try { run(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '..')); }
  catch (error) { console.error('Executable-source coverage audit failed:', error.stack || error.message); process.exitCode = 1; }
}
module.exports = { discover, run, localPath, parse };
