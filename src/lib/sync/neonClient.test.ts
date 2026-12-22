// The short-token cache and the server wrapper over a scripted `fetch`: no network. The sign-in itself is in Rust (src-tauri/src/auth.rs,
// tested there against a local server); the commands that reach it are in account.test.ts.
import assert from "node:assert/strict";
import { test } from "vitest";
import { ApiError, createApi } from "./neonApi";
import {
  type Http,
  jwtExpiry,
  SessionExpired,
  tokenSource,
  Unreachable,
  withTimeout,
} from "./neonAuth";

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

test("a JWT's expiry is read, and a bad one has none", () => {
  assert.equal(jwtExpiry(jwt(1000)), 1_000_000);
  assert.equal(jwtExpiry("nonsense"), 0);
});

test("the token is kept until a minute before it ends, then asked for again", async () => {
  let clock = 1_000_000;
  const answers = [jwt(1_000_000 / 1000 + 900), jwt(1_000_000 / 1000 + 1800)];
  let asked = 0;
  const src = tokenSource(
    async () => {
      asked++;
      return answers.shift() as string;
    },
    () => {},
    () => clock,
  );
  const first = await src.token();
  assert.equal(await src.token(), first); // cached
  assert.equal(asked, 1);
  clock += 850_000; // 50 s left
  assert.notEqual(await src.token(), first);
  assert.equal(asked, 2);
});

test("two calls at once share one request, and forget drops the token", async () => {
  const answers = [jwt(9_999_999_999), jwt(9_999_999_998)];
  let asked = 0;
  const src = tokenSource(
    async () => {
      asked++;
      return answers.shift() as string;
    },
    () => {},
  );
  const [a, b] = await Promise.all([src.token(), src.token()]);
  assert.equal(a, b);
  assert.equal(asked, 1);
  src.forget();
  assert.notEqual(await src.token(), a);
});

test("a session that is over is told to onExpired; another failure is not, and a later call asks again", async () => {
  let expired = 0;
  const failures = [new SessionExpired(), new Error("offline")];
  const src = tokenSource(
    async () => {
      throw failures.shift();
    },
    () => expired++,
  );
  await assert.rejects(src.token(), SessionExpired);
  assert.equal(expired, 1);
  await assert.rejects(src.token(), /offline/);
  assert.equal(expired, 1);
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

test("no answer, or one that is not the server's, is not reached", async () => {
  const page = "<html>Sign in to the hotel Wi-Fi</html>";
  for (const answer of [new Error("error sending request"), reply(page)])
    await assert.rejects(
      createApi(scripted(answer).http, tokenOf().token, () => {}).listScopes(),
      Unreachable,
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

test("the sharing calls use the server's names and arguments, and PT410 and PT411 are told apart", async () => {
  const answers: Response[] = [];
  for (let i = 0; i < 14; i++) answers.push(reply(i === 4 ? [] : "", 204));
  const s = scripted(...answers);
  const api = createApi(s.http, tokenOf().token, () => {});
  const sent = (n: number) => ({
    name: s.calls[n].url.slice(s.calls[n].url.lastIndexOf("/") + 1),
    args: JSON.parse(s.calls[n].init?.body ?? "{}"),
  });
  await api.createShare("Plans");
  await api.invite("sc", "a@b.c");
  await api.cancelInvite("inv");
  await api.acceptInvite("inv");
  await api.listInvites();
  await api.declineInvite("inv");
  await api.listMembers("sc");
  await api.removeMember("sc", "u2");
  await api.leaveShare("sc");
  await api.stopSharing("sc");
  await api.listDeleted("sc", 10);
  await api.purgeDeleted("sc", "n1");
  await api.activity("sc", 20);
  assert.deepEqual(sent(0), {
    name: "create_share",
    args: { p_name: "Plans" },
  });
  assert.deepEqual(sent(1), {
    name: "invite",
    args: { p_scope: "sc", p_email: "a@b.c" },
  });
  assert.deepEqual(sent(2), { name: "cancel_invite", args: { p_id: "inv" } });
  assert.deepEqual(sent(3), { name: "accept_invite", args: { p_id: "inv" } });
  assert.equal(sent(4).name, "list_invites");
  assert.deepEqual(sent(5), { name: "decline_invite", args: { p_id: "inv" } });
  assert.deepEqual(sent(6), { name: "list_members", args: { p_scope: "sc" } });
  assert.deepEqual(sent(7), {
    name: "remove_member",
    args: { p_scope: "sc", p_user: "u2" },
  });
  assert.deepEqual(sent(8), { name: "leave_share", args: { p_scope: "sc" } });
  assert.deepEqual(sent(9), { name: "stop_sharing", args: { p_scope: "sc" } });
  assert.deepEqual(sent(10), {
    name: "list_deleted",
    args: { p_scope: "sc", p_limit: 10 },
  });
  assert.deepEqual(sent(11), {
    name: "purge_deleted",
    args: { p_scope: "sc", p_id: "n1" },
  });
  assert.deepEqual(sent(12), {
    name: "activity",
    args: { p_scope: "sc", p_limit: 20 },
  });

  const refused = scripted(
    reply({ code: "PT410", message: "not in this share" }, 410),
    reply({ code: "PT411", message: "the owner's plan ended" }, 411),
  );
  const other = createApi(refused.http, tokenOf().token, () => {});
  const gone = await other
    .remote("sc")
    .head()
    .catch((e) => e);
  assert.equal(gone.notInShare, true);
  assert.equal(gone.shareClosed, false);
  const closed = await other
    .remote("sc")
    .head()
    .catch((e) => e);
  assert.equal(closed.shareClosed, true);
  assert.equal(closed.notInShare, false);
});
