import { readFile, stat } from "@tauri-apps/plugin-fs";
import {
  type ComponentProps,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ExtraProps } from "react-markdown";
import { createImageCache } from "../../lib/imageCache";
import { VaultPathContext } from "../../lib/vault/attachmentStore";
import { mimeOf, resolveAttachment } from "../../lib/vault/attachments";

// A picture is read once its place is within this far of the scroll pane's edge, so a long note does
// not read every picture on opening
const READ_AHEAD = "600px 0px";

// The blob URLs of the pictures read so far, shared by every note: switching back to a note shows its
// pictures at once. See imageCache.ts for the caps and for when a URL is revoked.
const images = createImageCache((url) => URL.revokeObjectURL(url));
// The key each file had when it was last looked at: what is shown at once, while the file itself is asked whether it is still that
const newest = new Map<string, string>();
const isCached = (path: string) => images.has(newest.get(path) ?? "");

// The nearest ancestor that scrolls: the observer measures against it, because it clips what lies
// beyond its edge, so the margin of the page itself would not reach a picture inside the pane
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/**
 * A picture from the vault: not read until it is near the view, then shown from the cache or a new blob URL. The file is looked at again
 * when the window gets the focus: a picture that was edited in another program shows as it is now.
 */
function CachedImage({
  path,
  alt,
  ...rest
}: { path: string } & ComponentProps<"img">) {
  const [url, setUrl] = useState<string | null>(null);
  // a picture already in the cache needs no waiting for the observer
  const [near, setNear] = useState(() => isCached(path));
  const placeholder = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = placeholder.current;
    if (near || !el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { root: scrollParent(el), rootMargin: READ_AHEAD },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let stale = false;
    let held: string | null = null; // the cache entry this <img> holds, so it is not evicted while shown
    const show = (key: string, shown: string) => {
      if (stale) return images.release(key);
      if (held !== null) images.release(held);
      held = key;
      setUrl(shown);
    };
    const known = newest.get(path);
    const hit = known === undefined ? undefined : images.acquire(known);
    if (known !== undefined && hit) show(known, hit);

    const look = async () => {
      const { mtime, size } = await stat(path);
      const key = `${path}|${mtime?.getTime() ?? ""}|${size}`;
      if (stale || key === held) return;
      newest.set(path, key);
      const cached = images.acquire(key);
      if (cached) return show(key, cached);
      const bytes = await readFile(path);
      const made = URL.createObjectURL(
        new Blob([bytes], { type: mimeOf(path) }),
      );
      show(key, images.put(key, made, bytes.length));
    };
    const check = () =>
      void look().catch((err) =>
        console.warn("[VaultImage] cannot read", path, err),
      );
    check();
    window.addEventListener("focus", check);
    return () => {
      stale = true;
      window.removeEventListener("focus", check);
      if (held !== null) images.release(held);
    };
  }, [near, path]);

  // Until it is read, and when the file cannot be: the alt text
  if (!url)
    return (
      <span ref={placeholder} className="note-image-missing">
        {alt || "image"}
      </span>
    );
  return <img src={url} alt={alt} {...rest} />;
}

/**
 * An image in a note. A link through attachments/ is read from the vault and shown from a blob URL
 * (no asset-protocol setup, and it works for a vault anywhere); anything else, such as a web
 * address, is a plain <img>.
 */
function VaultImage({
  node: _node,
  src,
  alt,
  ...rest
}: ComponentProps<"img"> & ExtraProps) {
  const vault = useContext(VaultPathContext);
  const path =
    vault && typeof src === "string" ? resolveAttachment(vault, src) : null;
  if (!path) return <img src={src} alt={alt} {...rest} />;
  // keyed by the file, so a link that changes to another picture starts over
  return <CachedImage key={path} path={path} alt={alt} {...rest} />;
}

export default VaultImage;
