import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { STORAGE_DIR, STORAGE_PORT } from "./labState.mjs";

const PREFIX = "/storage/v1/object/";

const fileFor = (url) => {
  const key = decodeURIComponent(new URL(url, "http://localhost").pathname.slice(PREFIX.length))
    .replace(/^(public|sign)\//, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(STORAGE_DIR, key);
};

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

async function handle(req, res) {
  if (!req.url.startsWith(PREFIX)) return json(res, 404, { error: "not found" });
  const file = fileFor(req.url);
  if (req.method === "POST" && req.url.startsWith(`${PREFIX}sign/`)) {
    const { pathname } = new URL(req.url, "http://localhost");
    return json(res, 200, { signedURL: `${pathname.replace("/storage/v1", "")}?token=local` });
  }
  if (req.method === "POST" || req.method === "PUT") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    fs.writeFileSync(file, Buffer.concat(chunks));
    fs.writeFileSync(`${file}.type`, req.headers["content-type"] || "application/octet-stream");
    return json(res, 200, { Key: path.basename(file) });
  }
  if (req.method === "DELETE") {
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}.type`, { force: true });
    return json(res, 200, {});
  }
  if (!fs.existsSync(file)) return json(res, 404, { error: "not found" });
  res.writeHead(200, {
    "Content-Type": fs.readFileSync(`${file}.type`, "utf8"),
    "Access-Control-Allow-Origin": "*",
  });
  return fs.createReadStream(file).pipe(res);
}

export function startLocalStorage() {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => json(res, 500, { error: error.message }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(STORAGE_PORT, "127.0.0.1", () => resolve(server));
  });
}
