import type { ReactNode } from "react";
import { CircleCheckIcon, NoteIcon } from "../ui/Icon";

/** The two halves of the app: the notes, and the to-do lists. */
export type SidebarTab = "notes" | "tasks";

export const TABS: { value: SidebarTab; label: string; icon: ReactNode }[] = [
  { value: "notes", label: "Notes", icon: <NoteIcon size={13} /> },
  { value: "tasks", label: "Tasks", icon: <CircleCheckIcon size={13} /> },
];
