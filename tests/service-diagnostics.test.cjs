const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function load(name, mocks) {
  const { code } = transformSync(fs.readFileSync(path.join(__dirname, '../src/main/' + name + '.ts'), 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, URLSearchParams, setTimeout, clearTimeout,
    require: id => id in mocks ? mocks[id] : require(id) });
  return module.exports;
}

test('service probes reject geo blocks and redirects, keep proxy authentication on CONNECT, and require both AI providers', async () => {
  const calls = [];
  let status = 403;
  const { probeService } = load('serviceTest', { './netTests': { requestHttps: async options => {
    calls.push(options);
    return { status, body: '{"error":"missing api key"}', bytesRead: 30, elapsedMs: 40 };
  } } });
  const signal = AbortSignal.timeout(1000);
  assert.equal(await probeService(18091, 'node-1', 'secret', 'ai', signal), null);
  status = 302;
  assert.equal(await probeService(18091, 'node-1', 'secret', 'ai', signal), null);
  status = 401;
  assert.equal(await probeService(18091, 'node-1', 'secret', 'ai', signal), 80);
  assert.equal(calls.at(-1).url, 'https://api.anthropic.com/v1/models');
  assert.equal(calls.at(-1).proxyPort, 18091);
  assert.equal(calls.at(-1).proxyAuthorization, 'Basic ' + Buffer.from('node-1:secret').toString('base64'));
});

test('diagnostic DNS failure and private DNS answers stop dependent network probes', async () => {
  let privateAnswer = false;
  const { diagnoseConnectionPath } = load('gcoreTest', {
    'node:dns': { promises: { resolve4: async () => {
      if (!privateAnswer) throw new Error('DNS unavailable');
      return ['127.0.0.1'];
    } } },
    'node:tls': { connect: () => { throw new Error('TLS must not run'); } },
  });
  const state = { gcoreDomain: 'cdn.example.org', nodes: [], securePath: 'abcd1234' };
  for (const blocked of [false, true]) {
    privateAnswer = blocked;
    const steps = await diagnoseConnectionPath(state);
    assert.equal(steps.length, 4);
    assert.equal(steps[0].status, 'fail');
    assert.ok(steps.slice(1).every(step => step.status === 'skip'));
  }
});
