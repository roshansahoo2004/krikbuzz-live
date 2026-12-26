import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const id = "kcheck" + randomUUID().replaceAll("-", "");
const secret = () => randomBytes(48).toString("base64url");
const env = {
  ...process.env,
  SITE_HOST: "localhost",
  JWT_SECRET: secret(),
  POSTGRES_PASSWORD: secret(),
  API_DB_PASSWORD: secret(),
  REDIS_PASSWORD: secret(),
  AI_ENABLED: "false",
};
for (const k of Object.keys(env))
  if (/^(VAPID_|GROQ_|GEMINI_|OPENROUTER_|COMPOSE_)/.test(k)) delete env[k];
function compose(...args) {
  const p = spawnSync(
    "docker",
    [
      "compose",
      "-p",
      id,
      "-f",
      "compose.production.yaml",
      "-f",
      "deploy/test.yaml",
      ...args,
    ],
    { env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (p.status !== 0)
    throw Error(
      "Isolated Compose check failed at " +
        args[0] +
        " " +
        args.at(-1)?.slice(0, 15),
    );
  return p.stdout.trim();
}
function api(code) {
  return compose(
    "exec",
    "-T",
    "api",
    "node",
    "--input-type=module",
    "-e",
    code,
  );
}
const current = () =>
  Number(
    api(
      'const r=await fetch("http://127.0.0.1:4000/api/matches");console.log((await r.json()).matches[0].lastSeq)',
    ),
  );
try {
  compose("config", "--quiet");
  compose("build", "migrate", "api", "edge");
  console.log("Built migration, API and static edge images");
  compose("up", "-d", "--wait", "postgres", "redis");
  compose("run", "--rm", "migrate");
  compose("up", "-d", "--wait", "api", "edge");
  console.log("Migrated a fresh isolated database, Redis and API healthy");
  assert.equal(api("console.log(process.getuid()!==0)"), "true");
  api(`
    import { Client } from "pg";
    import { randomUUID } from "node:crypto";
    import assert from "node:assert/strict";
    const client=new Client({connectionString:process.env.DATABASE_URL});
    await client.connect();
    const {rows}=await client.query(\`SELECT has_table_privilege('"Ball"','DELETE') AS remove,
      has_column_privilege('"Ball"','seq','UPDATE') AS rewrite,
      has_column_privilege('"Ball"','commentary','UPDATE') AS enhance\`);
    assert.deepEqual(rows[0],{remove:false,rewrite:false,enhance:true});
    await client.end();
    const signup=await fetch("http://api:4000/api/auth/signup",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:randomUUID()+"@example.org",password:randomUUID(),name:"Release check"})});
    assert.equal(signup.status,201);
    assert.equal((await signup.json()).user.role,"FAN");
  `);
  console.log("Restricted history grants and fan signup verified");
  const before = current();
  await sleep(4500);
  const through = current();
  assert(through > before);
  compose("restart", "api");
  compose("up", "-d", "--wait", "api");
  assert.match(compose("logs", "api"), /Shutdown complete/);
  await sleep(3000);
  const after = current();
  assert(after > through);
  // Public certificate only. Trust this test CA for this client, retain TLS validation.
  const ca = compose(
    "exec",
    "-T",
    "edge",
    "cat",
    "/data/caddy/pki/authorities/local/root.crt",
  );
  const check = api(`
 import https from "node:https";
 import WebSocket from "ws";
 import assert from "node:assert/strict";
 const tls={ca:${JSON.stringify(ca)},servername:"localhost",headers:{Host:"localhost",Origin:"https://localhost"}};
 async function get(path){
  return new Promise((resolve,reject)=>https.get("https://edge"+path,tls,r=>{
    let data="";r.on("data",d=>data+=d);r.on("end",()=>{assert.equal(r.statusCode,200);resolve(data)})
  }).on("error",reject))
 }
 assert.match(await get("/"),/Krikbuzz Live/);
 assert.match(await get("/sw.js"),/krikbuzz-shell-/);
 assert.deepEqual(JSON.parse(await get("/api/health")),{status:"ok"});
 const ws=new WebSocket("wss://edge/ws?matchId=demo&since=${before}",tls);
 let seq=${before};
 const timer=setTimeout(()=>process.exit(1),10000);
 ws.on("message",data=>{
   const ball=JSON.parse(data);assert.equal(ball.seq,++seq);
   if(seq>${after}){clearTimeout(timer);ws.close();console.log(seq)}
 });
 `);
  assert(Number(check) > after);
  console.log(
    "Non-root API, HTTPS app, worker, health and WSS verified. Before, pre-stop, restarted and replay to live",
    before,
    through,
    after,
    check,
  );
} finally {
  compose("down", "--timeout", "45");
}
