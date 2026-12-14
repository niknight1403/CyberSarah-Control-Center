import { getAiPersonaId, type AiPersonaId } from "./ai-persona-catalog";

export type PersonaKitBlock = { kind: "title" | "section" | "text" | "table-row"; text: string };

export function resolvePersonaKit(value: unknown): AiPersonaId {
  return getAiPersonaId(value) ?? "mira";
}

/** Render only the small Markdown subset of the shipped editorial kits. No HTML. */
export function readPersonaKit(markdown: string): PersonaKitBlock[] {
  return markdown.split(/\r?\n/).flatMap((raw): PersonaKitBlock[] => {
    const line = raw.trim();
    if (!line || /^\|[\s\-:|]+\|$/.test(line)) return [];
    if (line.startsWith("# ")) return [{ kind: "title", text: line.slice(2) }];
    if (line.startsWith("## ")) return [{ kind: "section", text: line.slice(3) }];
    if (line.startsWith("|") && line.endsWith("|")) {
      const row = line.slice(1, -1).split("|").map((cell) => cell.trim());
      if (row[0] === "Zeit" && row[1] === "Bild") return [];
      return [{ kind: "table-row", text: row.join(" · ") }];
    }
    const text = line.replace(/^[-*] /, "• ").replace(/\*\*/g, "");
    return [{ kind: "text", text }];
  });
}
