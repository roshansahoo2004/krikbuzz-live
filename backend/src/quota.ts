import { randomUUID } from "node:crypto";
import type { redisClient } from "./app.js";

export const safeguard = "openai/gpt-oss-safeguard-20b";
export type Budget = { rpm: number; rpd: number; tpm: number; tpd: number };
// Admission ceilings from the published free plan. Groq's normal headers
// only describe RPD and TPM. Keep observed values separate from estimates.
export function ceilings(model: string): Budget {
  // These are local safety budgets, not claimed account entitlements.
  if (model.startsWith("gemini:"))
    return { rpm: 5, rpd: 100, tpm: 16000, tpd: 300000 };
  if (model.startsWith("openrouter:"))
    return { rpm: 20, rpd: 50, tpm: 16000, tpd: 150000 };
  return {
    rpm: model === safeguard ? 3 : 10,
    rpd: 100,
    tpm: model === safeguard ? 2000 : 8000,
    tpd: 200000,
  };
}
export function duration(raw: string | null) {
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Math.ceil(Number(raw) * 1000);
  if (!/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(raw)) return null;
  const units: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60000,
    h: 3600000,
    d: 86400000,
  };
  let total = 0;
  for (const part of raw.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g))
    total += Number(part[1]) * units[part[2]!]!;
  return Math.ceil(total);
}
export function readLimits(headers: Headers, now = Date.now()) {
  function number(name: string) {
    const v = headers.get("x-ratelimit-" + name);
    return v && /^\d+$/.test(v) ? Number(v) : null;
  }
  function reset(name: string) {
    const ms = duration(headers.get("x-ratelimit-reset-" + name));
    return ms === null ? null : now + ms;
  }
  const retry = headers.get("retry-after");
  const retryAfterMs =
    duration(retry) ??
    (retry && Number.isFinite(Date.parse(retry))
      ? Math.max(0, Date.parse(retry) - now)
      : null);
  return {
    rpd: number("limit-requests"),
    remainingRequests: number("remaining-requests"),
    requestResetAt: reset("requests"),
    tpm: number("limit-tokens"),
    remainingTokens: number("remaining-tokens"),
    tokenResetAt: reset("tokens"),
    retryAfterMs,
    observedAt: now,
  };
}
export type Limits = ReturnType<typeof readLimits>;
export function retryDelay(l: Limits, dimension: string, now = Date.now()) {
  if (l.retryAfterMs !== null) return Math.max(1000, l.retryAfterMs);
  if (dimension === "rpd" || l.remainingRequests === 0)
    return Math.max(1000, (l.requestResetAt ?? now + 86400000) - now);
  if (dimension === "tpd") return 86400000;
  if (dimension === "rpm") return 60000;
  return Math.max(1000, (l.tokenResetAt ?? now + 60000) - now);
}

// One atomic reservation per HTTP attempt, using Redis time across processes.
// A hash holds at most the daily admission ceiling of 100 outstanding entries.
// A crashed caller's provisional token charge expires with its reservation.
const reserve = `
local key,gate,bg,verify=unpack(KEYS)
local id,estimate,background,rpm,rpd,tpm,tpd,pace=unpack(ARGV)
local clock=redis.call('TIME')
local now=clock[1]*1000+math.floor(clock[2]/1000)
local slots=redis.call('HGETALL',key)
local rm,rd,tm,td=0,0,0,0
local minute,day=60000,86400000
for i=1,#slots,2 do
 local entry=cjson.decode(slots[i+1])
 local age=now-entry[1]
 if age>=86400000 then redis.call('HDEL',key,slots[i])
 else
   rd=rd+1 td=td+entry[2] day=math.min(day,86400000-age)
   if age<60000 then
    rm=rm+1 tm=tm+entry[2] minute=math.min(minute,60000-age)
   end
 end
end
local delay=math.max(0,redis.call('PTTL',gate))
local backgroundOnly=background=='1'
if backgroundOnly then
 delay=math.max(delay,redis.call('PTTL',bg),redis.call('PTTL',verify))
 rpm=tonumber(rpm)-1 rpd=tonumber(rpd)-10
 tpm=tonumber(tpm)-1000 tpd=tonumber(tpd)-20000
end
if rd>=tonumber(rpd) or td+tonumber(estimate)>tonumber(tpd) then delay=math.max(delay,day) end
if rm>=tonumber(rpm) or tm+tonumber(estimate)>tonumber(tpm) then delay=math.max(delay,minute) end
if delay==0 and id~='' then
 redis.call('HSET',key,id,cjson.encode({now,tonumber(estimate)}))
 redis.call('PEXPIRE',key,86400000)
 if backgroundOnly then redis.call('SET',bg,'pace','PX',pace) end
end
return {delay,rm,rd,tm,td,redis.call('PTTL',gate),redis.call('PTTL',bg)}
`;
const settle = `
local key,gate,bg=unpack(KEYS)
local id,actual,cooldown,hold=unpack(ARGV)
local entry=redis.call('HGET',key,id)
if entry and tonumber(actual)>0 then
 redis.call('HSET',key,id,cjson.encode({cjson.decode(entry)[1],tonumber(actual)}))
end
local function extend(k,ms)
 if ms>0 and redis.call('PTTL',k)<ms then redis.call('SET',k,'hold','PX',ms) end
end
extend(gate,tonumber(cooldown))
extend(bg,tonumber(hold))
return 1
`;
type Redis = ReturnType<typeof redisClient>;
export class Quota {
  constructor(
    private redis: Redis,
    private prefix = "krikbuzz:{groq}:",
  ) {}
  async diagnostic(model: string, event: object) {
    await this.redis.set(
      this.prefix + model + ":lastError",
      JSON.stringify(event),
      { EX: 3600 },
    );
  }
  private keys(model: string) {
    const key = this.prefix + model;
    // All free variants draw on one account-wide request budget.
    const pool = model.startsWith("openrouter:")
      ? this.prefix + "openrouter:free"
      : key;
    return [
      pool + ":calls",
      key + ":pause",
      key + ":background",
      this.prefix + "verify",
    ];
  }
  async admission(
    model: string,
    background: boolean,
    estimate: number,
    id = "",
    pace = 12000,
  ) {
    const b = ceilings(model);
    const [delay, rpm, rpd, tpm, tpd, blocked, held] = (await this.redis.eval(
      reserve,
      {
        keys: this.keys(model),
        arguments: [
          id,
          estimate,
          Number(background),
          b.rpm,
          b.rpd,
          b.tpm,
          b.tpd,
          pace,
        ].map(String),
      },
    )) as number[];
    if (!Number.isFinite(delay)) throw Error("Quota unavailable");
    return {
      delay: delay!,
      rpm,
      rpd,
      tpm,
      tpd,
      circuitMs: Math.max(0, blocked!),
      backgroundMs: Math.max(0, held!),
    };
  }
  async observed(model: string): Promise<Limits | null> {
    const value = await this.redis.get(this.prefix + model + ":headers");
    return value ? JSON.parse(value) : null;
  }
  async record(
    model: string,
    id: string,
    actual: number,
    pause: number,
    hold: number,
    limits?: Limits,
  ) {
    await this.redis.eval(settle, {
      keys: this.keys(model),
      arguments: [id, actual, pause, hold].map(String),
    });
    if (limits)
      await this.redis.set(
        this.prefix + model + ":headers",
        JSON.stringify(limits),
        { EX: 86400 },
      );
  }
  async invalid(identity: string) {
    return (await this.redis.exists(this.prefix + "invalid:" + identity)) > 0;
  }
  async reject(identity: string) {
    await this.redis.set(this.prefix + "invalid:" + identity, "1");
  }
  async verification() {
    const key = this.prefix + "verify",
      id = randomUUID();
    if (!(await this.redis.set(key, id, { NX: true, PX: 180000 })))
      throw Error("Another verification is running");
    return () =>
      this.redis.eval(
        "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
        { keys: [key], arguments: [id] },
      );
  }
}
