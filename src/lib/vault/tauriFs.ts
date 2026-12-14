import { remove, rename, writeTextFile } from "@tauri-apps/plugin-fs";
import type { AtomicFs } from "./atomicWrite";

// A file is replaced whole through a temp file (see lib/vault/atomicWrite), whatever writes it
export const tauriFs: AtomicFs = { writeText: writeTextFile, rename, remove };
