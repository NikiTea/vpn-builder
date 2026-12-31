// Shipped inside the Pages wrapper. The guest route never returns the owner's
// path, UUID, WARP credentials or panel. KV is authoritative for each grant.
export const guestWorkerSource = String.raw`
const __guestSeen = new Map();
// Each isolate owns one monotonically increasing shard per metered key.
// KV is eventually consistent: a concurrent session may overshoot the allowance.
const __meters = new Map();
async function __meter(env, ctx, id, grant) {
  const prefix = "vb-guest-usage-" + id + "-";
  const exhaustedKey = "vb-guest-exhausted-" + id;
  let m = __meters.get(id);
  if (!m) {
    if (__meters.size >= 256) __meters.delete(__meters.keys().next().value);
    m = { key: prefix + crypto.randomUUID(), local: 0, remote: 0, last: 0, pending: false, exhausted: false, marked: false };
    __meters.set(id, m);
  }
  const expiry = () => grant.expiresAt === Number.MAX_SAFE_INTEGER ? {} :
    { expiration: Math.max(Math.ceil(grant.expiresAt / 1000), Math.ceil(Date.now()/1000) + 65) };
  const flushNow = async (markExhausted) => {
    const exp = expiry();
    if (m.local > 0) {
      await env.kv.put(m.key, "1", { ...exp, metadata: { bytes: m.local } });
    }
    if (markExhausted && !m.marked) {
      m.marked = true;
      await env.kv.put(exhaustedKey, "1", exp);
    }
  };
  const trip = () => {
    if (!grant.limit) return;
    m.exhausted = true;
    ctx.waitUntil(flushNow(true).catch(() => { m.marked = false; }));
  };
  const refresh = async () => {
    if (!grant.limit || m.exhausted || Date.now() - m.last < 10000) return;
    let other = 0, cursor;
    do {
      const page = await env.kv.list({ prefix, cursor });
      for (const item of page.keys) {
        if (item.name !== m.key) other += item.metadata.bytes;
      }
      if (!Number.isSafeInteger(other) || (!page.list_complete && !page.cursor)) throw Error("meter");
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    m.remote = other;
    m.last = Date.now();
    if (m.remote + m.local >= grant.limit) trip();
  };
  await refresh();
  const allow = n => !m.exhausted && (!grant.limit || m.remote + m.local + n <= grant.limit);
  const count = n => {
    if (!Number.isSafeInteger(n)) return false;
    if (!allow(n)) {
      trip();
      return false;
    }
    m.local += n;
    if (grant.limit && m.remote + m.local >= grant.limit) trip();
    if (!m.pending) {
      m.pending = true;
      ctx.waitUntil((async () => {
        try {
          let snapshot;
          do {
            if (!m.exhausted) await new Promise(resolve => setTimeout(resolve, 5000));
            snapshot = m.local;
            await env.kv.put(m.key, "1", { ...expiry(), metadata: { bytes: snapshot } });
          } while (m.local !== snapshot && !m.exhausted);
          m.failed = false;
        } catch { m.failed = true; }
        finally { m.pending = false; }
      })());
    }
    return !m.failed || !grant.limit;
  };
  return { count, refresh, full: () => m.exhausted || !allow(1) };
}
async function __guestRequest(request, env, ctx, url, host, nodes, fp) {
  const match = /^[/]guest[/]([A-Za-z0-9_-]{32})[/](sub|ws)$/.exec(url.pathname);
  const deny = (status = 403) => new Response(null, { status, headers: { "cache-control": "no-store" } });
  if (!match || request.method !== "GET") return deny(404);
  const [, id, route] = match;
  const upgrade = (request.headers.get("Upgrade") || "").toLowerCase() === "websocket";
  if ((route === "ws") !== upgrade) return deny(404);
  const key = "vb-guest-key-" + id;
  const read = async () => {
    const value = await env.kv.get(key, "json");
    if (!value) return null;
    if (await env.kv.get("vb-guest-pause-" + id)) return null;
    if (value.limit && await env.kv.get("vb-guest-exhausted-" + id)) return null;
    return value;
  };
  let grant;
  try { grant = await read(); } catch { return deny(503); }
  if (!grant || !Number.isSafeInteger(grant.expiresAt) || Date.now() >= grant.expiresAt ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(grant.uuid)) return deny();
  let meter;
  try {
    if (grant.metered) meter = await __meter(env, ctx, id, grant);
    if (meter?.full()) return deny();
  } catch { return deny(503); }
  if (route === "sub") {
    const list = Array.isArray(nodes) ? nodes.filter(item => Array.isArray(item) && item[0]) : [];
    if (!list.length) return deny(503);
    const path = encodeURIComponent("/guest/" + id + "/ws");
    const links = list.map(([addr, name]) =>
      "vless://" + grant.uuid + "@" + addr + ":443?encryption=none&security=tls&sni=" + host +
      "&fp=" + fp + "&alpn=http%2F1.1&type=ws&host=" + host + "&path=" + path + "#" + encodeURIComponent(name || host)
    );
    const title = String(grant.name || "My Profile").replace(/[\r\n\0]/g, " ").trim().slice(0, 64) || "My Profile";
    const titleB64 = btoa(String.fromCharCode(...new TextEncoder().encode(title)));
    return new Response(btoa(links.join("\n")), { headers: {
      "content-type": "text/plain; charset=utf-8", "cache-control": "private, no-store",
      "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
      "profile-title": "base64:" + titleB64,
      ...(grant.expiresAt === Number.MAX_SAFE_INTEGER ? {} : { "subscription-userinfo": "expire=" + Math.floor(grant.expiresAt / 1000) })
    }});
  }

  // The bearer path selects a grant. Require its VLESS credentials too.
  // Guest clients send their header in the first binary frame. Never pass
  // an untrusted early-data header straight into the owner connection.
  const ownerUrl = new URL("/vl/gcore", url.origin);
  const headers = new Headers(request.headers);
  headers.delete("sec-websocket-protocol");
  const upstream = await Bo.fetch(new Request(ownerUrl, { headers }), env, ctx);
  const peer = upstream.webSocket;
  if (!peer || upstream.status !== 101) return deny(502);
  const [client, server] = Object.values(new WebSocketPair());
  peer.accept();
  server.accept();
  peer.binaryType = server.binaryType = "arraybuffer";
  let authenticated = false;
  let closed = false;
  let timer;
  let deadline;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearTimeout(deadline);
    try { server.close(1000); } catch {}
    try { peer.close(1000); } catch {}
  };
  for (const ws of [server, peer]) {
    ws.addEventListener("close", close);
    ws.addEventListener("error", close);
  }
  const expired = () => closed || Date.now() >= grant.expiresAt;
  // Keep the hard deadline separate from the asynchronous revocation check.
  // Long grants exceed the maximum duration of a single JS timeout.
  const armDeadline = () => {
    if (expired()) return close();
    deadline = setTimeout(armDeadline, Math.min(86400000, grant.expiresAt - Date.now()));
  };
  armDeadline();
  // A connected guest cannot keep a socket alive past the deadline.
  const watch = () => {
    if (expired()) return close();
    timer = setTimeout(async () => {
      if (expired() || !authenticated) return close();
      try {
        const latest = await read();
        if (meter) { await meter.refresh(); if (meter.full()) return close(); }
        if (!latest || latest.uuid !== grant.uuid || latest.expiresAt !== grant.expiresAt) return close();
        watch();
      } catch { close(); }
    }, Math.min(authenticated ? (grant.limit ? 15000 : 60000) : 10000, grant.expiresAt - Date.now()));
  };
  const uuidBytes = value => Uint8Array.from(value.replace(/-/g, "").match(/../g), part => parseInt(part, 16));
  const send = data => {
    if (expired() || typeof data === "string") return close();
    try {
      if (!authenticated) {
        const bytes = new Uint8Array(data);
        const expected = uuidBytes(grant.uuid);
        if (bytes.length < 24 || bytes[0] !== 0 || !expected.every((byte, i) => bytes[1 + i] === byte)) return close();
        bytes.set(uuidBytes(EMBEDED_SETTINGS.vlUUID), 1);
        data = bytes.buffer;
        authenticated = true;
        clearTimeout(timer);
        watch();
      }
      if (meter && !meter.count(data.byteLength)) return close();
      peer.send(data);
    } catch { close(); }
  };
  server.addEventListener("message", event => send(event.data));
  peer.addEventListener("message", event => {
    if (!authenticated || expired()) return close();
    if (meter && !meter.count(event.data.byteLength)) return close();
    try { server.send(event.data); } catch { return close(); }
    if (!grant.activity) return;
    const at = Date.now();
    if (at - (__guestSeen.get(id) || 0) < 60000) return;
    if (__guestSeen.size >= 256) __guestSeen.delete(__guestSeen.keys().next().value);
    __guestSeen.set(id, at);
    // Only the Cloudflare PoP is known behind the CDN. Never store client IP or destinations.
    const edge = /^[A-Z]{3}$/.test(request.cf?.colo || "") ? request.cf.colo : "";
    const ttl = Math.min(86400, Math.floor((grant.expiresAt - at) / 1000));
    if (ttl >= 60) ctx.waitUntil(env.kv.put("vb-guest-seen-" + id, "1",
      { expirationTtl: ttl, metadata: { at, edge } }).catch(() => {}));
  });
  watch();
  const early = request.headers.get("sec-websocket-protocol");
  if (early) {
    try { send(Uint8Array.from(atob(early.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)).buffer); }
    catch { close(); }
  }
  if (closed) return deny();
  return new Response(null, { status: 101, webSocket: client });
}
`;
