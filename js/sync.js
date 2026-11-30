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
  async function deriveFamilyKey(pass) {
    const base = await crypto.subtle.importKey("raw", te.encode(pass), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: te.encode("laicai:family"), iterations: ITER }, base, 256);
    return b64(new Uint8Array(bits));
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
    available, normUser, deriveKeys, deriveFamilyKey, encrypt, decrypt, ApiError,
    login: (s) => call("POST", "/login", { user: s.user, auth: s.auth }),
    save: (s, payload, base) => call("PUT", "/data", Object.assign({ user: s.user, auth: s.auth, base }, payload)),
    // 家庭共享：上传自己的共享档案（payload 为空 = 停止共享）、取名单里其他人的
    share: (s, payload) => call("PUT", "/share", Object.assign({ user: s.user, auth: s.auth }, payload || { data: "" })),
    shared: (s) => call("POST", "/shared", { user: s.user, auth: s.auth }),
  };
})(typeof self !== "undefined" ? self : this);
