/**
 * Minimal CommonJS-compatible TypeScript module loader for Node's built-in test runner.
 *
 * Compiles local `.ts` files on the fly with `esbuild` and executes them in an isolated
 * `vm` context so tests can inject dependency mocks (bare specifiers like `electron` or
 * relative paths like `./store`) that transparently apply across decomposed submodules.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const ROOT = path.resolve(__dirname, '..');

const NODE_BUILTINS = {
  'node:child_process': () => require('node:child_process'),
  'node:crypto': () => require('node:crypto'),
  'node:dns': () => require('node:dns'),
  'node:events': () => require('node:events'),
  'node:fs': () => fs,
  'node:http': () => require('node:http'),
  'node:https': () => require('node:https'),
  'node:net': () => require('node:net'),
  'node:os': () => require('node:os'),
  'node:path': () => path,
  'node:tls': () => require('node:tls'),
  'node:util': () => require('node:util'),
};

function canonicalModuleKey(filePath) {
  const ext = path.extname(filePath);
  return ext === '.ts' || ext === '.js' || ext === '.cjs' || ext === '.mjs'
    ? filePath.slice(0, -ext.length)
    : filePath;
}

function resolveLocalTsFile(basePath) {
  const candidates = [`${basePath}.ts`, path.join(basePath, 'index.ts')];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function loadTsModule(
  relPath,
  {
    platform = 'win32',
    env,
    mocks = {},
    globals = {},
    fallbackToNodeRequire = false,
    baseDir = ROOT,
  } = {}
) {
  const entryPath = path.resolve(baseDir, relPath);
  const entryDir = path.dirname(entryPath);

  // Map relative mock specifiers (relative to the entry module) to canonical paths
  // so nested submodules (e.g. src/main/ipc/vpn.ts importing '../store') resolve the same mock.
  const relativeMocks = new Map();
  for (const [specifier, mockExports] of Object.entries(mocks)) {
    if (specifier.startsWith('.')) {
      relativeMocks.set(canonicalModuleKey(path.resolve(entryDir, specifier)), mockExports);
    }
  }

  const fakeProcess = {
    ...process,
    platform,
    argv: [],
    env: env !== undefined ? { ...env } : { ...process.env },
  };

  const moduleCache = new Map();

  function loadFile(filePath) {
    const canonical = path.resolve(filePath);
    if (moduleCache.has(canonical)) return moduleCache.get(canonical).exports;

    const source = fs.readFileSync(canonical, 'utf8');
    const { code } = transformSync(source, {
      loader: 'ts',
      format: 'cjs',
      target: 'node20',
      sourcefile: canonical,
    });

    const mod = { exports: {} };
    moduleCache.set(canonical, mod);
    const dir = path.dirname(canonical);

    const localRequire = (specifier) => {
      if (!specifier.startsWith('.')) {
        if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
        if (Object.hasOwn(NODE_BUILTINS, specifier)) return NODE_BUILTINS[specifier]();
        if (fallbackToNodeRequire) return require(specifier);
        throw new Error(`Missing mock for ${specifier} in ${relPath}`);
      }

      if (canonical === entryPath && Object.hasOwn(mocks, specifier)) {
        return mocks[specifier];
      }
      const targetBase = canonicalModuleKey(path.resolve(dir, specifier));
      if (relativeMocks.has(targetBase)) {
        return relativeMocks.get(targetBase);
      }
      const resolvedFile = resolveLocalTsFile(targetBase);
      if (resolvedFile) return loadFile(resolvedFile);
      if (fallbackToNodeRequire) return require(specifier);
      throw new Error(`Missing mock for ${specifier} in ${path.relative(ROOT, canonical)}`);
    };

    const script = new vm.Script(code, { filename: canonical });
    script.runInNewContext({
      module: mod,
      exports: mod.exports,
      __dirname: dir,
      __filename: canonical,
      require: localRequire,
      process: fakeProcess,
      Buffer,
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      setImmediate,
      clearImmediate,
      console,
      AbortSignal,
      AbortController,
      Uint32Array,
      fetch: global.fetch,
      ...globals,
    });

    return mod.exports;
  }

  return loadFile(entryPath);
}

module.exports = { loadTsModule };
