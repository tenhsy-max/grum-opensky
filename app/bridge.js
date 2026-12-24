// Grum Jarvis fork: local loopback control bridge for the Opensky desktop app.
//
// The bridge only *delivers* a request to the same pipeline the bar uses
// (`ask`) and can press the app's own Stop (`stop`). It never approves a
// click, a key press or a payment: every human-in-the-loop review card stays
// in charge, exactly as before. The bridge binds to a loopback address only,
// requires a Bearer token on every route and has no CORS.
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 17890;
const DEFAULT_TIMEOUT_MS = 120000;
const MAX_TIMEOUT_MS = 120000;
const MIN_TIMEOUT_MS = 50;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_CHARS = 4000;
const MIN_TOKEN_CHARS = 16;

function isLoopbackHost(host) {
  if (typeof host !== "string") return false;
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
  if (h === "localhost" || h === "::1") return true;
  const parts = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return (
    !!parts &&
    parts.slice(1).every((n) => Number(n) <= 255 && String(Number(n)) === n)
  );
}

function resolvePort(value) {
  if (value === undefined || value === null || value === "")
    return DEFAULT_PORT;
  const text = String(value).trim();
  if (!/^\d{1,5}$/.test(text) || Number(text) > 65535)
    throw Error("GRUM_OPENSKY_PORT must be an integer between 0 and 65535.");
  return Number(text);
}

function resolveHost(value) {
  const host =
    String(value ?? "")
      .trim()
      .toLowerCase() || DEFAULT_HOST;
  // localhost is mapped to the IPv4 loopback literal so the listener can not
  // land on another interface through a hosts file or DNS search suffix.
  const bind = host === "localhost" ? DEFAULT_HOST : host;
  if (!isLoopbackHost(bind))
    throw Error(
      "Grum bridge refuses to bind to a non-loopback address: " + host,
    );
  return bind;
}

function resolveToken({ token, env, tokenFile }) {
  const explicit =
    typeof token === "string" && token.trim()
      ? token.trim()
      : typeof env.GRUM_OPENSKY_TOKEN === "string" &&
          env.GRUM_OPENSKY_TOKEN.trim()
        ? env.GRUM_OPENSKY_TOKEN.trim()
        : "";
  if (explicit) {
    if (explicit.length < MIN_TOKEN_CHARS)
      throw Error(
        "GRUM_OPENSKY_TOKEN must be at least " +
          MIN_TOKEN_CHARS +
          " characters. The bridge was not started.",
      );
    return { token: explicit, source: "env" };
  }
  if (!tokenFile) return null;
  try {
    const saved = fs.readFileSync(tokenFile, "utf8").trim();
    if (saved.length >= MIN_TOKEN_CHARS)
      return { token: saved, source: "file" };
  } catch {
    // No token file yet: generate one below.
  }
  const generated = crypto.randomBytes(32).toString("hex");
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  fs.writeFileSync(tokenFile, generated + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(tokenFile, 0o600);
  } catch {
    // Windows has no POSIX mode bits; the file sits in the user's own profile.
  }
  return { token: generated, source: "generated" };
}

function tokenMatches(header, token) {
  if (typeof header !== "string") return false;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return false;
  const given = Buffer.from(match[1], "utf8");
  const expected = Buffer.from(token, "utf8");
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(given, expected);
}

function normalizeTimeout(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(number)));
}

function send(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (status, message) => {
      if (done) return;
      done = true;
      reject(Object.assign(Error(message), { status }));
    };
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(413, "Request body is too large.");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      if (!chunks.length) return resolve({});
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!data || typeof data !== "object" || Array.isArray(data))
          throw Error("not an object");
        resolve(data);
      } catch {
        reject(
          Object.assign(Error("Request body must be a JSON object."), {
            status: 400,
          }),
        );
      }
    });
    req.on("error", () => fail(400, "Could not read the request."));
  });
}

function createBridge({
  ask,
  stop,
  env = process.env,
  host,
  port,
  token,
  tokenFile,
  version = "",
  log = () => {},
} = {}) {
  if (typeof ask !== "function") throw Error("Bridge needs an ask function.");
  if (typeof stop !== "function") throw Error("Bridge needs a stop function.");

  const bindHost = resolveHost(host ?? env.GRUM_OPENSKY_HOST);
  const requestedPort = resolvePort(port ?? env.GRUM_OPENSKY_PORT);
  const auth = resolveToken({ token, env, tokenFile });

  let server = null;
  let current = null;
  let listening = null;

  function allowedHosts() {
    const address = server?.address();
    const boundPort =
      address && typeof address === "object" ? address.port : requestedPort;
    const names =
      bindHost === "::1" ? ["[::1]", "localhost"] : [bindHost, "localhost"];
    return new Set(
      names.map((name) => (boundPort === 80 ? name : name + ":" + boundPort)),
    );
  }

  async function handleAsk(req, res) {
    let body;
    try {
      body = await readJson(req);
    } catch (error) {
      return send(res, error.status || 400, {
        ok: false,
        error: error.status === 413 ? "body_too_large" : "invalid_json_body",
      });
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return send(res, 400, { ok: false, error: "text_required" });
    if (text.length > MAX_TEXT_CHARS)
      return send(res, 400, {
        ok: false,
        error: "text_too_long",
        max: MAX_TEXT_CHARS,
      });
    if (current) return send(res, 409, { ok: false, error: "busy" });

    const timeoutMs = normalizeTimeout(body.timeoutMs);
    const task = {};
    current = task;
    let timer;
    const expiry = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    });
    let outcome;
    try {
      outcome = await Promise.race([
        Promise.resolve()
          .then(() => ask(text, { timeoutMs }))
          .then(
            (result) => ({
              result: result ?? {
                ok: false,
                status: "error",
                message: "The app returned no result.",
              },
            }),
            (error) => ({
              result: {
                ok: false,
                status: "error",
                message: String(error?.message || "The request failed."),
              },
            }),
          ),
        expiry,
      ]);
    } finally {
      clearTimeout(timer);
      if (current === task) current = null;
    }
    if (outcome.timedOut) {
      // Ask the app to stop through its own Stop path. Never approve a step.
      try {
        stop();
      } catch {
        // Stop is best effort; the request already failed with a timeout.
      }
      return send(res, 504, { ok: false, error: "timeout", timeoutMs });
    }
    const result = outcome.result;
    const status =
      typeof result.status === "string"
        ? result.status
        : result.ok
          ? "done"
          : "error";
    const message = result.message == null ? "" : String(result.message);
    if (result.ok) return send(res, 200, { ok: true, status, message });
    if (status === "busy")
      return send(res, 409, { ok: false, error: "busy", status, message });
    // Paused, stopped, missed or a notice: the transport worked and the app
    // reported an outcome that is not a completed task. Nothing is retried
    // and nothing is approved here.
    return send(res, 200, { ok: false, status, message });
  }

  async function handle(req, res) {
    if (!allowedHosts().has(String(req.headers.host || "").toLowerCase()))
      return send(res, 403, { ok: false, error: "forbidden_host" });
    if (!auth)
      return send(res, 401, {
        ok: false,
        error: "bridge_token_not_configured",
      });
    if (!tokenMatches(req.headers.authorization, auth.token))
      return send(res, 401, { ok: false, error: "unauthorized" });
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    if (pathname === "/health") {
      if (req.method !== "GET")
        return send(res, 405, { ok: false, error: "method_not_allowed" });
      return send(res, 200, {
        ok: true,
        fork: "grum-opensky",
        version,
        busy: Boolean(current),
      });
    }
    if (pathname === "/ask") {
      if (req.method !== "POST")
        return send(res, 405, { ok: false, error: "method_not_allowed" });
      return handleAsk(req, res);
    }
    if (pathname === "/stop") {
      if (req.method !== "POST")
        return send(res, 405, { ok: false, error: "method_not_allowed" });
      let stopping = false;
      if (current) {
        try {
          stop();
          stopping = true;
        } catch {
          stopping = false;
        }
      }
      return send(res, 200, { ok: true, stopping });
    }
    return send(res, 404, { ok: false, error: "not_found" });
  }

  function start() {
    if (!auth)
      throw Error(
        "Set GRUM_OPENSKY_TOKEN (at least 16 characters) or a token file before starting the Grum bridge.",
      );
    if (listening) return listening;
    listening = new Promise((resolve, reject) => {
      server = http.createServer((req, res) => {
        handle(req, res).catch(() =>
          send(res, 500, { ok: false, error: "internal_error" }),
        );
      });
      server.on("clientError", (_, socket) => {
        if (socket.writable)
          socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      });
      server.once("error", reject);
      server.listen(requestedPort, bindHost, () => {
        server.removeListener("error", reject);
        const address = server.address();
        const actualPort =
          address && typeof address === "object" ? address.port : requestedPort;
        bridge.port = actualPort;
        log(
          "Grum bridge listening on http://" +
            (bindHost.includes(":") ? "[" + bindHost + "]" : bindHost) +
            ":" +
            actualPort +
            " (token: " +
            auth.source +
            ")",
        );
        resolve({ host: bindHost, port: actualPort });
      });
    });
    return listening;
  }

  function close() {
    return new Promise((resolve) => {
      if (!server) return resolve();
      const closing = server;
      server = null;
      listening = null;
      closing.close(() => resolve());
      closing.closeAllConnections?.();
    });
  }

  const bridge = {
    start,
    close,
    get port() {
      return this._port ?? null;
    },
    set port(value) {
      this._port = value;
    },
    get busy() {
      return Boolean(current);
    },
    get host() {
      return bindHost;
    },
    get tokenSource() {
      return auth ? auth.source : null;
    },
  };
  return bridge;
}

module.exports = {
  createBridge,
  isLoopbackHost,
  resolvePort,
  resolveHost,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  MAX_TEXT_CHARS,
  MAX_BODY_BYTES,
  MIN_TOKEN_CHARS,
};
