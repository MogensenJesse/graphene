// src/lib/sync/neonApi.ts
// The server's functions (server/migrations/) called over the Neon Data API (POST /rpc/<name> with the JWT), and the
// `Remote` the sync engine uses, made from them for one scope.
import { API_URL, type Http } from "./neonAuth";
import type { Change, PushResult, Remote, RemoteDoc } from "./types";

/** A refusal by the server. `code` is its SQLSTATE (PT402: not on the paid tier, PT403: not a member) or the Data API's own. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
  get needsPaidTier() {
    return this.status === 402;
  }
  /** The owner's storage limit is reached (PT413): nothing of the push was stored. */
  get overQuota() {
    return this.status === 413;
  }
  /** Too many pushes or too many bytes in the last minute (PT429): nothing of the push was stored, and the next sync goes on. */
  get tooBusy() {
    return this.status === 429;
  }
}

export type Tier = "free" | "paid";

export interface ScopeInfo {
  id: string;
  kind: "vault" | "share";
  name: string;
  role: "owner" | "editor";
  head: number;
}

const PAGE = 200;

export function createApi(
  http: Http,
  token: () => Promise<string>,
  forget: () => void,
) {
  async function rpc<T>(
    name: string,
    args: Record<string, unknown> = {},
    retry = true,
  ): Promise<T> {
    const res = await http(`${API_URL}/rpc/${name}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await token()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    });
    // The first call after a long idle can be refused with 401 and works when repeated: get a new token and try once more
    if (res.status === 401 && retry) {
      forget();
      return rpc(name, args, false);
    }
    const text = await res.text();
    if (!res.ok) {
      let body: { message?: string; code?: string } = {};
      try {
        body = JSON.parse(text);
      } catch {}
      throw new ApiError(
        body.message ?? `The sync service answered ${res.status}`,
        res.status,
        body.code ?? "",
      );
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  return {
    ensureProfile: () =>
      rpc<{
        user_id: string;
        tier: Tier;
        /** What the account stores on the server, and what it may (bytes). */
        used_bytes: number;
        quota_bytes: number;
      }>("ensure_profile"),
    /** Removes a vault of the account from the server, with everything in it; the copies on the devices stay. */
    deleteVault: (scope: string) =>
      rpc<null>("delete_vault", { p_scope: scope }),
    /** Removes the account and everything it has on the server (vaults, history, pictures, the sign-in itself); the copies on the devices stay. */
    deleteAccount: () => rpc<null>("delete_account"),
    createVault: (name: string) =>
      rpc<string>("create_vault", { p_name: name }),
    listScopes: () => rpc<ScopeInfo[]>("list_scopes"),

    /** The engine's view of one scope. */
    remote(scope: string): Remote {
      return {
        async pull(since) {
          const r = await rpc<{
            docs: RemoteDoc[];
            more: boolean;
            head: number;
          }>("pull", { p_scope: scope, p_since: since, p_limit: PAGE });
          return { docs: r.docs, more: r.more, head: r.head };
        },
        head: () => rpc<number>("head", { p_scope: scope }),
        async push(changes: Change[]) {
          return rpc<PushResult>("push", {
            p_scope: scope,
            p_changes: changes,
          });
        },
        getRev: (id, rev) =>
          rpc<string | null>("get_rev", {
            p_scope: scope,
            p_id: id,
            p_rev: rev,
          }),
        async listRevs(id) {
          const rows = await rpc<
            {
              rev: number;
              updated_at: string;
              updated_by: string;
              size: number;
              current: boolean;
            }[]
          >("list_revs", { p_scope: scope, p_id: id });
          return rows.map((r) => ({
            rev: r.rev,
            updatedAt: r.updated_at,
            updatedBy: r.updated_by,
            size: r.size,
            current: r.current,
          }));
        },
        missingBlobs: (names) =>
          rpc<string[]>("missing_blobs", { p_scope: scope, p_names: names }),
        async putBlob(name, base64) {
          await rpc("put_blob", {
            p_scope: scope,
            p_name: name,
            p_data: base64,
          });
        },
        getBlob: (name) =>
          rpc<string | null>("get_blob", { p_scope: scope, p_name: name }),
        async collectBlobs() {
          await rpc("collect_blobs", { p_scope: scope });
        },
      };
    },
  };
}

export type Api = ReturnType<typeof createApi>;
