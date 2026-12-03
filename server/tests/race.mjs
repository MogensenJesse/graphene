// The lock order of the delete functions against a push or an image at the same time (plan 05, F9), which sync.test.sql cannot test because
// it runs in one transaction. Connection A deletes a vault (or the account) and keeps its transaction open; connection B calls `push` or
// `put_blob` for that vault, which waits on the lock; when A commits, B must answer PT403 (before migration 005 it failed with 23502 / 23503).
//
// Run it on a Neon BRANCH, never on main. It needs the `pg` package, which the app does not use: `npm i pg` in a scratch folder with this file.
//   node race.mjs <file holding the branch's DIRECT connection string, without -pooler> [with-account]
// `with-account` adds the delete_account cases (migration 005). Each call sends its `set_config` and a plain `select auth.user_id()` in the
// same simple query: on a direct connection the claims are not seen by a function that is `security definer` until `auth.user_id()` has
// been called once outside it (the Data API does that for every request).
import fs from "node:fs";
import pg from "pg";

const url = fs.readFileSync(process.argv[2], "utf8").trim();
const withAccount = process.argv[3] === "with-account";
const mk = async () => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
};
const claims = (sub) => JSON.stringify({ sub, email: sub + "@test.invalid" });
const q = (c, user, sql, v) =>
  c.query(
    `select set_config('request.jwt.claims', '${claims(user)}', true); select auth.user_id(); ${sql.replaceAll("$1", `'${v}'`)}`,
  );
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean =
  "delete from sync.scopes where owner_id like 'race-%'; delete from sync.profiles where user_id like 'race-%'" +
  (withAccount
    ? "; delete from sync.deleted_users where user_id like 'race-%'"
    : "");

const S = await mk();
await S.query(clean);

async function setup(user) {
  await S.query("begin");
  await q(S, user, "select public.ensure_profile()");
  await S.query(
    "update sync.profiles set tier = 'paid' where user_id = '" + user + "'",
  );
  const r = await q(S, user, "select public.create_vault('Race') as id");
  await S.query("commit");
  return r[2].rows[0].id;
}

async function race(label, deleteSql, callSql, user) {
  const v = await setup(user);
  const A = await mk(),
    B = await mk();
  await A.query("begin");
  await q(A, user, deleteSql, v); // holds the vault's and the owner's locks
  await B.query("begin");
  let outcome = "still waiting";
  const pending = q(B, user, callSql, v).then(
    () => (outcome = "worked"),
    (e) => (outcome = e.code + " " + e.message),
  );
  await sleep(2000);
  const waited = outcome === "still waiting";
  await A.query("commit");
  await pending;
  await B.query("rollback").catch(() => {});
  console.log(
    `${label}: waited for the delete = ${waited}; once it committed: ${outcome}`,
  );
  await A.end();
  await B.end();
}

const push =
  'select public.push($1, \'[{"id":"a","kind":"note","base_rev":0,"payload":"x","deleted":false}]\'::jsonb)';
const blob = "select public.put_blob($1, 'r.png', 'AAAA')";
await race(
  "push vs delete_vault  ",
  "select public.delete_vault($1)",
  push,
  "race-1",
);
await race(
  "image vs delete_vault ",
  "select public.delete_vault($1)",
  blob,
  "race-2",
);
if (withAccount) {
  await race(
    "push vs delete_account ",
    "select public.delete_account()",
    push,
    "race-3",
  );
  await race(
    "image vs delete_account",
    "select public.delete_account()",
    blob,
    "race-4",
  );
}
await S.query(clean);
await S.end();
