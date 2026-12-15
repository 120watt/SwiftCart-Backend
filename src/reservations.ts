import { config, HttpError, pool, redis } from "./infra.js";

// A Redis hold protects only the interval before SQL commit. Unsettled holds can
// temporarily understate stock. A version check rejects out-of-order snapshots.
const script = `
local state, deadlines = KEYS[1], KEYS[2]
local op, id, qty, ttl = ARGV[1], ARGV[2], tonumber(ARGV[3]), tonumber(ARGV[4])
local t = redis.call('TIME')
local now = t[1]*1000 + math.floor(t[2]/1000)
-- If only the deadline index was evicted, do not strand holds forever.
-- Invalidate the damaged projection. SQL still arbitrates any live attempts.
if redis.call('EXISTS',deadlines)==0 and tonumber(redis.call('HGET',state,'held') or '0')>0 then
 redis.call('DEL',state)
end
local function remove(key)
 local units=redis.call('HGET',state,key)
 if units then
  redis.call('HINCRBY',state,'held',-tonumber(units))
  redis.call('HDEL',state,key)
 end
 redis.call('ZREM',deadlines,key)
end
local expired = redis.call('ZRANGEBYSCORE',deadlines,'-inf',now,'LIMIT',0,256)
for _,key in ipairs(expired) do remove(key) end
if op=='sync' then
 if tonumber(ARGV[5]) >= tonumber(redis.call('HGET',state,'rev') or '-1') then
  redis.call('HSET',state,'rev',ARGV[5],'stock',qty,'refreshed',now)
 end
 if id~='' then remove(id) end
 for i=6,#ARGV do remove(ARGV[i]) end
 redis.call('DEL',KEYS[3])
 return #expired
end
if op=='release' then remove(id) return #expired end
if not qty or qty < 1 or qty > 100 or qty ~= math.floor(qty) then return -2 end
local fresh = redis.call('HGET',state,'refreshed')
if not fresh or now-tonumber(fresh)>5000 then return -1 end
local existing=redis.call('HGET',state,id)
if existing then return tonumber(existing)==qty and 1 or -2 end
local free=tonumber(redis.call('HGET',state,'stock'))-tonumber(redis.call('HGET',state,'held') or '0')
if free < qty then return 0 end
redis.call('HSET',state,id,qty)
redis.call('HINCRBY',state,'held',qty)
redis.call('ZADD',deadlines,now+ttl,id)
return 1
`;
// ioredis uses EVALSHA on a warm connection and reloads after NOSCRIPT.
redis.defineCommand("inventoryChange", { numberOfKeys: 3, lua: script });
const inventoryRedis = redis as typeof redis & {
  inventoryChange(...args: (number | string)[]): Promise<number>;
};
type Snapshot = { available: number; revision: string };
async function change(
  product: number,
  op: string,
  id: string | string[],
  quantity: number,
  revision = "0",
) {
  try {
    return Number(
      await inventoryRedis.inventoryChange(
        "stock:" + product,
        "expires:" + product,
        "product:" + product,
        op,
        Array.isArray(id) ? id[0] : id,
        quantity,
        config.reservationMs,
        revision,
        ...(Array.isArray(id) ? id.slice(1) : []),
      ),
    );
  } catch {
    throw new HttpError(503, "RESERVATION_UNAVAILABLE");
  }
}
export async function syncStock(
  product: number,
  id: string | string[] = "",
  snapshot?: Snapshot,
) {
  const row =
    snapshot ??
    (
      await pool.query<Snapshot>(
        "SELECT available,revision FROM inventory WHERE product_id=$1",
        [product],
      )
    ).rows[0];
  if (!row) throw new HttpError(404, "PRODUCT_NOT_FOUND");
  return change(product, "sync", id, row.available, row.revision);
}
// Share a cold projection refresh only. Every hold still passes through Lua.
const refreshing = new Map<number, Promise<number>>();
async function refresh(product: number) {
  const inflight = refreshing.get(product);
  if (inflight) return inflight;
  const task = syncStock(product);
  refreshing.set(product, task);
  try {
    return await task;
  } finally {
    refreshing.delete(product);
  }
}
export async function reserve(product: number, id: string, quantity: number) {
  let result = await change(product, "reserve", id, quantity);
  if (result === -1) {
    await refresh(product);
    result = await change(product, "reserve", id, quantity);
  }
  if (result === -2) throw new HttpError(400, "INVALID_QUANTITY");
  if (result < 0) throw new HttpError(503, "RESERVATION_UNAVAILABLE");
  return result === 1;
}
export function release(product: number, id: string) {
  return change(product, "release", id, 0);
}
