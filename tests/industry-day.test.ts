import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { industryDay, industryEnabled } from "../lib/industry-day";
import { writeIndustryPages } from "../scripts/inject-web-head.mjs";
import { validateDraftPayload } from "../lib/draft-engine-logic";
import { SUPPORTED_PUBLISHING_PLATFORMS } from "../lib/publishing-platforms";

describe("Branchenagent", () => {
  const plans = Array.from({length:21},(_,i)=>industryDay(new Date(Date.UTC(2026,11,1+i,10)), "DISCOVERY"));
  it("deckt in sieben Tagen sieben Branchen ab und rotiert Personen",()=>{
    expect(new Set(plans.slice(0,7).map(p=>p.product.code)).size).toBe(7);
    expect(new Set(plans.map(p=>p.personaId)).size).toBe(3);
    for(const p of plans) {
      expect(SUPPORTED_PUBLISHING_PLATFORMS.has(p.platform)).toBe(true);
      expect(validateDraftPayload("content",p).valid).toBe(true);
      expect(p.content).toContain("KI-Figur");
      expect(p.product.priceCents).toBe(29900);
      expect(p.content.length).toBeLessThan(500);
    }
  });
  it("wechselt am Berliner Tageswechsel und respektiert die Pausenschalter",()=>{
    expect(industryDay(new Date("2026-07-07T22:00:00Z"),"CTA").date).toBe("2026-07-08");
    expect(industryDay(new Date("2026-12-07T22:00:00Z"),"CTA").date).toBe("2026-12-07");
    for (const key of ["CONTROL_CENTER_AUTOPILOT","GROWTH_PULSE","CHANNEL_AUTOPILOT","INDUSTRY_AGENT"])
      expect(industryEnabled({[key]:"off"})).toBe(false);
  });
  it("liefert alle Ziele mit genau einem Sitemap-Eintrag",()=>{
    const root=mkdtempSync(join(tmpdir(),"industry-"));
    try {
      writeFileSync(join(root,"sitemap.xml"),"<urlset></urlset>");
      writeIndustryPages(root);
      writeIndustryPages(root);
      const xml=readFileSync(join(root,"sitemap.xml"),"utf8");
      const index=readFileSync(join(root,"branchen.html"),"utf8");
      for(const {sector,product} of plans.slice(0,7)) {
        const path = new URL(product.url).pathname;
        expect(index).toContain(path);
        expect(xml.split(product.url)).toHaveLength(2);
        const html=readFileSync(join(root,path+".html"),"utf8");
        expect(html).toContain("topic="+sector.slug+"&amp;interest=starter");
        expect(html.match(/<article>/g)).toHaveLength(3);
      }
    } finally { rmSync(root,{recursive:true,force:true}); }
  });
});

it("übernimmt nur eigene inaktive Katalogprodukte und erzeugt bei Abruffehlern kein Duplikat", async () => {
  const { provisionProduct } = await import("../server/industry-agent");
  const {product} = industryDay(new Date("2026-12-24T10:00:00Z"), "CTA");
  let creates = 0;
  const entry = {id:product.code, name:product.name, url:product.url, active:false, livemode:true,
    metadata:{source:"cybersarah-industry",code:product.code}};
  const api = {retrieve:async()=>entry, create:async()=>{creates++;return entry;}};
  await expect(provisionProduct(product,api as never)).resolves.toBe(product.code);
  entry.active=true;
  await expect(provisionProduct(product,api as never)).rejects.toThrow();
  api.retrieve=async()=>{throw Error("unavailable");};
  await expect(provisionProduct(product,api as never)).rejects.toThrow();
  expect(creates).toBe(0);
});
