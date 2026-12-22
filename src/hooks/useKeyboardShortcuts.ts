import { useEffect } from "react";
import { toggleCodeWrap } from "../lib/markdown/codeWrap";
import { modalOpen } from "../lib/ui/focusTrap";
import type { ItemKind } from "../types";

interface Shortcuts {
  mode: "new" | "detail" | "edit" | "trash";
  hasSelection: boolean;
  onNew: (kind: ItemKind) => void;
  onEdit: () => void;
  onDone: () => void;
  onOpenSearch: () => void;
  // Ctrl+F: find in the open note (the parent falls back to the search palette when none is open)
  onFind: () => void;
  onOpenSettings: () => void;
  // Ctrl+Shift+T: between the Notes and the Tasks tab
  onSwitchTab: () => void;
}

export function useKeyboardShortcuts({
  mode,
  hasSelection,
  onNew,
  onEdit,
  onDone,
  onOpenSearch,
  onFind,
  onOpenSettings,
  onSwitchTab,
}: Shortcuts): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Alt+Z: long lines of code wrap, or scroll sideways (Settings > Appearance). By code, not key: Alt+Z types a
      // character on some layouts
      if (
        e.altKey &&
        e.code === "KeyZ" &&
        !(e.ctrlKey || e.metaKey || e.shiftKey)
      ) {
        if (modalOpen()) return;
        e.preventDefault();
        toggleCodeWrap();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      // A dialog (search, update) owns the keyboard while it is open
      if (modalOpen()) return;

      // Caps Lock and Shift both make the letter arrive upper-case
      const key = e.key.toLowerCase();

      // Also while editing: starting a new item saves the open edit first. Ctrl+N note, Ctrl+Shift+N code.
      if (key === "n") {
        e.preventDefault();
        onNew(e.shiftKey ? "code" : "note");
      }

      if (key === "k" && !e.shiftKey) {
        e.preventDefault();
        onOpenSearch();
      }

      if (key === "f" && !e.shiftKey) {
        e.preventDefault();
        onFind();
      }

      if (e.key === ",") {
        e.preventDefault();
        onOpenSettings();
      }

      if (key === "t" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        onSwitchTab();
      }

      // Ctrl+E toggles between reading and editing
      if (key === "e" && !e.shiftKey) {
        if (mode === "detail" && hasSelection) {
          e.preventDefault();
          onEdit();
        } else if (mode === "edit") {
          e.preventDefault();
          onDone();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    mode,
    hasSelection,
    onNew,
    onEdit,
    onDone,
    onOpenSearch,
    onFind,
    onOpenSettings,
    onSwitchTab,
  ]);
}
