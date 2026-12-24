const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Updates, updatesDisabled, forkPage } = require("../app/updates");

const root = path.join(__dirname, "..");

function updaterFixture(overrides = {}) {
  const events = [];
  const client = new Updates({
    app: { getVersion: () => "0.9.12", isPackaged: true },
    platform: "win32",
    arch: "x64",
    request: async () => {
      events.push("request");
      throw Error("Upstream must never be contacted");
    },
    ask: async () => {
      events.push("ask");
      return true;
    },
    shell: {
      openExternal: async (url) => {
        events.push("open:" + url);
      },
    },
    engine: () => {
      events.push("engine");
      throw Error("electron-updater must never be loaded");
    },
    busy: () => false,
    installs: () => true,
    beforeRestart: () => events.push("stop"),
    ...overrides,
  });
  return { client, events };
}

test("the fork flags updates as disabled and points at the fork page only", () => {
  assert.equal(updatesDisabled, true);
  assert.match(forkPage, /github\.com\/tenhsy-max\/grum-opensky/);
});

test("the updater never schedules, fetches, downloads or restarts itself", async () => {
  const { client, events } = updaterFixture();
  client.schedule(true);
  assert.equal(client.enabled, false);
  assert.equal(client.launchTimer, undefined);
  assert.equal(client.timer, undefined);
  assert.equal(client.shouldTell(undefined), false);
  assert.equal(client.shouldTell(true), false);

  const progressed = [];
  client.progress = (text) => progressed.push(text);
  await client.check(true);
  await client.check(false);
  assert.deepEqual(progressed, ["", ""]);
  assert.equal(client.offer, null);
  assert.equal(client.ready, undefined);
  assert.equal(client.canInstall({ automatic: true }), false);

  await assert.rejects(() => client.latest(), /Updates are disabled/);
  await assert.rejects(
    () => client.download({ version: "9.9.9" }),
    /Updates are disabled/,
  );
  await client.restart();
  await client.page();
  assert.deepEqual(events, ["open:" + forkPage]);
  assert.equal(client.updater, undefined);
});

test("Check now on a packaged copy cannot open a release dialog or feed", async () => {
  const { client, events } = updaterFixture();
  client.progress = () => {};
  await client.check();
  assert.deepEqual(events, []);
  assert.equal(client.offer, null);
  assert.equal(client.ready, undefined);
  // The updater engine factory is never called even if a download is forced.
  await assert.rejects(() => client.download(), /Updates are disabled/);
  assert.deepEqual(events, []);
});

test("the upstream repository and GitHub API are gone from the updater source", () => {
  const source = fs.readFileSync(path.join(root, "app", "updates.js"), "utf8");
  assert.doesNotMatch(source, /api\.github\.com/);
  assert.doesNotMatch(source, /releases\/download/);
  assert.doesNotMatch(source, /require\(["']electron-updater["']\)/);
  assert.doesNotMatch(
    source,
    /saadkamal\/opensky\/(releases|releases\/latest)/,
  );
  assert.match(source, /const updatesDisabled = true;/);
});

test("package.json renames the fork and drops the upstream publish feed", () => {
  const pkg = require("../package.json");
  assert.equal(pkg.name, "grum-opensky");
  assert.equal(pkg.productName, "Grum Opensky");
  assert.equal(pkg.build.appId, "app.grum.opensky");
  assert.equal("publish" in pkg.build, false);
  assert.equal(
    pkg.build.artifactName,
    "GrumOpensky-${version}-${os}-${arch}.${ext}",
  );
  assert.equal(
    pkg.build.nsis.artifactName,
    "GrumOpensky-${version}-win-${arch}-Setup.exe",
  );
  assert.match(pkg.scripts.dist, /--publish never/);
  assert.ok(pkg.build.extraResources.includes("LICENSE"));
  assert.ok(pkg.build.extraResources.includes("NOTICE"));
  const buildText = JSON.stringify(pkg.build);
  assert.doesNotMatch(buildText, /saadkamal|Monstar Lab/);
  assert.match(pkg.repository.url, /tenhsy-max\/grum-opensky/);
  assert.match(pkg.homepage, /tenhsy-max\/grum-opensky/);
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.author, "Saad Kamal and Opensky contributors");
  const lock = require("../package-lock.json");
  assert.equal(lock.name, "grum-opensky");
  assert.equal(lock.packages[""].name, "grum-opensky");
});

test("the MIT license is preserved verbatim with NOTICE and fork docs", () => {
  const license = fs.readFileSync(path.join(root, "LICENSE"));
  const digest = createHash("sha256").update(license).digest("hex");
  assert.equal(
    digest,
    "0e9f947fde9cfce1a29b679842c7ae8d57f905a95d367957209f173ef9a37814",
  );
  assert.match(license.toString("utf8"), /MIT License/);
  assert.match(
    license.toString("utf8"),
    /Copyright \(c\) 2026 Saad Kamal and Opensky contributors/,
  );
  const notice = fs.readFileSync(path.join(root, "NOTICE"), "utf8");
  assert.match(notice, /MIT License/);
  assert.match(notice, /saadkamal\/opensky/);
  assert.match(notice, /tenhsy-max\/grum-opensky/);
  const readme = fs.readFileSync(path.join(root, "README-GRUM.md"), "utf8");
  assert.match(readme, /app\/bridge\.js/);
  assert.match(readme, /GRUM_OPENSKY_TOKEN/);
  assert.match(readme, /npm run dist/);
  assert.match(readme, /tenhsy-max\/grum-opensky/);
  const upstream = fs.readFileSync(path.join(root, "README.md"), "utf8");
  assert.match(upstream, /Grum Jarvis fork/);
  assert.match(upstream, /README-GRUM\.md/);
});

test("main.js starts the bridge and applies fork defaults without touching guards", () => {
  const main = fs.readFileSync(path.join(root, "app", "main.js"), "utf8");
  assert.match(main, /require\("\.\/bridge"\)/);
  assert.match(main, /require\("\.\/grum-defaults"\)/);
  assert.match(main, /applyGrumEnvironment\(process\.env\)/);
  assert.match(main, /config = grumConfig\(config, process\.env\)/);
  assert.match(main, /startGrumBridge\(\)/);
  assert.match(main, /bridge\?\.close\(\)/);
  assert.match(main, /bridgeReply\(bridgeEnd\(kind, data\)\)/);
  assert.match(main, /bridgeReply\(\{ ok: false, status: "stopped"/);
});
