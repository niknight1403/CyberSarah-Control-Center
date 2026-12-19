import { assignWork, partnerFor, createSpecialist } from "./creator-specialists";
import { describe, it, expect } from "vitest";
describe("Creator assignments", () => {
  it("isolates measured channels", () => {
    const row = {personaId:"nova",platform:"youtube",ready:true,impressions:500,measuredLinkClicks:1};
    const plan = (r: typeof row) => assignWork("nova","youtube","Tools",[r],1);
    expect(plan(row).focus).toBe("Klickrate testen");
    expect(plan({...row,measuredLinkClicks:30}).focus).toBe("Verbreitung testen");
    expect(plan({...row,ready:false}).focus).toBe("Basiswert erheben");
    expect(plan({...row,personaId:"lina"}).focus).toBe("Basiswert erheben");
    expect(plan(row).agents.every(a=>a.permissions.join() === "draft")).toBe(true);
    expect(()=>createSpecialist("","x","y")).toThrow();
  });
  it("requires an exact approved destination", () => {
    const row = {personaId:"nova",platform:"youtube",pillar:"Tools",approved:true,url:"https://example.org/ref"};
    const select = (r:typeof row) => partnerFor(JSON.stringify([r]),"nova","youtube","Tools");
    expect(select(row)).toBe(row.url);
    expect(select({...row,approved:false})).toBe(null);
    expect(select({...row,pillar:"Budget"})).toBe(null);
    expect(select({...row,url:"http://example.org"})).toBe(null);
    expect(select({...row,url:"https://user@example.org"})).toBe(null);
  });
});