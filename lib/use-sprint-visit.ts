import { useCallback, useEffect, useRef } from "react";
import { useLocalSearchParams } from "expo-router";
import { trpc } from "@/lib/trpc";
const key = "cs.s14.touch";
function read() {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      value?.until > Date.now() &&
      typeof value.id === "string" &&
      /^[a-f0-9-]{36}$/.test(value.id)
    )
      return value.id as string;
    localStorage.removeItem(key);
  } catch {}
}
export function useSprintVisit() {
  const params = useLocalSearchParams();
  const tags = JSON.stringify(
    Object.fromEntries(
      [
        "topic",
        "interest",
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_content",
        "utm_term",
      ].flatMap((k) => (typeof params[k] === "string" ? [[k, params[k]]] : [])),
    ),
  );
  const { mutateAsync } = trpc.aiInfluenzaTeam.sprint.visit.useMutation();
  const current = useRef<{
    tags: string;
    result: Promise<string | undefined>;
  } | null>(null);
  const resolve = useCallback(() => {
    if (current.current?.tags === tags) return current.current.result;
    const input = JSON.parse(tags);
    const previous = read();
    const result = (async () => {
      if (!Object.keys(input).some((k) => k.startsWith("utm_")))
        return previous;
      try {
        localStorage.removeItem(key);
      } catch {}
      if (
        input.utm_campaign !== "cs_20261223_s14" ||
        !/^cs26_[a-z_]+$/.test(input.utm_content ?? "")
      )
        return;
      const id = await mutateAsync({ tags: input, previous }).catch(() => null);
      if (id && current.current?.tags === tags) {
        try {
          localStorage.setItem(
            key,
            JSON.stringify({ id, until: Date.now() + 604800000 }),
          );
        } catch {}
        return id;
      }
    })();
    current.current = { tags, result };
    return result;
  }, [tags, mutateAsync]);
  useEffect(() => {
    void resolve();
  }, [resolve]);
  return resolve;
}
