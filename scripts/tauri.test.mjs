import net from "node:net";
import { expect, it } from "vitest";
import { freePort, withDevUrl } from "./tauri.mjs";

const hold = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
const release = (server) => new Promise((resolve) => server.close(resolve));

it("skips a port another app holds", async () => {
  const start = await freePort(43000);
  const other = await hold(start);
  try {
    expect(await freePort(start)).toBeGreaterThan(start);
  } finally {
    await release(other);
  }
});

it("skips a port whose next one is held, which Vite's hot reload needs", async () => {
  const start = await freePort(43100);
  const other = await hold(start + 1);
  try {
    expect(await freePort(start)).toBeGreaterThan(start + 1);
  } finally {
    await release(other);
  }
});

it("points devUrl at the port, before the arguments for cargo", () => {
  const config = '{"build":{"devUrl":"http://localhost:1500"}}';
  expect(withDevUrl(["android", "dev"], 1500)).toEqual([
    "android",
    "dev",
    "--config",
    config,
  ]);
  expect(withDevUrl(["dev", "--", "--release"], 1500)).toEqual([
    "dev",
    "--config",
    config,
    "--",
    "--release",
  ]);
});
