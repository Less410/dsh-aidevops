import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const targetDshVersion = "0.3.0-rc.3";
const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const dshInstallDir = process.env.DSH_INSTALL_DIR;
const appBootEntry = dshInstallDir
  ? join(dirname(dshInstallDir), "dsh-app-boot", "lib", "index.js")
  : undefined;

test("pins the DSH 0.3 runtime range and installed toolchain", () => {
  assert.equal(packageJson.engines.dsh, `^${targetDshVersion}`);
  assert.equal(packageJson.peerDependencies?.["@deepseek-ai/dsh-tools"], `^${targetDshVersion}`);
  assert.equal(packageJson.devDependencies?.["@deepseek-ai/dsh-tools"], targetDshVersion);
});

// DSH 0.3 owns both the manifest gate and defineTool construction. Verify the
// shipped manifest against the actual runtime instead of restating its SemVer rules.
test(
  "plugin manifest passes the installed DSH 0.3 runtime compatibility gate",
  { skip: !dshInstallDir || !appBootEntry || !existsSync(appBootEntry) },
  async () => {
    const { evaluatePluginCompatibility } = await import(pathToFileURL(appBootEntry).href);
    const installedDshVersion = JSON.parse(
      readFileSync(join(dshInstallDir, "package.json"), "utf8"),
    ).version;
    assert.match(installedDshVersion, /^0\.3\./, "expected an installed DSH 0.3 runtime");
    assert.equal(
      evaluatePluginCompatibility(packageJson, {}, installedDshVersion),
      undefined,
      `the manifest rejects the installed DSH ${installedDshVersion}`
    );
  },
);
