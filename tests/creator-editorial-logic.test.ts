import { describe, expect, it } from "vitest";
import { assignEditorialRoles } from "../lib/creator-editorial-logic";
describe("Redaktionelle Verteilung", () => {
  it("allocates measured objectives to distinct creator personas and channels", () => {
    const roles = assignEditorialRoles("CRM-Software für kleine Handwerksbetriebe");
    expect(roles.map(r=>r.intent)).toEqual(["reach","affinity","conversion"]);
    expect(new Set(roles.map(r=>r.personaId)).size).toBe(3);
    expect(new Set(roles.map(r=>r.platform)).size).toBe(3);
    expect(roles[2]?.metric).toMatch(/belegte Käufe/);
    expect(roles).toEqual(assignEditorialRoles("CRM-Software für kleine Handwerksbetriebe"));
  });
  it("does not reuse or invent a persona when fewer are allowed", () => {
    expect(assignEditorialRoles("Produktdemo",["jules"]).map(r=>r.personaId)).toEqual(["jules"]);
    expect(assignEditorialRoles(" ")).toEqual([]);
  });
});
