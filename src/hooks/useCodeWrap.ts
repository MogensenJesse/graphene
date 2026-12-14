import { useSyncExternalStore } from "react";
import {
  type CodeWrap,
  getCodeWrap,
  subscribeCodeWrap,
} from "../lib/markdown/codeWrap";

/** Whether code wraps (see lib/markdown/codeWrap), and a render when that changes. */
export const useCodeWrap = (): CodeWrap =>
  useSyncExternalStore(subscribeCodeWrap, getCodeWrap);
