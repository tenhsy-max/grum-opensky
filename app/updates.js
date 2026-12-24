const fs = require("node:fs");
const path = require("node:path");
const { translate } = require("./i18n");
// Grum Jarvis fork: this copy never updates itself and never asks upstream
// (saadkamal/opensky) for releases. There is no repository feed, no GitHub
// catalog URL and electron-updater is never loaded. Re-enabling an upstream
// feed would let the app overwrite this fork, so the switch below is fixed.
const updatesDisabled = true;
const forkPage = "https://github.com/tenhsy-max/grum-opensky/releases";
const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
function newer(a, b) {
  const before = b.split(".").map(Number);
  const after = a.split(".").map(Number);
  for (let i = 0; i < 3; i++)
    if (after[i] !== before[i]) return after[i] > before[i];
  return false;
}

// The newest release can target just one OS. Never offer a prerelease,
// downgrade, differently named asset, or a URL supplied by the renderer.
function findUpdate(releases, current, platform, arch) {
  if (!Array.isArray(releases) || !versionPattern.test(current))
    throw Error("Unexpected release data.");
  let best;
  for (const release of releases) {
    if (
      !release ||
      typeof release !== "object" ||
      release.draft ||
      release.prerelease ||
      typeof release.tag_name !== "string" ||
      !release.tag_name.startsWith("v") ||
      !Array.isArray(release.assets)
    )
      continue;
    const version = release.tag_name.slice(1);
    if (
      !versionPattern.test(version) ||
      !newer(version, best?.version ?? current)
    )
      continue;
    const assets = new Set(
      release.assets
        .filter((a) => a?.state === "uploaded" && typeof a.name === "string")
        .map((a) => a.name),
    );
    const target = {
      darwin: ["mac-" + arch + ".zip", "latest-mac.yml"],
      win32: ["win-" + arch + "-Setup.exe", "latest.yml"],
      linux: [
        "linux-" + arch + ".AppImage",
        arch === "x64" ? "latest-linux.yml" : "latest-linux-" + arch + ".yml",
      ],
    }[platform];
    if (!target) continue;
    const prefix = "Opensky-" + version + "-";
    const file = prefix + target[0];
    const manual =
      platform === "linux"
        ? prefix + "linux-" + arch + ".tar.gz"
        : platform === "darwin"
          ? prefix + "mac-" + arch + ".dmg"
          : file;
    if (!assets.has(file) && !assets.has(manual)) continue;
    best = {
      version,
      file,
      automatic: assets.has(file) && assets.has(target[1]),
    };
  }
  return best;
}

function verifyManifest(info, target) {
  if (
    info?.version !== target.version ||
    !Array.isArray(info.files) ||
    !info.files.some((f) => f?.url === target.file) ||
    info.files.some(
      (f) =>
        !f ||
        ![target.file, target.file.replace(/\.zip$/, ".dmg")].includes(f.url) ||
        typeof f.sha512 !== "string" ||
        !/^[a-zA-Z0-9+/]{86}==$/.test(f.sha512),
    )
  )
    throw Error("The update manifest does not match the release.");
}

// Can this copy replace itself? Not from a disk image, an unpacked archive or
// a folder Opensky can’t write to. Those get a link to the new version.
function installsItself({
  platform = process.platform,
  execPath = process.execPath,
  env = process.env,
  exists = fs.existsSync,
  writable = (folder) => {
    try {
      fs.accessSync(folder, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
} = {}) {
  if (platform === "darwin")
    return !/^\/Volumes\/|\/AppTranslocation\//.test(execPath);
  if (platform === "win32")
    return exists(path.join(path.dirname(execPath), "Uninstall Opensky.exe"));
  return !!env.APPIMAGE && writable(path.dirname(env.APPIMAGE));
}

// Grum Jarvis fork: the updater is inert. The class keeps the same surface
// that main.js calls, but it never schedules a timer, contacts GitHub, loads
// electron-updater or replaces the installed app.
class Updates {
  constructor({
    tr = (text, values) => translate("en", text, values),
    app,
    shell,
    installs = installsItself,
    progress = () => {},
  }) {
    Object.assign(this, { tr, app, shell, installs, progress });
    this.offer = null;
    this.ready = undefined;
    this.enabled = false;
    this.current = app.getVersion();
  }
  schedule() {
    this.close();
    this.enabled = false;
  }
  close() {
    clearTimeout(this.launchTimer);
    clearInterval(this.timer);
  }
  shouldTell() {
    return false;
  }
  later() {
    this.offer = null;
  }
  page() {
    return this.shell.openExternal(forkPage);
  }
  async latest() {
    throw Error("Updates are disabled in the Grum Jarvis fork.");
  }
  canInstall() {
    return false;
  }
  // No update check ever runs, neither manual nor daily. Nothing is fetched,
  // downloaded or offered.
  async check() {
    if (updatesDisabled) return this.progress("");
  }
  async restart() {}
  async download() {
    throw Error("Updates are disabled in the Grum Jarvis fork.");
  }
}
module.exports = {
  findUpdate,
  installsItself,
  verifyManifest,
  Updates,
  updatesDisabled,
  forkPage,
};
