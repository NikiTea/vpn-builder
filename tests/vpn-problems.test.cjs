const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./_loadTsModule.cjs');

const {
  AUTO_FIXABLE_PROBLEM_IDS,
  diagnoseVpnProblem,
  getAllVpnProblems,
  isProblemAutoFixable,
} = loadTsModule('src/renderer/src/lib/vpnProblems.ts');

const { explainError } = loadTsModule('src/renderer/src/lib/errorHints.ts');

const BASE_STATE = {
  nodes: [
    ['92.223.84.84', 'NL Amsterdam'],
    ['92.223.124.32', 'DE Frankfurt 2'],
  ],
  selectedNodeTag: 'auto',
};

test('RU and EN problem catalogs stay in exact parity with non-empty fixes', () => {
  const ru = getAllVpnProblems('ru');
  const en = getAllVpnProblems('en');
  assert.equal(ru.length, en.length);
  assert.ok(ru.length >= 21, `expected at least 21 catalog entries, got ${ru.length}`);

  const ruIds = new Set(ru.map((p) => p.id));
  const enIds = new Set(en.map((p) => p.id));
  assert.deepEqual([...ruIds].sort(), [...enIds].sort());

  for (const list of [ru, en]) {
    for (const item of list) {
      assert.ok(item.title.trim().length > 0, `missing title for ${item.id}`);
      assert.ok(item.summary.trim().length > 0, `missing summary for ${item.id}`);
      assert.ok(item.description.trim().length > 0, `missing description for ${item.id}`);
      assert.ok(Array.isArray(item.fixes) && item.fixes.length > 0, `missing fixes for ${item.id}`);
    }
  }
  for (const id of AUTO_FIXABLE_PROBLEM_IDS) {
    assert.ok(ruIds.has(id), `auto-fixable problem ${id} missing from catalog`);
  }
});

test('error matrix: all 22 real-world failure signatures map to exact problem IDs and hints', () => {
  const cases = [
    {
      name: '16KB DPI stall (wsarecv timeout on Gcore IP)',
      input: {
        error: 'Ошибка скачивания 1 МБ: Таймаут сетевого запроса.',
        failedStage: 'download',
        recentLogs: [
          'ERROR[0026] [456476792 19.59s] connection: connection download closed: read tcp 192.168.31.121:55674->92.223.124.32:443: wsarecv: A connection attempt failed because the connected party did not properly respond',
        ],
        state: BASE_STATE,
      },
      expectedId: 'dpi-stall-wsarecv',
      autoFix: true,
      hintSample: 'connection download closed: read tcp 192.168.31.121:55674->92.223.124.32:443: wsarecv: did not properly respond',
      hintMatch: /16 КБ|wsarecv/i,
    },
    {
      name: 'Asymmetric upload block after 1MB download',
      input: {
        error: 'Ошибка отправки 1 МБ: Таймаут сетевого запроса.',
        failedStage: 'upload',
        bytesDownloaded: 1048576,
        bytesUploaded: 0,
        state: BASE_STATE,
      },
      expectedId: 'upload-blocked-asymmetric',
      autoFix: true,
    },
    {
      name: 'Gcore WAAP 403 Forbidden',
      input: {
        error: 'unexpected HTTP response status: 403 Forbidden',
        state: BASE_STATE,
      },
      expectedId: 'gcore-waap-403',
      autoFix: false,
      hintSample: 'outbound/vless[node-1]: unexpected HTTP response status: 403',
      hintMatch: /WAAP/i,
    },
    {
      name: 'Gcore WebSockets disabled (bad handshake)',
      input: {
        error: 'outbound/vless[node-1]: websocket: bad handshake',
        state: BASE_STATE,
      },
      expectedId: 'gcore-websocket-disabled',
      autoFix: false,
      hintSample: 'outbound/vless[node-1]: websocket: bad handshake',
      hintMatch: /WebSockets/i,
    },
    {
      name: 'Gcore 503 Default Vhost',
      input: {
        error: 'unexpected HTTP response status: 503 Default Vhost',
        state: BASE_STATE,
      },
      expectedId: 'gcore-vhost-502-503',
      autoFix: true,
      hintSample: 'unexpected HTTP response status: 503 Default Vhost',
      hintMatch: /Gcore|Host/i,
    },
    {
      name: 'Cloudflare origin 525 SSL handshake failed',
      input: {
        error: 'unexpected HTTP response status: 525',
        state: BASE_STATE,
      },
      expectedId: 'gcore-vhost-502-503',
      autoFix: true,
      hintSample: 'unexpected HTTP response status: 525',
      hintMatch: /Gcore|Cloudflare/i,
    },
    {
      name: 'VLESS EOF / connection reset',
      input: {
        error: 'outbound/vless[node-1]: EOF',
        state: BASE_STATE,
      },
      expectedId: 'vless-eof-reset',
      autoFix: true,
      hintSample: 'outbound/vless[node-1]: EOF',
      hintMatch: /WAAP|Clean IP/i,
    },
    {
      name: 'DoH x509 certificate IP SAN mismatch',
      input: {
        error: 'dns: exchange failed: x509: cannot validate certificate for 1.1.1.1 because it doesn\'t contain any IP SANs',
        state: BASE_STATE,
      },
      expectedId: 'dns-doh-x509',
      autoFix: true,
      hintSample: 'dns: exchange failed: x509: cannot validate certificate for 1.1.1.1',
      hintMatch: /DoH DNS/i,
    },
    {
      name: 'DNS exchange failed without x509',
      input: {
        error: 'dns: exchange failed: i/o timeout',
        state: BASE_STATE,
      },
      expectedId: 'dns-exchange-failed',
      autoFix: true,
      hintSample: 'dns: exchange failed: context deadline exceeded',
      hintMatch: /DNS-запрос/i,
    },
    {
      name: 'TLS handshake failure',
      input: {
        error: 'remote error: tls: handshake failure',
        state: BASE_STATE,
      },
      expectedId: 'tls-handshake-failed',
      autoFix: true,
      hintSample: 'remote error: tls: handshake failure',
      hintMatch: /TLS/i,
    },
    {
      name: 'System clock skew',
      input: {
        error: 'x509: certificate has expired or is not yet valid',
        state: BASE_STATE,
      },
      expectedId: 'system-clock-skew',
      autoFix: false,
    },
    {
      name: 'Worker UUID mismatch (401)',
      input: {
        error: 'HTTP 401 Unauthorized: invalid user',
        state: BASE_STATE,
      },
      expectedId: 'worker-uuid-mismatch',
      autoFix: false,
    },
    {
      name: 'TUN UAC permission denied',
      input: {
        error: 'Для режима TUN требуются права администратора.',
        state: BASE_STATE,
      },
      expectedId: 'tun-permission-denied',
      autoFix: true,
      hintSample: 'elevation required: administrator',
      hintMatch: /TUN|Прокси/i,
    },
    {
      name: 'TUN Wintun adapter failure',
      input: {
        error: 'create tun interface vpnb-tun failed: wintun driver busy',
        state: BASE_STATE,
      },
      expectedId: 'tun-adapter-failed',
      autoFix: true,
      hintSample: 'create tun interface vpnb-tun failed: wintun',
      hintMatch: /Wintun|TUN/i,
    },
    {
      name: 'Kill Switch Windows Firewall failure',
      input: {
        error: 'Не удалось включить системный Kill Switch. Проверьте настройки фаервола.',
        state: BASE_STATE,
      },
      expectedId: 'kill-switch-firewall-failed',
      autoFix: true,
      hintSample: 'Kill Switch: netsh advfirewall failed',
      hintMatch: /Kill Switch/i,
    },
    {
      name: 'Windows Defender / antivirus blocked sing-box.exe',
      input: {
        error: 'spawn sing-box.exe ENOENT: Operation did not complete successfully because the file contains a virus',
        state: BASE_STATE,
      },
      expectedId: 'antivirus-singbox-blocked',
      autoFix: true === false,
      hintSample: 'sing-box.exe contains a virus or potentially unwanted software',
      hintMatch: /Defender|антивирус/i,
    },
    {
      name: 'Local port busy (EADDRINUSE)',
      input: {
        error: 'listen tcp 127.0.0.1:10809: bind: address already in use (EADDRINUSE)',
        state: BASE_STATE,
      },
      expectedId: 'port-busy-conflict',
      autoFix: true,
      hintSample: 'listen tcp 127.0.0.1:10809: EADDRINUSE',
      hintMatch: /порт/i,
    },
    {
      name: 'System proxy conflict',
      input: {
        error: '127.0.0.1:53221 ECONNREFUSED — конфликт системного прокси',
        state: BASE_STATE,
      },
      expectedId: 'system-proxy-conflict',
      autoFix: true,
    },
    {
      name: 'Auto-disconnect on 25s unresponsive nodes is NOT misclassified as system proxy conflict',
      input: {
        error: 'Узлы VPN не отвечают более 25 с — VPN автоматически отключён, чтобы не блокировать интернет.',
        recentLogs: ['Системный прокси включён (127.0.0.1:10809)', 'Системный прокси выключен'],
        state: BASE_STATE,
      },
      expectedId: 'node-unreachable-timeout',
      autoFix: true,
    },
    {
      name: 'Chain proxy unreachable',
      input: {
        error: 'outbound/socks[chain-proxy]: dial tcp 10.0.0.2:1080: i/o timeout',
        state: { ...BASE_STATE, chainProxyUrl: 'socks5://10.0.0.2:1080' },
      },
      expectedId: 'chain-proxy-failed',
      autoFix: true,
    },
    {
      name: 'No Gcore nodes configured',
      input: {
        error: 'Список Gcore IP пуст',
        state: { ...BASE_STATE, nodes: [] },
      },
      expectedId: 'no-nodes-configured',
      autoFix: true,
    },
    {
      name: 'Pinned node dead with other nodes available',
      input: {
        error: 'Нет ответа через туннель',
        state: { ...BASE_STATE, selectedNodeTag: 'node-2' },
      },
      expectedId: 'pinned-node-dead',
      autoFix: true,
    },
    {
      name: 'Offline / no base internet',
      input: {
        error: 'dial tcp 92.223.84.84:443: connect: network is unreachable (ENETUNREACH)',
        state: BASE_STATE,
      },
      expectedId: 'offline-no-internet',
      autoFix: false,
    },
  ];

  for (const tc of cases) {
    const ru = diagnoseVpnProblem({ ...tc.input, locale: 'ru' });
    const en = diagnoseVpnProblem({ ...tc.input, locale: 'en' });
    assert.equal(ru.id, tc.expectedId, `RU mismatch for "${tc.name}": got ${ru.id}`);
    assert.equal(en.id, tc.expectedId, `EN mismatch for "${tc.name}": got ${en.id}`);
    assert.equal(isProblemAutoFixable(ru.id), tc.autoFix, `autoFix mismatch for ${tc.expectedId}`);
    if (tc.hintSample && tc.hintMatch) {
      const hint = explainError(tc.hintSample);
      assert.ok(hint && tc.hintMatch.test(hint), `hint mismatch for "${tc.name}": got "${hint}"`);
    }
  }
});

test('explainError distinguishes local TUN IPv6 reset from external Gcore 16KB DPI stall', () => {
  const localTunHint = explainError(
    'ERROR[0003] [548351991 255ms] connection: connection upload handshake: read payload: read tcp6 [fdfe:dcba:9876:42::1]:61459->[fdfe:dcba:9876:42::2]:10000: wsarecv: An existing connection was forcibly closed by the remote host.'
  );
  assert.ok(localTunHint && /TUN-интерфейс/i.test(localTunHint), `expected TUN hint, got: ${localTunHint}`);

  const externalStallHint = explainError(
    'ERROR[0026] [456476792 19.59s] connection: connection download closed: read tcp 192.168.31.121:55674->92.223.124.32:443: wsarecv: A connection attempt failed'
  );
  assert.ok(externalStallHint && /16 КБ/i.test(externalStallHint), `expected 16KB DPI hint, got: ${externalStallHint}`);
});
