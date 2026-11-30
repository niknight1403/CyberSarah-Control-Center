// Autonomer Deploy ohne Render: Build -> Up -> Health-Wait -> Ready -> Smoke.
// 1) docker compose build  2) up -d  3) Health <=180s (Poll 5s, muss 200 sein)
// 4) Ready: 503 = DB fehlt -> WARNUNG, kein Hard-Fail  5) Smoke Login-401.
// Env: APP_BASE_URL (Default http://127.0.0.1:8000), TIMEOUT_MS pro Request.
// Nur Node-Builtins (node:child_process, fetch). Exit 0 nur wenn Health+Smoke gruen.
import { execFileSync } from "node:child_process";
const BASE = (process.env.APP_BASE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const REQ_MS = Number(process.env.TIMEOUT_MS || 10000);
const checks = [];
const check = (name, ok, info = "", warnOnly = false) => {
  console.log(`${warnOnly && !ok ? "WARNUNG" : ok ? "PASS" : "FAIL"} ${name}${info ? " — " + info : ""}`);
  checks.push({ name, ok, warnOnly });
};
const run = (args) => execFileSync("docker", args, { stdio: "inherit" });
console.log("[deploy] Build..."); run(["compose", "-f", "docker-compose.prod.yml", "build"]);
console.log("[deploy] Start..."); run(["compose", "-f", "docker-compose.prod.yml", "up", "-d"]);
const deadline = Date.now() + 180000;
let health = null;
while (Date.now() < deadline) {
  health = await fetch(BASE + "/api/health", { signal: AbortSignal.timeout(REQ_MS) }).then(async (r) => ({ s: r.status, b: await r.json().catch(() => null) })).catch(() => null);
  if (health?.s === 200 && health?.b?.ok === true) break;
  await new Promise((r) => setTimeout(r, 5000));
}
check("Health-Wait (/api/health 200)", health?.s === 200 && health?.b?.ok === true, `status=${health?.s}`);
const ready = await fetch(BASE + "/api/ready", { signal: AbortSignal.timeout(REQ_MS) }).then(async (r) => ({ s: r.status, b: await r.json().catch(() => null) })).catch(() => null);
check("Ready (DB ehrlich)", ready?.b?.ok === true && ready?.b?.checks?.database === true, `status=${ready?.s} db=${ready?.b?.checks?.database}`, true);
const login = await fetch(`${BASE}/api/trpc/account.login?batch=1`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(REQ_MS), body: JSON.stringify({ "0": { json: { email: "smoke@test.local", password: "falsch-smoke" } } }) }).then(async (r) => ({ s: r.status, b: await r.json().catch(() => null) })).catch(() => null);
check("Smoke Login-401", login?.s === 401 && login?.b?.[0]?.error?.json?.data?.code === "UNAUTHORIZED", `status=${login?.s}`);
const blocking = checks.filter((c) => !c.warnOnly && !c.ok);
console.log(blocking.length === 0 ? "DEPLOY-GRUEN: Health+Smoke bestanden (Ready-Warnung ggf. pruefen)." : `DEPLOY-ROT: ${blocking.length} blockierender Check(s).`);
process.exit(blocking.length === 0 ? 0 : 1);
