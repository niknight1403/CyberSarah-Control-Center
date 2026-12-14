import { expect, it } from "vitest";
import { gmailHealth, gmailRaw } from "../server/gmail";
const message = { to: "test@example.org", subject: "Grüße", body: "Hallo Welt" };
it("encodes UTF-8 mail for Gmail", () => {
  const raw = Buffer.from(gmailRaw(message), "base64url").toString();
  expect(raw).toContain("From: cybersarah1403@gmail.com\r\nTo: test@example.org\r\n");
  expect(raw).toContain(Buffer.from(message.subject).toString("base64"));
  expect(raw).toContain("\r\n\r\n" + Buffer.from(message.body).toString("base64"));
});
it("rejects additional recipients and injected headers", () => {
  for (const to of ["a@example.org,b@example.org", "a@example.org\r\nBcc: b@example.org"])
    expect(() => gmailRaw({...message,to})).toThrow();
  expect(() => gmailRaw({...message,subject:"Title\nBcc: x@y.de"})).toThrow();
});
it("reports missing OAuth without sending", async () => {
  expect(await gmailHealth({})).toMatchObject({configured:false,status:"unconfigured"});
});
