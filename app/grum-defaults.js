// Grum Jarvis fork defaults.
//
// Korean-first, safest review mode, no automatic listening and no automatic
// updates. An explicit choice already saved by the user is never overwritten.
// The only remote connection this fork points at by default is a free gateway
// (clover's /v1/opensky). No key or address is hardcoded here: both come from
// the environment or the app's own Settings screen.
const { normalizeBaseUrl } = require("./gateway-url");

const CLOVER_OPENSKY_PATH = "/v1/opensky";
const DEFAULT_MODEL = "grum-opensky";

const DEFAULTS = Object.freeze({
  language: "ko",
  reviewMode: "all",
  autoListen: false,
  automaticUpdates: false,
});

// Connections that cost nothing per request: the local Ollama/Studio server,
// the app's own local model, or the custom gateway (clover's free window).
// Paid API-key providers stay out of this list.
const FREE_PROVIDERS = Object.freeze(["custom", "ollama", "here", "studio"]);

function isFreeProvider(id) {
  return FREE_PROVIDERS.includes(id);
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Resolve the custom gateway base URL from the environment.
//   GRUM_OPENSKY_GATEWAY_URL  full base URL, e.g. https://clover.example/v1/opensky
//   GRUM_CLOVER_ORIGIN        only the origin; /v1/opensky is appended
// A bare origin given in either variable gets the clover path appended.
function gatewayBaseUrl(env = process.env) {
  const explicit = clean(env.GRUM_OPENSKY_GATEWAY_URL);
  const origin = clean(env.GRUM_CLOVER_ORIGIN);
  let raw = explicit || origin;
  if (!raw) return "";
  if (!/^https?:\/\//i.test(raw)) return "";
  try {
    const url = new URL(raw);
    if (!url.pathname || url.pathname === "/")
      raw = url.origin + CLOVER_OPENSKY_PATH;
  } catch {
    return "";
  }
  try {
    return normalizeBaseUrl(raw);
  } catch {
    return "";
  }
}

function gatewayFromEnv(env = process.env) {
  const baseUrl = gatewayBaseUrl(env);
  if (!baseUrl) return null;
  return {
    baseUrl,
    model: clean(env.GRUM_OPENSKY_MODEL) || DEFAULT_MODEL,
    token: clean(env.GRUM_OPENSKY_GATEWAY_TOKEN),
  };
}

// providers.js reads the custom gateway key from OPENSKY_CUSTOM_BASE_URL and
// OPENSKY_CUSTOM_API_KEY. Mirror the Grum variables into those two names when
// they are not set yet, so the key exists only in the environment.
function applyGrumEnvironment(env = process.env) {
  const gateway = gatewayFromEnv(env);
  if (!gateway) return null;
  if (!clean(env.OPENSKY_CUSTOM_BASE_URL))
    env.OPENSKY_CUSTOM_BASE_URL = gateway.baseUrl;
  if (gateway.token && !clean(env.OPENSKY_CUSTOM_API_KEY))
    env.OPENSKY_CUSTOM_API_KEY = gateway.token;
  return gateway;
}

// Fill in the fork's defaults for anything the saved config does not decide.
function grumConfig(config = {}, env = process.env) {
  const next = { ...config };
  if (next.language === undefined) next.language = DEFAULTS.language;
  if (next.reviewMode === undefined) {
    next.reviewMode = DEFAULTS.reviewMode;
    // Keep the safest mode from the 0.8.0 "asks less" migration, which would
    // otherwise rewrite "all" to "matters" when asksLess is unset.
    if (next.asksLess === undefined) next.asksLess = true;
  }
  if (next.autoListen === undefined) next.autoListen = DEFAULTS.autoListen;
  if (next.automaticUpdates === undefined)
    next.automaticUpdates = DEFAULTS.automaticUpdates;
  const gateway = gatewayFromEnv(env);
  if (gateway && !next.provider) {
    next.provider = "custom";
    next.customBaseUrl = gateway.baseUrl;
    next.models = { ...(next.models || {}), custom: gateway.model };
  }
  return next;
}

module.exports = {
  CLOVER_OPENSKY_PATH,
  DEFAULT_MODEL,
  DEFAULTS,
  FREE_PROVIDERS,
  isFreeProvider,
  gatewayBaseUrl,
  gatewayFromEnv,
  applyGrumEnvironment,
  grumConfig,
};
