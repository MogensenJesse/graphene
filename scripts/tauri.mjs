// Runs the Tauri CLI. For `dev` it first looks for a free port from 1420 up and hands it to Vite (GRAPHENE_DEV_PORT) and to
// Tauri (a --config devUrl), so a second dev server, or another app on 1420, does not stop this one.
// Use `npm run tauri dev` or `npm run tauri:dev`; `npx tauri dev` skips this and needs 1420 to be free.
import { spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

const BASE = 1420;
const CLI = fileURLToPath(
  new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
);

// Any error but "no such address" (a machine without IPv6) counts as taken; Windows answers EACCES for its reserved ranges.
const accepts = (port, host) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (e) =>
      resolve(e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT"),
    );
    server.listen(port, host, () => server.close(() => resolve(true)));
  });

// Vite's `localhost` can be either address, so both must be free.
const isFree = async (port) =>
  (await accepts(port, "127.0.0.1")) && (await accepts(port, "::1"));

/** The first port from `from` up that is free together with the next one (Vite's hot reload port for a phone). */
export async function freePort(from = BASE) {
  for (let port = from; port < 65535; port++) {
    if ((await isFree(port)) && (await isFree(port + 1))) return port;
  }
  throw new Error(`No free port from ${from} up`);
}

/** `args` with Tauri's devUrl on `port`, placed before a `--`, which starts cargo's own arguments. */
export function withDevUrl(args, port) {
  const config = [
    "--config",
    JSON.stringify({ build: { devUrl: `http://localhost:${port}` } }),
  ];
  const at = args.indexOf("--");
  return at < 0
    ? [...args, ...config]
    : [...args.slice(0, at), ...config, ...args.slice(at)];
}

async function main(args) {
  const env = { ...process.env };
  const head = args.includes("--") ? args.slice(0, args.indexOf("--")) : args;
  if (head.includes("dev")) {
    const wanted = Number(env.GRAPHENE_DEV_PORT) || BASE;
    const port = await freePort(wanted);
    if (port !== wanted) console.log(`Port ${wanted} is taken, using ${port}.`);
    env.GRAPHENE_DEV_PORT = String(port);
    args = withDevUrl(args, port);
  }
  spawn(process.execPath, [CLI, ...args], { stdio: "inherit", env }).on(
    "exit",
    (code) => process.exit(code ?? 1),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2));
}
