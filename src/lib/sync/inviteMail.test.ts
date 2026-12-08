// src/lib/sync/inviteMail.test.ts
// The call to the website's mail function: what it sends, and that no failure of it is a failure of the invitation.
import assert from "node:assert/strict";
import { test } from "vitest";
import { INVITE_MAIL_URL, mailInvitation } from "./inviteMail";
import type { Http } from "./neonAuth";

const token = async () => "tok";

test("the call carries the person's token and the invitation's id, and nothing else", async () => {
  const calls: { url: string; init?: Parameters<Http>[1] }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  };
  assert.equal(await mailInvitation(http, token, "inv-1"), true);
  assert.equal(calls[0].url, INVITE_MAIL_URL);
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(calls[0].init?.headers, {
    Authorization: "Bearer tok",
    "Content-Type": "application/json",
  });
  assert.deepEqual(JSON.parse(calls[0].init?.body ?? ""), { id: "inv-1" });
});

test("a refusal, a function that is not there and a network that is down are all just 'not mailed'", async () => {
  for (const http of [
    (async () => new Response("no", { status: 404 })) as Http,
    (async () => new Response("no", { status: 500 })) as Http,
    (async () => {
      throw new Error("offline");
    }) as Http,
  ])
    assert.equal(await mailInvitation(http, token, "inv-1"), false);
  const noToken = async (): Promise<string> => {
    throw new Error("signed out");
  };
  assert.equal(
    await mailInvitation(
      (async () => new Response(null, { status: 204 })) as Http,
      noToken,
      "inv-1",
    ),
    false,
  );
});
