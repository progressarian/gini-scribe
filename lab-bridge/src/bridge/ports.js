import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);
const LIST =
  "Get-CimInstance Win32_PnPEntity | Where-Object { $_.Name -match '\\(COM\\d+\\)' } | ForEach-Object { $_.Name }";

export async function listPorts(platform = process.platform) {
  if (platform !== "win32") {
    return readdirSync("/dev")
      .filter((name) => /^tty(USB|ACM)\d+$/.test(name))
      .map((name) => ({ port: `/dev/${name}`, name }));
  }
  const { stdout } = await run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", LIST],
    { windowsHide: true },
  );
  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((name) => ({ port: /\((COM\d+)\)/.exec(name)[1], name: name.trim() }));
}
