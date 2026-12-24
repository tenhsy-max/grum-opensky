const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  CLOVER_OPENSKY_PATH,
  DEFAULT_MODEL,
  DEFAULTS,
  FREE_PROVIDERS,
  isFreeProvider,
  gatewayBaseUrl,
  gatewayFromEnv,
  applyGrumEnvironment,
  grumConfig,
} = require("../app/grum-defaults");
const {
  reviewLevel,
  askLess,
  modelSettings,
  readKey,
  credentials,
  takeProviderEnvironment,
} = require("../app/providers");
const { languageCode } = require("../app/languages");

test("fork defaults are Korean-first, review everything, no auto listen or updates", () => {
  const config = grumConfig({}, {});
  assert.equal(config.language, "ko");
  assert.equal(languageCode(config.language), "ko");
  assert.equal(config.reviewMode, "all");
  assert.equal(config.autoListen, false);
  assert.equal(config.automaticUpdates, false);
  assert.equal(config.asksLess, true);
  // providers.js agrees with the fork defaults.
  assert.equal(reviewLevel(config), "all");
  assert.equal(askLess(config).reviewMode, "all");
  assert.equal(DEFAULTS.reviewMode, "all");
});

test("an explicit saved choice is never overwritten", () => {
  const saved = {
    language: "en",
    reviewMode: "matters",
    autoListen: true,
    automaticUpdates: true,
    asksLess: false,
    provider: "ollama",
    models: { ollama: "qwen3-vl:2b-instruct" },
  };
  assert.deepEqual(grumConfig(saved, {}), saved);
  const partial = grumConfig({ language: "en" }, {});
  assert.equal(partial.language, "en");
  assert.equal(partial.reviewMode, "all");
  assert.equal(partial.autoListen, false);
});

test("clover gateway URL comes only from the environment and gets /v1/opensky", () => {
  assert.equal(CLOVER_OPENSKY_PATH, "/v1/opensky");
  assert.equal(DEFAULT_MODEL, "grum-opensky");
  assert.equal(gatewayBaseUrl({}), "");
  assert.equal(
    gatewayBaseUrl({ GRUM_CLOVER_ORIGIN: "https://clover.example" }),
    "https://clover.example/v1/opensky",
  );
  assert.equal(
    gatewayBaseUrl({ GRUM_CLOVER_ORIGIN: "https://clover.example/" }),
    "https://clover.example/v1/opensky",
  );
  assert.equal(
    gatewayBaseUrl({
      GRUM_OPENSKY_GATEWAY_URL: "https://clover.example/v1/opensky",
    }),
    "https://clover.example/v1/opensky",
  );
  assert.equal(
    gatewayBaseUrl({
      GRUM_OPENSKY_GATEWAY_URL: "https://gateway.example/custom/root",
    }),
    "https://gateway.example/custom/root",
  );
  // Explicit URL wins over the origin.
  assert.equal(
    gatewayBaseUrl({
      GRUM_OPENSKY_GATEWAY_URL: "https://one.example/v1/opensky",
      GRUM_CLOVER_ORIGIN: "https://two.example",
    }),
    "https://one.example/v1/opensky",
  );
  // Plain http to a public host and garbage are refused by gateway-url rules.
  assert.equal(
    gatewayBaseUrl({ GRUM_CLOVER_ORIGIN: "http://clover.example" }),
    "",
  );
  assert.equal(gatewayBaseUrl({ GRUM_CLOVER_ORIGIN: "not a url" }), "");
  assert.equal(gatewayBaseUrl({ GRUM_CLOVER_ORIGIN: "clover.example" }), "");
  assert.equal(gatewayFromEnv({}), null);
});

test("gateway environment is mirrored without storing secrets", () => {
  const env = {
    GRUM_CLOVER_ORIGIN: "https://clover.example",
    GRUM_OPENSKY_GATEWAY_TOKEN: "glk_test_0123456789abcdef",
  };
  const gateway = gatewayFromEnv(env);
  assert.deepEqual(gateway, {
    baseUrl: "https://clover.example/v1/opensky",
    model: "grum-opensky",
    token: "glk_test_0123456789abcdef",
  });
  assert.equal(applyGrumEnvironment(env).baseUrl, gateway.baseUrl);
  assert.equal(
    env.OPENSKY_CUSTOM_BASE_URL,
    "https://clover.example/v1/opensky",
  );
  assert.equal(env.OPENSKY_CUSTOM_API_KEY, "glk_test_0123456789abcdef");

  // Existing OPENSKY_* variables win; a token is optional.
  const existing = {
    GRUM_CLOVER_ORIGIN: "https://clover.example",
    OPENSKY_CUSTOM_BASE_URL: "https://other.example/v1/opensky",
    OPENSKY_CUSTOM_API_KEY: "keep-me",
  };
  applyGrumEnvironment(existing);
  assert.equal(
    existing.OPENSKY_CUSTOM_BASE_URL,
    "https://other.example/v1/opensky",
  );
  assert.equal(existing.OPENSKY_CUSTOM_API_KEY, "keep-me");

  const keyless = { GRUM_CLOVER_ORIGIN: "https://clover.example" };
  applyGrumEnvironment(keyless);
  assert.equal(
    keyless.OPENSKY_CUSTOM_BASE_URL,
    "https://clover.example/v1/opensky",
  );
  assert.equal(keyless.OPENSKY_CUSTOM_API_KEY, undefined);
  assert.equal(applyGrumEnvironment({}), null);
});

test("a fresh config points the custom provider at clover's free window", () => {
  const env = {
    GRUM_CLOVER_ORIGIN: "https://clover.example",
    GRUM_OPENSKY_GATEWAY_TOKEN: "glk_test_0123456789abcdef",
  };
  const config = grumConfig({}, env);
  assert.equal(config.provider, "custom");
  assert.equal(config.customBaseUrl, "https://clover.example/v1/opensky");
  assert.equal(config.models.custom, "grum-opensky");
  assert.equal(config.gatewayToken, undefined);

  // providers.js reads the key from the environment, bound to this root.
  assert.equal(applyGrumEnvironment(env).baseUrl, config.customBaseUrl);
  const providerEnv = takeProviderEnvironment(env);
  const storage = {
    isEncryptionAvailable: () => false,
    decryptString: () => {
      throw Error("no saved secret expected");
    },
  };
  assert.equal(
    readKey("custom", config, storage, providerEnv),
    "glk_test_0123456789abcdef",
  );
  assert.equal(
    credentials(config, providerEnv).custom.env,
    "OPENSKY_CUSTOM_API_KEY",
  );
  assert.equal(modelSettings(config, providerEnv).custom, "grum-opensky");
  assert.equal(
    modelSettings(config, providerEnv).ollama,
    "qwen3-vl:2b-instruct",
  );

  // An existing provider is left alone.
  const kept = grumConfig({ provider: "ollama" }, env);
  assert.equal(kept.provider, "ollama");
  assert.equal(kept.customBaseUrl, undefined);
});

test("free-only posture lists local and custom providers and ships no secrets", () => {
  assert.deepEqual([...FREE_PROVIDERS], ["custom", "ollama", "here", "studio"]);
  for (const id of ["custom", "ollama", "here", "studio"])
    assert.equal(isFreeProvider(id), true, id);
  for (const id of [
    "openai",
    "google",
    "api",
    "openrouter",
    "deepseek",
    "vercel",
  ])
    assert.equal(isFreeProvider(id), false, id);
  const source = fs.readFileSync(
    path.join(__dirname, "..", "app", "grum-defaults.js"),
    "utf8",
  );
  assert.doesNotMatch(source, /sk-[A-Za-z0-9]{8}|AIza[0-9A-Za-z_-]{10}|glk_/);
  assert.doesNotMatch(source, /https:\/\/[a-z0-9.-]+\.(?:kr|com|net|org)/i);
});
