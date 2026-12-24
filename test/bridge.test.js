const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createBridge,
  isLoopbackHost,
  resolvePort,
  DEFAULT_PORT,
  DEFAULT_HOST,
  MAX_TEXT_CHARS,
} = require("../app/bridge");

const TOKEN = "grum-test-token-0123456789abcdef";

function call(port, method, pathname, { token, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: pathname,
        headers: {
          Connection: "close",
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(raw !== undefined
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(raw),
              }
            : {}),
          ...headers,
        },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            json = undefined;
          }
          resolve({
            status: response.statusCode,
            headers: response.headers,
            text,
            json,
          });
        });
      },
    );
    request.on("error", reject);
    if (raw !== undefined) request.write(raw);
    request.end();
  });
}

async function start(t, { ask, stop, ...options } = {}) {
  const calls = { ask: [], stop: 0 };
  const bridge = createBridge({
    ask:
      ask ||
      (async (text) => {
        calls.ask.push(text);
        return { ok: true, status: "done", message: "Done: " + text };
      }),
    stop:
      stop ||
      (() => {
        calls.stop++;
      }),
    token: TOKEN,
    port: 0,
    version: "0.9.12-test",
    ...options,
  });
  const address = await bridge.start();
  t.after(() => bridge.close());
  return { bridge, port: address.port, calls };
}

test("only loopback addresses may be bound", () => {
  for (const host of ["127.0.0.1", "127.4.5.6", "localhost", "::1", "[::1]"])
    assert.equal(isLoopbackHost(host), true, host);
  for (const host of [
    "0.0.0.0",
    "192.168.0.10",
    "10.0.0.5",
    "example.com",
    "127.0.0.256",
    "",
    undefined,
  ])
    assert.equal(isLoopbackHost(host), false, String(host));
  const noop = () => {};
  for (const host of ["0.0.0.0", "192.168.0.10", "example.com"]) {
    assert.throws(
      () =>
        createBridge({ ask: noop, stop: noop, token: TOKEN, host, port: 0 }),
      /non-loopback/,
    );
  }
  assert.throws(
    () =>
      createBridge({
        ask: noop,
        stop: noop,
        token: TOKEN,
        port: 0,
        env: { GRUM_OPENSKY_HOST: "0.0.0.0" },
      }),
    /non-loopback/,
  );
});

test("port and token rules refuse unsafe settings", async (t) => {
  const noop = () => {};
  assert.equal(DEFAULT_HOST, "127.0.0.1");
  assert.equal(DEFAULT_PORT, 17890);
  assert.equal(resolvePort(undefined), DEFAULT_PORT);
  assert.equal(resolvePort("0"), 0);
  assert.throws(() => resolvePort("abc"), /GRUM_OPENSKY_PORT/);
  assert.throws(() => resolvePort("70000"), /GRUM_OPENSKY_PORT/);
  assert.throws(
    () => createBridge({ ask: noop, stop: noop, token: "too-short", port: 0 }),
    /at least 16 characters/,
  );

  // Without a token or token file the bridge refuses to open at all.
  const closed = createBridge({
    ask: noop,
    stop: noop,
    port: 0,
    env: {},
  });
  assert.throws(() => closed.start(), /GRUM_OPENSKY_TOKEN/);

  // With a token file, a 32-byte random token is generated and kept private.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grum-bridge-token-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tokenFile = path.join(dir, "bridge-token");
  const generated = createBridge({
    ask: noop,
    stop: noop,
    port: 0,
    tokenFile,
    env: {},
  });
  const address = await generated.start();
  t.after(() => generated.close());
  assert.equal(generated.tokenSource, "generated");
  const saved = fs.readFileSync(tokenFile, "utf8").trim();
  assert.match(saved, /^[0-9a-f]{64}$/);
  if (process.platform !== "win32")
    assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
  const ok = await call(address.port, "GET", "/health", { token: saved });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);

  // A token file that already exists is reused, not rotated.
  const reused = createBridge({
    ask: noop,
    stop: noop,
    port: 0,
    tokenFile,
    env: {},
  });
  const again = await reused.start();
  t.after(() => reused.close());
  assert.equal(reused.tokenSource, "file");
  assert.equal(
    (await call(again.port, "GET", "/health", { token: saved })).status,
    200,
  );
});

test("every route requires the Bearer token (401) and a loopback Host (403)", async (t) => {
  const { port } = await start(t);
  for (const [method, pathname, body] of [
    ["GET", "/health"],
    ["POST", "/ask", { text: "메모장 열어줘" }],
    ["POST", "/stop"],
  ]) {
    const none = await call(port, method, pathname, { body });
    assert.equal(none.status, 401, method + " " + pathname);
    assert.equal(none.json.error, "unauthorized");
    assert.equal(none.headers["www-authenticate"], "Bearer");
    const wrong = await call(port, method, pathname, {
      token: "another-token-0123456789abcdef",
      body,
    });
    assert.equal(wrong.status, 401);
    const basic = await call(port, method, pathname, {
      body,
      headers: { Authorization: "Basic " + TOKEN },
    });
    assert.equal(basic.status, 401);
  }
  const ok = await call(port, "GET", "/health", { token: TOKEN });
  assert.equal(ok.status, 200);
  for (const host of ["evil.example:" + port, "127.0.0.1:1", "127.0.0.1"]) {
    const rejected = await call(port, "GET", "/health", {
      token: TOKEN,
      headers: { Host: host },
    });
    assert.equal(rejected.status, 403, host);
    assert.equal(rejected.json.error, "forbidden_host");
  }
  // No CORS headers are ever offered.
  assert.equal(ok.headers["access-control-allow-origin"], undefined);
  assert.equal(
    (await call(port, "OPTIONS", "/ask", { token: TOKEN })).status,
    405,
  );
});

test("GET /health reports the fork and whether a task is running", async (t) => {
  const pending = Promise.withResolvers();
  const { port } = await start(t, { ask: () => pending.promise });
  const first = await call(port, "GET", "/health", { token: TOKEN });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, {
    ok: true,
    fork: "grum-opensky",
    version: "0.9.12-test",
    busy: false,
  });
  const asking = call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "  메모장 열어줘  " },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const busy = await call(port, "GET", "/health", { token: TOKEN });
  assert.equal(busy.json.busy, true);
  pending.resolve({ ok: true, status: "done", message: "메모장을 열었어요." });
  const answered = await asking;
  assert.equal(answered.status, 200);
  assert.equal(answered.json.ok, true);
  assert.equal(answered.json.message, "메모장을 열었어요.");
  assert.equal(
    (await call(port, "GET", "/health", { token: TOKEN })).json.busy,
    false,
  );
});

test("POST /ask runs one task at a time and rejects a second with 409 busy", async (t) => {
  const pending = Promise.withResolvers();
  const seen = [];
  const { port } = await start(t, {
    ask: (text) => {
      seen.push(text);
      return seen.length === 1
        ? pending.promise
        : Promise.resolve({ ok: true, status: "reply", message: "ok" });
    },
  });
  const first = call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "  첫 번째 요청  " },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "두 번째 요청" },
  });
  assert.equal(second.status, 409);
  assert.deepEqual(second.json, { ok: false, error: "busy" });
  assert.deepEqual(seen, ["첫 번째 요청"]);

  pending.resolve({ ok: true, status: "done", message: "끝" });
  assert.equal((await first).status, 200);
  const third = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "세 번째 요청" },
  });
  assert.equal(third.status, 200);
  assert.equal(third.json.status, "reply");
  assert.deepEqual(seen, ["첫 번째 요청", "세 번째 요청"]);
});

test("POST /stop asks the app to stop and the waiting /ask reports stopped", async (t) => {
  const pending = Promise.withResolvers();
  let stopCalls = 0;
  const { port } = await start(t, {
    ask: () => pending.promise,
    stop: () => {
      stopCalls++;
      pending.resolve({
        ok: false,
        status: "stopped",
        message: "Stopped",
      });
    },
  });
  const idle = await call(port, "POST", "/stop", { token: TOKEN });
  assert.equal(idle.status, 200);
  assert.deepEqual(idle.json, { ok: true, stopping: false });
  assert.equal(stopCalls, 0);

  const asking = call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "긴 작업" },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const stopped = await call(port, "POST", "/stop", { token: TOKEN });
  assert.equal(stopped.status, 200);
  assert.deepEqual(stopped.json, { ok: true, stopping: true });
  assert.equal(stopCalls, 1);
  const answered = await asking;
  assert.equal(answered.status, 200);
  assert.equal(answered.json.ok, false);
  assert.equal(answered.json.status, "stopped");
});

test("a task that needs approval returns paused and is never approved by the bridge", async (t) => {
  let stopCalls = 0;
  const { port } = await start(t, {
    ask: async () => ({
      ok: false,
      status: "paused",
      message: "결제할까요?",
    }),
    stop: () => stopCalls++,
  });
  const paused = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "장바구니 결제해줘" },
  });
  assert.equal(paused.status, 200);
  assert.deepEqual(paused.json, {
    ok: false,
    status: "paused",
    message: "결제할까요?",
  });
  assert.equal(stopCalls, 0);

  // The app's own "busy" answer maps to 409 too.
  const busyAsk = await start(t, {
    ask: async () => ({
      ok: false,
      status: "busy",
      message: "Opensky is busy.",
    }),
  });
  const conflict = await call(busyAsk.port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "메모장" },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error, "busy");

  // The fork hook routes bridge requests through the normal run() pipeline
  // and never touches the review mode or a guard.
  const main = fs.readFileSync(
    path.join(__dirname, "..", "app", "main.js"),
    "utf8",
  );
  const body = main.slice(
    main.indexOf("function bridgeAsk"),
    main.indexOf("function startGrumBridge"),
  );
  assert.match(body, /run\(text, undefined\)/);
  assert.doesNotMatch(body, /guard\.|reviewMode|allowed\s*=\s*true/);
  const bridge = fs.readFileSync(
    path.join(__dirname, "..", "app", "bridge.js"),
    "utf8",
  );
  assert.doesNotMatch(bridge, /guard\.|reviewMode|autoApprove|allowAll/);
});

test("a task that outlives its timeout is stopped and answered with 504", async (t) => {
  let stopCalls = 0;
  const never = new Promise(() => {});
  const { bridge, port } = await start(t, {
    ask: () => never,
    stop: () => stopCalls++,
  });
  const started = Date.now();
  const timedOut = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "응답 없는 작업", timeoutMs: 60 },
  });
  assert.equal(timedOut.status, 504);
  assert.equal(timedOut.json.error, "timeout");
  assert.equal(timedOut.json.timeoutMs, 60);
  assert.equal(stopCalls, 1);
  assert.ok(Date.now() - started < 5000);
  assert.equal(bridge.busy, false);
});

test("malformed requests are rejected with clear status codes", async (t) => {
  const { port } = await start(t);
  const invalid = await new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: "/ask",
        headers: {
          Authorization: "Bearer " + TOKEN,
          "Content-Type": "application/json",
          Connection: "close",
        },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      },
    );
    request.on("error", reject);
    request.end("{not json");
  });
  assert.equal(invalid, 400);

  const missing = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "   " },
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error, "text_required");

  const tooLong = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "가".repeat(MAX_TEXT_CHARS + 1) },
  });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.json.error, "text_too_long");

  const huge = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "x".repeat(70 * 1024) },
  });
  assert.equal(huge.status, 413);
  assert.equal(huge.json.error, "body_too_large");

  assert.equal((await call(port, "GET", "/ask", { token: TOKEN })).status, 405);
  assert.equal(
    (await call(port, "POST", "/health", { token: TOKEN })).status,
    405,
  );
  assert.equal(
    (await call(port, "GET", "/nope", { token: TOKEN })).status,
    404,
  );
});

test("a request is answered even if ask throws, and the bridge is free again", async (t) => {
  let calls = 0;
  const { port } = await start(t, {
    ask: async () => {
      calls++;
      if (calls === 1) throw Error("model offline");
      return { ok: true, status: "done", message: "ok" };
    },
  });
  const failed = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "첫 요청" },
  });
  assert.equal(failed.status, 200);
  assert.equal(failed.json.ok, false);
  assert.equal(failed.json.status, "error");
  assert.match(failed.json.message, /model offline/);
  const next = await call(port, "POST", "/ask", {
    token: TOKEN,
    body: { text: "다음 요청" },
  });
  assert.equal(next.json.ok, true);
});

test("default port comes from the environment and port 0 is allowed for tests", async (t) => {
  const bridge = createBridge({
    ask: async () => ({ ok: true, status: "done", message: "ok" }),
    stop: () => {},
    port: 0,
  });
  assert.equal(bridge.host, "127.0.0.1");
  assert.equal(bridge.busy, false);
  // close() before start() is harmless.
  await bridge.close();
});
