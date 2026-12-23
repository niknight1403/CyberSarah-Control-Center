import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef } from "react";
import { useLocalSearchParams } from "expo-router";
import { trpc } from "@/lib/trpc";
const key = "cs.s14.touch";
async function read() {
  try {
    const value = JSON.parse((await AsyncStorage.getItem(key)) ?? "null");
    if (
      value?.until > Date.now() &&
      typeof value.id === "string" &&
      /^[a-f0-9-]{36}$/.test(value.id)
    )
      return { id: value.id as string, until: Number(value.until) };
    await AsyncStorage.removeItem(key);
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

    const result = (async () => {
      const known = await read();
      if (current.current?.tags !== tags) return;
      const previous = known?.id;
      if (!Object.keys(input).some((k) => k.startsWith("utm_")))
        return previous;
      try {
        await AsyncStorage.removeItem(key);
      } catch {}
      if (
        input.utm_campaign !== "cs_20261223_s14" ||
        !/^cs26_[a-z_]+$/.test(input.utm_content ?? "")
      )
        return;
      const id = await mutateAsync({ tags: input, previous }).catch(() => null);
      if (id && current.current?.tags === tags) {
        try {
          await AsyncStorage.setItem(
            key,
            JSON.stringify({
              id,
              until: known?.id === id ? known.until : Date.now() + 604800000,
            }),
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
