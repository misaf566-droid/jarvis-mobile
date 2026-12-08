import { create } from "zustand";

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "error" | "success";
}

export const useToasts = create<{ items: Toast[]; dismiss(id: number): void }>((set, get) => ({
  items: [],
  dismiss(id) {
    set({ items: get().items.filter((t) => t.id !== id) });
  },
}));

let seq = 0;
export function toast(text: string, kind: Toast["kind"] = "info", ms = 3800) {
  const id = ++seq;
  const items = useToasts.getState().items.filter((t) => t.text !== text);
  useToasts.setState({ items: [...items.slice(-2), { id, text, kind }] });
  window.setTimeout(() => useToasts.getState().dismiss(id), ms);
}
