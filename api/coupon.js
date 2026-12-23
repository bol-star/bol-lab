// 직육면체 실험실 선물 코드(쿠폰) 서버 — Vercel 함수 + Upstash Redis(REST)
// 한 코드는 딱 한 번만 쓸 수 있어요. 관리자 기능은 ADMIN_PIN(Vercel 환경 변수)이 맞아야 해요.
const crypto = require('crypto');

const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 헷갈리는 0 O 1 I L 은 빼요
const TYPES = { pt: 1000, hint: 100, hintReset: 20, chance: 50, skip: 20 }; // 한 코드에 넣을 수 있는 최대 수량
const KV_URL = () => (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const KV_TOKEN = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

async function kv(cmds) {
  const res = await fetch(KV_URL() + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + KV_TOKEN(), 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!res.ok) throw new Error('storage ' + res.status);
  const out = await res.json();
  return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const one = async cmd => (await kv([cmd]))[0];
const toObj = arr => { const o = {}; for (let i = 0; arr && i < arr.length; i += 2) o[arr[i]] = arr[i + 1]; return o; };

function makeCode() {
  for (;;) {
    let s = '';
    for (let i = 0; i < 6; i++) s += ALPH[crypto.randomInt(ALPH.length)];
    if (/[A-Z]/.test(s) && /[0-9]/.test(s)) return s; // 알파벳과 숫자가 모두 들어가게
  }
}
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return {}; }
}
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
function ipOf(req) {
  const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return f || (req.socket && req.socket.remoteAddress) || 'x';
}
async function limited(key, max, sec) {
  const n = await one(['INCR', key]);
  if (n === 1) await one(['EXPIRE', key, String(sec)]);
  return n > max;
}
function pinOk(given) {
  const want = process.env.ADMIN_PIN || '';
  const a = Buffer.from(String(given || '')), b = Buffer.from(want);
  return want.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Pin');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { ok: false, msg: 'POST로 보내 주세요.' });
  if (!KV_URL() || !KV_TOKEN()) return send(res, 503, { ok: false, msg: '코드 저장소가 아직 연결되지 않았어요.' });

  const body = await readBody(req), action = body.action, ip = ipOf(req);
  try {
    if (action === 'redeem') {
      if (await limited('rl:r:' + ip, 30, 600)) return send(res, 429, { ok: false, msg: '너무 많이 시도했어요. 10분 뒤에 다시 해 주세요.' });
      const code = cleanCode(body.code), rid = String(body.rid || '').slice(0, 40);
      if (code.length !== 6) return send(res, 400, { ok: false, msg: '코드는 알파벳과 숫자 6자리예요.' });
      if (!rid) return send(res, 400, { ok: false, msg: '다시 눌러 주세요.' });
      const c = toObj(await one(['HGETALL', 'cp:' + code]));
      if (!c.t) return send(res, 404, { ok: false, msg: '없는 코드예요. 글자를 다시 확인해 주세요.' });
      if (c.canceled) return send(res, 410, { ok: false, msg: '선생님이 취소한 코드예요.' });
      const won = await one(['HSETNX', 'cp:' + code, 'used', rid]);
      if (won === 1) { await one(['HSET', 'cp:' + code, 'usedAt', String(Date.now())]); return send(res, 200, { ok: true, t: c.t, n: +c.n }); }
      if (c.used === rid || (await one(['HGET', 'cp:' + code, 'used'])) === rid) return send(res, 200, { ok: true, t: c.t, n: +c.n, again: true });
      return send(res, 409, { ok: false, msg: '이미 사용한 코드예요. 한 코드는 한 번만 쓸 수 있어요.' });
    }

    // ---- 여기부터 관리자 기능 ----
    if (!process.env.ADMIN_PIN) return send(res, 503, { ok: false, msg: '관리자 비밀번호(ADMIN_PIN)가 아직 설정되지 않았어요.' });
    if (await limited('rl:a:' + ip, 60, 600)) return send(res, 429, { ok: false, msg: '잠시 뒤에 다시 해 주세요.' });
    if (!pinOk(req.headers['x-admin-pin'])) {
      await one(['INCR', 'rl:a:' + ip]);
      return send(res, 401, { ok: false, msg: '관리자 비밀번호가 맞지 않아요.' });
    }
    if (action === 'ping') return send(res, 200, { ok: true });

    if (action === 'create') {
      const t = body.type, max = TYPES[t];
      const n = Math.floor(+body.n), count = Math.floor(+body.count || 1);
      if (!max) return send(res, 400, { ok: false, msg: '선물 종류를 골라 주세요.' });
      if (!(n >= 1 && n <= max)) return send(res, 400, { ok: false, msg: `수량은 1부터 ${max}까지예요.` });
      if (!(count >= 1 && count <= 40)) return send(res, 400, { ok: false, msg: '한 번에 1개부터 40개까지 만들 수 있어요.' });
      const memo = String(body.memo || '').slice(0, 30), out = [], now = Date.now();
      for (let k = 0; k < count; k++) {
        let code;
        for (let tries = 0; tries < 20; tries++) {
          const c = makeCode();
          if ((await one(['HSETNX', 'cp:' + c, 'at', String(now)])) === 1) { code = c; break; }
        }
        if (!code) return send(res, 500, { ok: false, msg: '코드를 만들지 못했어요. 다시 눌러 주세요.' });
        await kv([['HSET', 'cp:' + code, 't', t, 'n', String(n), 'memo', memo], ['ZADD', 'cp:list', String(now), code]]);
        out.push({ code, t, n, memo, at: now });
      }
      await one(['ZREMRANGEBYRANK', 'cp:list', '0', '-1001']); // 목록은 최근 1000개까지
      return send(res, 200, { ok: true, coupons: out });
    }

    if (action === 'list') {
      // view: 'active'(발행한 쿠폰, 최근 300장) 또는 'archive'(보관함, 200장씩)
      const arch = body.view === 'archive', key = arch ? 'cp:arch' : 'cp:list';
      const off = arch ? Math.max(0, Math.min(5000, Math.floor(+body.offset || 0))) : 0, lim = arch ? 200 : 300;
      const [codes, nList, nArch] = await kv([['ZREVRANGE', key, String(off), String(off + lim - 1)], ['ZCARD', 'cp:list'], ['ZCARD', 'cp:arch']]);
      const total = { list: +nList || 0, arch: +nArch || 0 };
      if (!codes || !codes.length) return send(res, 200, { ok: true, coupons: [], total, more: false });
      const rows = await kv(codes.map(c => ['HGETALL', 'cp:' + c]));
      return send(res, 200, { ok: true, total, more: off + codes.length < (arch ? total.arch : total.list), coupons: rows.map((r, i) => { const o = toObj(r); return { code: codes[i], t: o.t, n: +o.n, memo: o.memo || '', at: +o.at || 0, usedAt: +o.usedAt || 0, used: !!o.used, canceled: +o.canceled || 0 }; }) });
    }

    if (action === 'archive') {
      // 사용했거나 취소한 쿠폰을 목록에서 보관함으로 옮겨요. 코드 기록은 그대로 남아서 다시 쓸 수 없어요.
      const codes = [...new Set((Array.isArray(body.codes) ? body.codes : []).map(cleanCode).filter(c => c.length === 6))].slice(0, 300);
      if (!codes.length) return send(res, 400, { ok: false, msg: '정리할 쿠폰이 없어요.' });
      const info = await kv(codes.flatMap(c => [['HMGET', 'cp:' + c, 'used', 'canceled'], ['ZSCORE', 'cp:list', c]]));
      const mv = [];
      codes.forEach((c, i) => { const f = info[2 * i] || [], sc = info[2 * i + 1]; if (sc != null && (f[0] || f[1])) mv.push([c, sc]); });
      if (mv.length) await kv([...mv.map(([c, sc]) => ['ZADD', 'cp:arch', String(sc), c]), ['ZREM', 'cp:list', ...mv.map(x => x[0])], ['ZREMRANGEBYRANK', 'cp:arch', '0', '-5001']]);
      return send(res, 200, { ok: true, moved: mv.length });
    }

    if (action === 'cancel') {
      const code = cleanCode(body.code), c = toObj(await one(['HGETALL', 'cp:' + code]));
      if (!c.t) return send(res, 404, { ok: false, msg: '없는 코드예요.' });
      if (c.used) return send(res, 409, { ok: false, msg: '이미 사용한 코드는 취소할 수 없어요.' });
      await one(['HSET', 'cp:' + code, 'canceled', String(Date.now())]);
      return send(res, 200, { ok: true });
    }
    return send(res, 400, { ok: false, msg: '알 수 없는 요청이에요.' });
  } catch (e) {
    return send(res, 500, { ok: false, msg: '서버에 잠깐 문제가 생겼어요. 다시 해 주세요.' });
  }
};
