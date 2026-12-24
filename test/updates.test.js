// Grum Jarvis fork: upstream's automatic update flow is disabled. The pure
// release-matching helpers stay covered; the Updater itself must never reach
// the network or replace this fork.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Updates,
  findUpdate,
  installsItself,
  verifyManifest,
} = require("../app/updates");
const release = (version, ...names) => ({
  tag_name: "v" + version,
  assets: names.map((name) => ({
    name: name.startsWith("latest") ? name : "Opensky-" + version + "-" + name,
    state: "uploaded",
  })),
});
const mac = release("0.10.1", "mac-arm64.zip", "latest-mac.yml");
const manifest = {
  version: "0.10.1",
  files: [
    {
      url: "Opensky-0.10.1-mac-arm64.zip",
      sha512: Buffer.alloc(64).toString("base64"),
    },
  ],
};

test("updates select the newest stable platform and architecture, even for split releases", () => {
  const list = [
    { ...mac, draft: true, tag_name: "v1.0.0" },
    { ...mac, prerelease: true, tag_name: "v2.0.0" },
    release("4.0.0-beta", "mac-arm64.zip"),
    release("0.9.9", "mac-arm64.zip"),
    mac,
    release(
      "0.9.1",
      "win-x64-Setup.exe",
      "latest.yml",
      "linux-x64.AppImage",
      "latest-linux.yml",
    ),
  ];
  const latest = (os, arch = "x64", version = "0.8.3") =>
    findUpdate(list, version, os, arch);
  assert.equal(latest("darwin", "arm64").version, "0.10.1");
  assert.equal(latest("darwin"), undefined);
  assert.equal(latest("darwin", "arm64", "0.10.1"), undefined);
  assert.equal(latest("win32").version, "0.9.1");
  assert.ok(latest("linux").automatic);
  assert.equal(latest("linux", "arm64"), undefined);
  assert.equal(latest("win32", "x64", "1.0.1"), undefined);
  assert.equal(
    findUpdate([release("0.8.8", "linux-x64.tar.gz")], "0.8.0", "linux", "x64")
      .automatic,
    false,
  );
});

test("manifest must match the selected version, filename and SHA-512 format", () => {
  const target = findUpdate([mac], "0.6.1", "darwin", "arm64");
  verifyManifest(manifest, target);
  for (const bad of [
    { version: "1.0.0" },
    { files: [] },
    { files: [{ ...manifest.files[0], sha512: "" }] },
    {
      files: [
        ...manifest.files,
        {
          url: "https://example.org/foo.zip",
          sha512: manifest.files[0].sha512,
        },
      ],
    },
  ])
    assert.throws(() => verifyManifest({ ...manifest, ...bad }, target));
});

test("findUpdate skips malformed releases without aborting the check", () => {
  const found = findUpdate(
    [
      null,
      { tag_name: "v9.0.0" },
      { tag_name: "v9.1.0", assets: null },
      { tag_name: "v9.2.0", assets: [null, { state: "uploaded", name: 123 }] },
      mac,
    ],
    "0.6.2",
    "darwin",
    "arm64",
  );
  assert.equal(found.version, "0.10.1");
});

test("verifyManifest throws a manifest error for non-array or null-entry files", () => {
  const target = findUpdate([mac], "0.6.1", "darwin", "arm64");
  for (const bad of [
    { files: "not-an-array" },
    { files: {} },
    { files: [manifest.files[0], null] },
  ])
    assert.throws(
      () => verifyManifest({ ...manifest, ...bad }, target),
      /manifest does not match/,
    );
});

test("only an installed copy replaces itself", () => {
  const files = new Set([
    "/Programs/Opensky/Uninstall Opensky.exe",
    "/home/sam/Apps",
  ]);
  const installs = (platform, execPath, env = {}) =>
    installsItself({
      platform,
      execPath,
      env,
      exists: (file) => files.has(file.replaceAll("\\", "/")),
      writable: (folder) => files.has(folder),
    });
  const app = "Opensky.app/Contents/MacOS/Opensky";
  assert.ok(installs("darwin", "/Applications/" + app));
  assert.ok(!installs("darwin", "/Volumes/Opensky/" + app));
  assert.ok(!installs("darwin", "/private/var/x/AppTranslocation/1/d/" + app));
  assert.ok(installs("win32", "/Programs/Opensky/Opensky.exe"));
  assert.ok(!installs("win32", "/Downloads/Opensky/Opensky.exe"));
  const image = (folder) =>
    installs("linux", "/tmp/opensky", { APPIMAGE: folder + "/Opensky" });
  assert.ok(image("/home/sam/Apps"));
  assert.ok(!image("/opt"));
  assert.ok(!installs("linux", "/opt/opensky/opensky"));
});

function disabledFixture() {
  const events = [];
  const client = new Updates({
    app: { getVersion: () => "0.9.12", isPackaged: true },
    platform: "win32",
    arch: "x64",
    request: async () => {
      events.push("request");
      throw Error("no network");
    },
    ask: async () => {
      events.push("ask");
      return true;
    },
    shell: { openExternal: async (url) => events.push("open:" + url) },
    engine: () => {
      events.push("engine");
      throw Error("no engine");
    },
    busy: () => false,
    installs: () => true,
    beforeRestart: () => events.push("stop"),
  });
  return { client, events };
}

test("the fork never checks GitHub or installs an update, manual or daily", async () => {
  const { client, events } = disabledFixture();
  client.progress = () => {};
  client.schedule(true);
  assert.equal(client.enabled, false);
  assert.equal(client.launchTimer, undefined);
  assert.equal(client.timer, undefined);
  await client.check(true);
  await client.check(false);
  await client.restart();
  assert.deepEqual(events, []);
  assert.equal(client.offer, null);
  assert.equal(client.ready, undefined);
  assert.equal(client.shouldTell(undefined), false);
  assert.equal(client.canInstall({ automatic: true }), false);
  await assert.rejects(() => client.latest(), /disabled/i);
  await assert.rejects(
    () => client.download({ version: "1.0.0" }),
    /disabled/i,
  );
  assert.equal(client.updater, undefined);
});

test("a source build only opens the fork page", async () => {
  let opened;
  const { client } = disabledFixture();
  client.progress = () => {};
  client.shell = {
    openExternal: async (url) => {
      opened = url;
    },
  };
  client.schedule(true);
  assert.equal(client.enabled, false);
  await client.check();
  await client.page();
  assert.match(opened, /tenhsy-max\/grum-opensky/);
  assert.doesNotMatch(opened, /saadkamal/);
});
