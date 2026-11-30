// Autonomer Health/Ready/Smoke-Check gegen APP_BASE_URL (Default lokal).
// /api/health 200 = Pflicht (Exit 1 sonst); /api/ready DB ehrlich gemeldet;
// Web-Wurzel text/html; Login mit falschem Passwort -> strukturierte 401.
// Nutzt nur fetch/AbortSignal (Node >=18), keine externen Pakete.
const BASE = (process.env.APP_BASE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const timeout = AbortSignal.timeout(Number(process.env.TIMEOUT_MS || 15000));
let failed = 0;
const check = (name, ok, info = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${info ? " — " + info : ""}`); if (!ok) failed++; };
const getJson = async (p) => fetch(BASE + p, { signal: timeout }).then(async (r) => ({ s: r.status, b: await r.json().catch(() => null) })).catch(() => ({ s: null, b: null }));

const h = await getJson("/api/health");
const healthOk = h.s === 200 && h.b?.ok === true;
check("Health (/api/health 200)", healthOk, `status=${h.s} ok=${h.b?.ok}`);

const r = await getJson("/api/ready");
const db = r.b?.checks?.database === true;
// Ehrlich: Ohne DB ist der Dienst nicht bereit (503), aber der Health-Check
// (Prozess lebt) bleibt das harte Gate. Ready wird gemeldet, nicht erzwungen.
check("Ready-DB ehrlich gemeldet", r.b?.ok === true && db, `status=${r.s} ok=${r.b?.ok} db=${db}${db ? "" : " (WARNUNG: DB fehlt/Neon nicht erreichbar)"}`);

const root = await fetch(BASE + "/", { signal: timeout }).then((x) => ({ s: x.status, t: x.headers.get("content-type") || "" })).catch(() => null);
check("Web-Wurzel (text/html)", root?.s === 200 && root.t.includes("text/html"), `status=${root?.s}`);

const login = await fetch(`${BASE}/api/trpc/account.login?batch=1`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: timeout, body: JSON.stringify({ "0": { json: { email: "smoke@test.local", password: "falsch-smoke" } } }) }).then(async (x) => ({ s: x.status, b: await x.json().catch(() => null) })).catch(() => null);
check("Login-401-Struktur", login?.s === 401 && login?.b?.[0]?.error?.json?.data?.code === "UNAUTHORIZED", `status=${login?.s}`);

console.log(failed === 0 ? "HEALTH-GRUEN" : `HEALTH-ROT: ${failed} Check(s) fehlgeschlagen.`);
process.exit(healthOk && failed === 0 ? 0 : 1);
