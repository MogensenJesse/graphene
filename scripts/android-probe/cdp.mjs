// scripts/android-probe/cdp.mjs
// Runs a JavaScript file in the page of Graphene on an Android device or emulator and prints what its last expression returns, as JSON.
//   adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof com.graphene.app)
//   node scripts/android-probe/cdp.mjs scripts/android-probe/popups.js
// The forward is made again whenever the app starts (the pid changes). Debug builds only: a release WebView cannot be inspected.
import { readFileSync } from "node:fs";

const port = process.env.CDP_PORT ?? "9222";
const file = process.argv[2];
if (!file) {
  console.error("usage: node cdp.mjs <script.js>");
  process.exit(1);
}

const targets = await (await fetch(`http://localhost:${port}/json`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) {
  console.error("no page to inspect: is the app open and the port forwarded?");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) => {
  ws.onopen = resolve;
});
ws.onmessage = (message) => {
  const reply = JSON.parse(message.data);
  if (reply.id !== 1) return;
  ws.close();
  if (reply.result?.exceptionDetails) {
    console.error(JSON.stringify(reply.result.exceptionDetails).slice(0, 600));
    process.exit(1);
  }
  console.log(JSON.stringify(reply.result.result.value, null, 1));
};
ws.send(
  JSON.stringify({
    id: 1,
    method: "Runtime.evaluate",
    params: {
      expression: readFileSync(file, "utf8"),
      returnByValue: true,
      awaitPromise: true,
    },
  }),
);
