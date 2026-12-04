// src/lib/sync/neonClient.test.ts
// The sign-in client and the server wrapper over a scripted `fetch`: no network.
import assert from "node:assert/strict";
import { test } from "vitest";
import { ApiError, createApi } from "./neonApi";
import {
  AUTH_URL,
  AuthError,
  cookieFrom,
  deviceName,
  type Http,
  jwtExpiry,
  listDevices,
  type Session,
  SessionExpired,
  sendCode,
  signOutOthers,
  tokenSource,
  verifyCode,
  withTimeout,
} from "./neonAuth";

const COOKIE = "__Secure-neon-auth.session_token";
const reply = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  new Response(
    status === 204
      ? null // a 204 has no body
      : typeof body === "string"
        ? body
        : JSON.stringify(body),
    { status, headers },
  );

const jwt = (expSec: number) =>
  `h.${Buffer.from(JSON.stringify({ exp: expSec })).toString("base64url")}.s`;

/** A fetch that answers from a script, in order, and keeps what it was asked. */
function scripted(...answers: (Response | Error)[]) {
  const calls: { url: string; init?: Parameters<Http>[1] }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected call to ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { http, calls };
}

test("the session cookie is found in the Set-Cookie header, however it is joined", () => {
  const value = "abc.def%2Bxyz%3D";
  assert.equal(
    cookieFrom(
      reply("", 200, {
        "set-cookie": `${COOKIE}=${value}; Max-Age=604800; Path=/; HttpOnly; Secure`,
      }),
    ),
    `${COOKIE}=${value}`,
  );
  assert.equal(
    cookieFrom(reply("", 200, { "set-cookie": "other=1; Path=/" })),
    null,
  );
  assert.equal(cookieFrom(reply("")), null);
});

test("a JWT's expiry is read, and a bad one has none", () => {
  assert.equal(jwtExpiry(jwt(1000)), 1_000_000);
  assert.equal(jwtExpiry("nonsense"), 0);
});

test("sending a code, and what a refusal says", async () => {
  const ok = scripted(reply({ success: true }));
  await sendCode(ok.http, "a@b.c");
  assert.equal(ok.calls[0].url, `${AUTH_URL}/email-otp/send-verification-otp`);
  assert.deepEqual(JSON.parse(ok.calls[0].init?.body ?? ""), {
    email: "a@b.c",
    type: "sign-in",
  });
  await assert.rejects(
    sendCode(scripted(reply({}, 429)).http, "a@b.c"),
    /Too many tries/,
  );
  await assert.rejects(
    sendCode(scripted(reply({ message: "Invalid email" }, 400)).http, "x"),
    /Invalid email/,
  );
});

test("signing in gives the cookie and who it is for; a wrong code is said plainly", async () => {
  const good = scripted(
    reply({ token: "t", user: { id: "u1", email: "a@b.c" } }, 200, {
      "set-cookie": `${COOKIE}=v1; Path=/`,
    }),
  );
  assert.deepEqual(await verifyCode(good.http, "a@b.c", " 123456 "), {
    cookie: `${COOKIE}=v1`,
    userId: "u1",
    email: "a@b.c",
  });
  assert.equal(JSON.parse(good.calls[0].init?.body ?? "").otp, "123456");
  await assert.rejects(
    verifyCode(
      scripted(reply({ message: "Invalid OTP" }, 400)).http,
      "a@b.c",
      "000000",
    ),
    /wrong or has expired/,
  );
  // a 200 without a cookie is not a sign-in
  await assert.rejects(
    verifyCode(scripted(reply({ user: { id: "u1" } })).http, "a@b.c", "1"),
    AuthError,
  );
});

const session: Session = {
  cookie: `${COOKIE}=v1`,
  userId: "u1",
  email: "a@b.c",
};

test("the token is kept until a minute before it ends, then bought again with the cookie", async () => {
  let clock = 1_000_000;
  const s = scripted(
    reply({ token: jwt(1_000_000 / 1000 + 900) }),
    reply({ token: jwt(1_000_000 / 1000 + 1800) }),
  );
  const src = tokenSource(
    s.http,
    () => session,
    () => {},
    () => clock,
  );
  const first = await src.token();
  assert.equal(await src.token(), first); // cached
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].init?.headers?.Cookie, session.cookie);
  clock += 850_000; // 50 s left
  assert.notEqual(await src.token(), first);
  assert.equal(s.calls.length, 2);
});

test("two calls at once share one request, and forget drops the token", async () => {
  const s = scripted(
    reply({ token: jwt(9_999_999_999) }),
    reply({ token: jwt(9_999_999_998) }),
  );
  const src = tokenSource(
    s.http,
    () => session,
    () => {},
  );
  const [a, b] = await Promise.all([src.token(), src.token()]);
  assert.equal(a, b);
  assert.equal(s.calls.length, 1);
  src.forget();
  assert.notEqual(await src.token(), a);
});

test("a renewed cookie is kept; a cookie the server refuses ends the session", async () => {
  let kept: Session | null = session;
  const s = scripted(
    reply({ token: jwt(9_999_999_999) }, 200, {
      "set-cookie": `${COOKIE}=v2; Path=/`,
    }),
    reply({ message: "Unauthorized" }, 401),
  );
  const src = tokenSource(
    s.http,
    () => kept,
    (n) => (kept = n),
  );
  await src.token();
  assert.equal(kept?.cookie, `${COOKIE}=v2`);
  src.forget();
  await assert.rejects(src.token(), SessionExpired);
  assert.equal(kept, null);
  // with no session there is nothing to ask
  await assert.rejects(
    tokenSource(
      s.http,
      () => null,
      () => {},
    ).token(),
    SessionExpired,
  );
});

const tokenOf = () => ({ token: async () => "jwt1", forgot: 0 });

test("a call is signed, and a 401 gets one new token and one more try", async () => {
  let forgot = 0;
  const s = scripted(
    reply({ message: "x" }, 401),
    reply({ user_id: "u1", tier: "paid" }),
  );
  const api = createApi(s.http, tokenOf().token, () => forgot++);
  assert.deepEqual(await api.ensureProfile(), { user_id: "u1", tier: "paid" });
  assert.equal(forgot, 1);
  assert.equal(s.calls.length, 2);
  assert.equal(s.calls[0].init?.headers?.Authorization, "Bearer jwt1");
  assert.ok(s.calls[0].url.endsWith("/rpc/ensure_profile"));
  // a second 401 is an answer
  const twice = scripted(reply({}, 401), reply({ message: "no" }, 401));
  await assert.rejects(
    createApi(twice.http, tokenOf().token, () => {}).listScopes(),
    ApiError,
  );
});

test("the paid-tier refusal is recognised", async () => {
  const s = scripted(
    reply({ code: "PT402", message: "sync is a paid feature" }, 402),
  );
  const err = await createApi(s.http, tokenOf().token, () => {})
    .createVault("Notes")
    .catch((e) => e);
  assert.ok(err instanceof ApiError);
  assert.equal(err.needsPaidTier, true);
  assert.equal(err.code, "PT402");
  assert.deepEqual(JSON.parse(s.calls[0].init?.body ?? ""), {
    p_name: "Notes",
  });
});

test("the remote for a scope sends the server's argument names and maps its answers", async () => {
  const s = scripted(
    reply({
      docs: [
        {
          id: "n1",
          kind: "note",
          rev: 1,
          seq: 3,
          deleted: false,
          payload: "p",
          updated_by: "u",
        },
      ],
      head: 3,
      more: false,
    }),
    reply({ accepted: [{ id: "n1", rev: 2, seq: 4 }], conflicts: [], head: 4 }),
    reply(JSON.stringify("old payload")),
    reply("null"),
    reply(["a.png"]),
    reply("", 204),
    reply(JSON.stringify("QUJD")),
  );
  const remote = createApi(s.http, tokenOf().token, () => {}).remote("scope-1");
  const page = await remote.pull(2);
  assert.equal(page.docs[0].seq, 3);
  assert.equal(page.more, false);
  assert.equal(page.head, 3);
  assert.deepEqual(JSON.parse(s.calls[0].init?.body ?? ""), {
    p_scope: "scope-1",
    p_since: 2,
    p_limit: 200,
  });
  const change = {
    id: "n1",
    kind: "note" as const,
    base_rev: 1,
    payload: "q",
    deleted: false,
  };
  assert.equal((await remote.push([change])).accepted[0].rev, 2);
  assert.deepEqual(JSON.parse(s.calls[1].init?.body ?? ""), {
    p_scope: "scope-1",
    p_changes: [change],
  });
  assert.equal(await remote.getRev("n1", 1), "old payload");
  assert.equal(await remote.getRev("n1", 0), null);
  assert.deepEqual(await remote.missingBlobs(["a.png", "b.png"]), ["a.png"]);
  await remote.putBlob("a.png", "QUJD");
  assert.equal(await remote.getBlob("a.png"), "QUJD");
});

test("the version list is asked for by doc and comes back in the app's names", async () => {
  const s = scripted(
    reply([
      {
        rev: 3,
        updated_at: "2026-12-03T10:00:00+00:00",
        updated_by: "jesse",
        size: 12,
        current: true,
      },
      {
        rev: 2,
        updated_at: "2026-12-02T10:00:00+00:00",
        updated_by: "jesse",
        size: 9,
        current: false,
      },
    ]),
  );
  const remote = createApi(s.http, tokenOf().token, () => {}).remote("scope-1");
  assert.deepEqual(await remote.listRevs("n1"), [
    {
      rev: 3,
      updatedAt: "2026-12-03T10:00:00+00:00",
      updatedBy: "jesse",
      size: 12,
      current: true,
    },
    {
      rev: 2,
      updatedAt: "2026-12-02T10:00:00+00:00",
      updatedBy: "jesse",
      size: 9,
      current: false,
    },
  ]);
  assert.ok(s.calls[0].url.endsWith("/rpc/list_revs"));
  assert.deepEqual(JSON.parse(s.calls[0].init?.body ?? ""), {
    p_scope: "scope-1",
    p_id: "n1",
  });
});

test("the storage-limit refusal is recognised, and the profile and delete calls use the server's names", async () => {
  const s = scripted(
    reply({ code: "PT413", message: "storage limit reached" }, 413),
    reply({ user_id: "u1", tier: "paid", used_bytes: 5, quota_bytes: 10 }),
    reply("", 204),
  );
  const api = createApi(s.http, tokenOf().token, () => {});
  const err = await api
    .remote("s")
    .push([])
    .catch((e) => e);
  assert.ok(err instanceof ApiError);
  assert.equal(err.overQuota, true);
  assert.equal((await api.ensureProfile()).quota_bytes, 10);
  await api.deleteVault("scope-1");
  assert.ok(s.calls[2].url.endsWith("/rpc/delete_vault"));
  assert.deepEqual(JSON.parse(s.calls[2].init?.body ?? ""), {
    p_scope: "scope-1",
  });
});

test("deleting the account is one call with no arguments, and a refusal to leave a shared vault comes through", async () => {
  const s = scripted(
    reply("", 204),
    reply({ code: "PT409", message: "stop sharing your vaults first" }, 409),
  );
  const api = createApi(s.http, tokenOf().token, () => {});
  await api.deleteAccount();
  assert.ok(s.calls[0].url.endsWith("/rpc/delete_account"));
  assert.deepEqual(JSON.parse(s.calls[0].init?.body ?? ""), {});
  const err = await api.deleteAccount().catch((e) => e);
  assert.ok(err instanceof ApiError);
  assert.equal(err.status, 409);
  assert.equal(err.code, "PT409");
});

test("the push-rate refusal is recognised", async () => {
  const s = scripted(
    reply({ code: "PT429", message: "too many changes" }, 429),
  );
  const err = await createApi(s.http, tokenOf().token, () => {})
    .remote("s")
    .push([])
    .catch((e) => e);
  assert.ok(err instanceof ApiError);
  assert.equal(err.tooBusy, true);
  assert.equal(err.overQuota, false);
});

test("a call that never answers is cut off at the time limit, and one that answers is not", async () => {
  const hang: Parameters<typeof withTimeout>[0] = (_url, init) =>
    new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener("abort", () =>
        reject(init.signal?.reason),
      ),
    );
  await assert.rejects(
    withTimeout(hang, 20)("https://example.test/slow"),
    (err: Error) => err.name === "TimeoutError",
  );
  const quick: Parameters<typeof withTimeout>[0] = async () => reply("ok");
  assert.equal(
    await (await withTimeout(quick, 20)("https://x.test")).text(),
    "ok",
  );
});

test("head asks for the vault's newest seq and nothing else", async () => {
  const s = scripted(reply(41));
  const remote = createApi(s.http, tokenOf().token, () => {}).remote("scope-1");
  assert.equal(await remote.head(), 41);
  assert.ok(s.calls[0].url.endsWith("/rpc/head"));
  assert.deepEqual(JSON.parse(s.calls[0].init?.body ?? ""), {
    p_scope: "scope-1",
  });
});

test("signing in names the device in the user agent the server keeps", async () => {
  const s = scripted(
    reply({ user: { id: "u1", email: "a@b.c" } }, 200, {
      "set-cookie": `${COOKIE}=v1; Path=/`,
    }),
  );
  await verifyCode(s.http, "a@b.c", "123456", "Android");
  assert.equal(s.calls[0].init?.headers?.["User-Agent"], "Graphene (Android)");
  assert.equal(deviceName("Graphene (Android)"), "Android");
  // a sign-in from before names, a missing agent and one that only looks alike
  assert.equal(deviceName("tauri-plugin-http/2.9.0"), "Another device");
  assert.equal(deviceName(null), "Another device");
  assert.equal(deviceName("Graphene ()"), "Another device");
});

test("the devices are listed newest first, with this one marked and no token in the list", async () => {
  const own: Session = { ...session, cookie: `${COOKIE}=tok2.sig%3D` };
  const s = scripted(
    reply([
      {
        token: "tok1",
        userAgent: "Graphene (Windows)",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        token: "tok2",
        userAgent: "Graphene (Android)",
        createdAt: "2026-12-04T10:00:00.000Z",
      },
      { token: "tok3", userAgent: "tauri-plugin-http/2.9.0" },
    ]),
  );
  const list = await listDevices(s.http, own);
  assert.deepEqual(list, [
    {
      name: "Android",
      signedInAt: Date.parse("2026-12-04T10:00:00Z"),
      current: true,
    },
    {
      name: "Windows",
      signedInAt: Date.parse("2026-12-01T10:00:00Z"),
      current: false,
    },
    { name: "Another device", signedInAt: 0, current: false },
  ]);
  assert.equal(s.calls[0].url, `${AUTH_URL}/list-sessions`);
  assert.equal(s.calls[0].init?.headers?.Cookie, own.cookie);
  assert.ok(!JSON.stringify(list).includes("tok"));
  // an answer that is not a list is no devices, a refused cookie is a sign-out
  assert.deepEqual(await listDevices(scripted(reply({})).http, own), []);
  await assert.rejects(
    listDevices(scripted(reply({ message: "Unauthorized" }, 401)).http, own),
    SessionExpired,
  );
  await assert.rejects(
    listDevices(scripted(reply({ message: "boom" }, 500)).http, own),
    /Could not list your devices: boom/,
  );
});

test("signing out the other devices asks the server with this session's cookie", async () => {
  const s = scripted(reply({ status: true }));
  await signOutOthers(s.http, session);
  assert.equal(s.calls[0].url, `${AUTH_URL}/revoke-other-sessions`);
  assert.equal(s.calls[0].init?.method, "POST");
  assert.equal(s.calls[0].init?.headers?.Cookie, session.cookie);
  await assert.rejects(
    signOutOthers(scripted(reply({}, 401)).http, session),
    SessionExpired,
  );
  await assert.rejects(
    signOutOthers(scripted(reply({}, 503)).http, session),
    /Could not sign out the other devices/,
  );
});
