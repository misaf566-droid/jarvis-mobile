import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
});

/** Map server invalidation keys (from tool results) onto client query keys. */
const MAP: Record<string, string[][]> = {
  tasks: [["tasks"], ["home"], ["project"]],
  projects: [["projects"], ["project"], ["home"]],
  overview: [["home"]],
  memory: [["memory"]],
  automations: [["automations"], ["runs"]],
  me: [["me"]],
  files: [["files"]],
  notifications: [["notifications"], ["home"]],
};

export function invalidate(keys: string[]) {
  const seen = new Set<string>();
  for (const k of [...keys, "actions"]) {
    for (const qk of MAP[k] ?? [[k]]) {
      const id = qk.join("/");
      if (seen.has(id)) continue;
      seen.add(id);
      void queryClient.invalidateQueries({ queryKey: qk });
    }
  }
}
