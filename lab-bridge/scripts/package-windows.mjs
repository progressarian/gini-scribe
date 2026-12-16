import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const NODE_VERSION = "v24.18.0";
const NODE_SHA256 = "9a4eb5f1c29c6a2e93852ead46b999e284a6a5ca8bab4d4e241d587d025a52de";
const NODE_URL = `https://nodejs.org/dist/${NODE_VERSION}/win-x64/node.exe`;

const FRAMEWORK = "microsoft.netframework.referenceassemblies.net462";
const FRAMEWORK_SHA256 = "ee692a845743500910855d4c330ca6e9ef87c16e16f740e4474d187185d66e21";
const FRAMEWORK_URL = `https://api.nuget.org/v3-flatcontainer/${FRAMEWORK}/1.0.3/${FRAMEWORK}.1.0.3.nupkg`;
const IMAGE = "gini-lab-bridge-build";

const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const name = `gini-lab-bridge-${version}-windows`;
const dist = join(root, "dist");
const stage = join(dist, name);
const cached = join(dist, `node-${NODE_VERSION}.exe`);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

mkdirSync(dist, { recursive: true });
async function download(path, url, checksum) {
  if (!existsSync(path)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} could not be downloaded: ${response.status}`);
    writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  }
  if (sha256(readFileSync(path)) === checksum) return;
  rmSync(path);
  throw new Error(`${url} does not match its expected checksum`);
}
const frameworkPackage = join(dist, "netframework-4.6.2.nupkg");
await download(cached, NODE_URL, NODE_SHA256);
await download(frameworkPackage, FRAMEWORK_URL, FRAMEWORK_SHA256);

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, "node"), { recursive: true });
cpSync(cached, join(stage, "node", "node.exe"));
cpSync(join(root, "package.json"), join(stage, "package.json"));
for (const folder of ["astm", "bridge", "drivers", "host"]) {
  cpSync(join(root, "src", folder), join(stage, "src", folder), { recursive: true });
}
cpSync(join(root, "..", "public", "brand", "logo-light.png"), join(dist, "logo.png"));
const service = readFileSync(join(root, "windows", "service.ps1"), "utf8");
writeFileSync(join(stage, "service.ps1"), service.replace(/\r?\n/g, "\r\n"));

const docker = (...args) =>
  execFileSync("docker", args, { stdio: ["ignore", "ignore", "inherit"] });
docker("build", "-q", "-t", IMAGE, join(root, "windows"));
const build = (...command) =>
  docker(
    "run",
    "--rm",
    "--network=none",
    `--user=${process.getuid()}:${process.getgid()}`,
    "-v",
    `${join(root, "windows")}:/windows:ro`,
    "-v",
    `${dist}:/dist`,
    IMAGE,
    ...command,
  );

const assemblies = [
  "mscorlib",
  "System",
  "System.Windows.Forms",
  "System.Drawing",
  "System.Web.Extensions",
  "System.Core",
];
const framework = join(dist, "framework");
rmSync(framework, { recursive: true, force: true });
execFileSync("unzip", [
  "-qjo",
  frameworkPackage,
  ...assemblies.map((assembly) => `build/.NETFramework/v4.6.2/${assembly}.dll`),
  "-d",
  framework,
]);

build(
  "convert",
  "-background",
  "none",
  "/windows/app.svg",
  "-define",
  "icon:auto-resize=256,48,32,16",
  `/dist/${name}/app.ico`,
);
build(
  "mcs",
  "-nostdlib",
  "-noconfig",
  "-target:winexe",
  "-platform:x64",
  "-optimize+",
  "-warnaserror+",
  ...assemblies.map((assembly) => `-r:/dist/framework/${assembly}.dll`),
  `-win32icon:/dist/${name}/app.ico`,
  "-resource:/dist/logo.png,logo.png",
  `-out:/dist/${name}/GiniLabBridge.exe`,
  "/windows/GiniLabBridge.cs",
  "/windows/Theme.cs",
  "/windows/Pages.cs",
);
const setup = `GiniLabBridge-Setup-${version}.exe`;
rmSync(join(dist, setup), { force: true });
build(
  "makensis",
  "-V2",
  "-WX",
  `-DVERSION=${version}`,
  `-DSTAGE=/dist/${name}`,
  `-DOUTPUT=/dist/${setup}`,
  "/windows/installer.nsi",
);
console.log(`${join(dist, setup)}\nsha256 ${sha256(readFileSync(join(dist, setup)))}`);
