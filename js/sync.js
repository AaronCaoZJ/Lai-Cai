/*
 * 来财 · 云端同步的加密和接口
 *
 * 用户名 + 密码 → PBKDF2（SHA-256，ITER 次）派生两把互不相干的 256 位钥匙：
 *   enc  加密档案用（AES-GCM），只在浏览器里
 *   auth 登录凭证，发给服务器（caozhijun.top/api/laicai/*，代码在主站仓库 worker/src/laicai.js），服务器只存它的哈希
 * 服务器上只有密文，解不开；忘了密码，档案找不回来。
 */
(function (root) {
  "use strict";

  const ITER = 210000;
  const API = "/api/laicai";
  const te = new TextEncoder(), td = new TextDecoder();

  const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
  function b64(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  const normUser = (u) => String(u || "").trim().toLowerCase();

  async function deriveKeys(user, password) {
    user = normUser(user);
    const base = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = async (purpose) => new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: te.encode(`laicai:${purpose}:${user}`), iterations: ITER }, base, 256));
    const [auth, enc] = await Promise.all([bits("auth"), bits("enc")]);
    return { user, auth: hex(auth), key: b64(enc) };
  }

  // 家庭口令 → 共享钥匙（两个人输入同一个口令，得到同一把钥匙；固定的盐，所以口令要够长）
  // ─── 家庭共享：不用口令，账号之间用 ECDH（P-256）算出同一把钥匙 ───
  // 每个账号一对钥匙：私钥（JWK）加密存在自己的账号档案里，同一账号的设备共用；公钥公开放在共享记录里。
  async function newPair() {
    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    return {
      priv: await crypto.subtle.exportKey("jwk", kp.privateKey),
      pub: b64(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))),
    };
  }
  // 我的私钥 + 对方的公钥 → 两边相同的一把 AES 钥匙（再和两个用户名一起哈希一次）
  async function pairKey(pair, me, peer, peerPub) {
    const priv = await crypto.subtle.importKey("jwk", pair.priv, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const pub = await crypto.subtle.importKey("raw", unb64(peerPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
    const ctx = te.encode(`laicai:pair:${[normUser(me), normUser(peer)].sort().join("|")}:`);
    const buf = new Uint8Array(ctx.length + bits.length);
    buf.set(ctx); buf.set(bits, ctx.length);
    return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)));
  }
  // 共享记录：服务器要的是 base64 的 data + 16 位的 iv。data 里是 JSON（公钥和给每个人的密文），iv 只是占位
  const packShare = (obj) => ({ data: b64(te.encode(JSON.stringify(obj))), iv: b64(crypto.getRandomValues(new Uint8Array(12))) });
  function unpackShare(data) {
    try { const o = JSON.parse(td.decode(unb64(data))); return o && typeof o === "object" ? o : null; }
    catch (e) { return null; }                          // 旧版本（家庭口令）的记录：不是 JSON
  }

  const aes = (key) => crypto.subtle.importKey("raw", unb64(key), "AES-GCM", false, ["encrypt", "decrypt"]);

  async function encrypt(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aes(key), te.encode(JSON.stringify(obj)));
    return { data: b64(new Uint8Array(ct)), iv: b64(iv) };
  }

  async function decrypt(key, data, iv) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aes(key), unb64(data));
    return JSON.parse(td.decode(pt));
  }

  class ApiError extends Error {
    constructor(status, body) {
      super(body && body.error || ("HTTP " + status));
      this.status = status;
      this.body = body || {};
    }
  }

  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(API + path, {
        method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
      });
    } catch (e) {
      throw new ApiError(0, { error: "network" });
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* 404 页面等不是 JSON */ }
    if (!res.ok) throw new ApiError(res.status, data);
    return data;
  }

  // 只有从网站打开（http/https）才能用；直接双击本地 index.html 时没有服务器
  const available = () => /^https?:$/.test(location.protocol) && !!(root.crypto && crypto.subtle);

  root.LaiCaiSync = {
    available, normUser, deriveKeys, newPair, pairKey, packShare, unpackShare, encrypt, decrypt, ApiError,
    login: (s) => call("POST", "/login", { user: s.user, auth: s.auth }),
    save: (s, payload, base) => call("PUT", "/data", Object.assign({ user: s.user, auth: s.auth, base }, payload)),
    // 家庭共享：上传自己的共享档案（payload 为空 = 停止共享）、取名单里其他人的
    share: (s, payload) => call("PUT", "/share", Object.assign({ user: s.user, auth: s.auth }, payload || { data: "" })),
    shared: (s) => call("POST", "/shared", { user: s.user, auth: s.auth }),
  };
})(typeof self !== "undefined" ? self : this);
