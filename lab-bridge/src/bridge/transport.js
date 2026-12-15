import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { connect, createServer } from "node:net";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";

export const SERIAL = "serial";
export const TCP_SERVER = "tcp-server";
export const TCP_CLIENT = "tcp-client";

const SERIAL_SCRIPT = fileURLToPath(new URL("./serial-port.ps1", import.meta.url));
const SERIAL_DEFAULTS = Object.freeze({ openTimeoutMs: 20000, dtr: true, rts: true });
const PARITY = { none: "None", even: "Even", odd: "Odd" };
const STOP_BITS = { 1: "One", 2: "Two" };

export function serialCommand(
  line,
  { listenOnly, serial = SERIAL_DEFAULTS, platform = process.platform },
) {
  if (platform === "win32") {
    const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];
    args.push("-File", SERIAL_SCRIPT, "-Port", line.port, "-Baud", String(line.baud));
    args.push("-DataBits", String(line.dataBits), "-Parity", PARITY[line.parity]);
    args.push("-StopBits", STOP_BITS[line.stopBits]);
    if (listenOnly) args.push("-ListenOnly");
    else {
      if (serial.dtr) args.push("-Dtr");
      if (serial.rts) args.push("-Rts");
    }
    return { command: "powershell.exe", args, announces: true };
  }
  const address = `${line.port},raw,echo=0,b${line.baud}`;
  return {
    command: "socat",
    args: listenOnly ? ["-u", `OPEN:${address},rdonly`, "-"] : ["-", address],
    announces: false,
  };
}

class ChildLine extends Duplex {
  constructor(child) {
    super();
    this.child = child;
    child.stdout.on("data", (chunk) => this.push(chunk));
    child.stdin.on("error", () => this.destroy());
    child.once("exit", () => this.destroy());
  }

  _read() {}

  _write(chunk, _encoding, done) {
    this.child.stdin.write(chunk, done);
  }

  _destroy(error, done) {
    this.child.stdin.end();
    this.child.kill();
    done(error);
  }
}

class ListeningLine extends EventEmitter {
  constructor(child) {
    super();
    this.child = child;
    this.destroyed = false;
    child.stdin.on("error", () => {});
    child.stdout.on("data", (chunk) => this.emit("data", chunk));
    child.once("exit", () => this.destroy());
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.child.stdin.end();
    this.child.kill();
    this.emit("close");
  }
}

function openSerial(line, { listenOnly, serial = SERIAL_DEFAULTS }) {
  const { command, args, announces } = serialCommand(line, { listenOnly, serial });
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let notes = "";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener("exit", onExit);
      if (error) {
        child.kill();
        reject(error);
        return;
      }
      resolve(listenOnly ? new ListeningLine(child) : new ChildLine(child));
    };
    const onExit = () => finish(new Error(notes.trim() || `${line.port} could not be opened`));
    const timer = setTimeout(
      () => finish(announces ? new Error(`${line.port} did not open in time`) : null),
      announces ? serial.openTimeoutMs : 300,
    );
    child.once("error", (error) => finish(error));
    child.once("exit", onExit);
    child.stderr.on("data", (chunk) => {
      notes = (notes + chunk.toString()).slice(-500);
      if (announces && /^READY\s*$/m.test(notes)) finish();
    });
  });
}

function openClient(line) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: line.host, port: Number(line.port) });
    socket.setKeepAlive(true, 30000);
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
  });
}

function openServer(line, onStream) {
  return new Promise((resolve, reject) => {
    const sockets = new Set();
    const server = createServer((socket) => {
      for (const older of sockets) older.destroy();
      sockets.add(socket);
      socket.setKeepAlive(true, 30000);
      socket.once("close", () => sockets.delete(socket));
      socket.on("error", () => socket.destroy());
      onStream(socket);
    });
    server.once("error", reject);
    server.listen({ port: Number(line.port), exclusive: true }, () => {
      resolve({
        server,
        close: () => {
          for (const socket of sockets) socket.destroy();
          server.close();
        },
      });
    });
  });
}

export async function openTransport(line, { listenOnly, serial, onStream }) {
  if (listenOnly && line.transport !== SERIAL) {
    throw new Error("Listen only works on a serial tap, not on a network line");
  }
  if (line.transport === TCP_SERVER) return openServer(line, onStream);
  const stream = await (line.transport === TCP_CLIENT
    ? openClient(line)
    : openSerial(line, { listenOnly, serial }));
  return { stream, close: () => stream.destroy() };
}
