// 后台 service worker：保管本机发版台会话令牌、与 127.0.0.1:43728 桌面端桥接通信、
// 打开商店后台、注入下载捕获钩子。
// 扩展里所有发往发版台的请求均在此发起，浏览器会自动附带 chrome-extension:// Origin。
/* global SHIPDESK, SHIPDESK_RECIPES */
importScripts("recipes.js", "shared.js");

// 采集草稿放 storage.session，内容脚本需要直接读写，先放开访问级别。
chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" }).catch(() => {});

async function getSession() {
  const { [SHIPDESK.KEY_SESSION]: s } = await chrome.storage.session.get(SHIPDESK.KEY_SESSION);
  return s && s.token ? s : null;
}

async function clearSession() {
  await chrome.storage.session.remove(SHIPDESK.KEY_SESSION);
}

function publicSession(s) {
  return s ? { endpoint: SHIPDESK.ENDPOINT, pairedAt: s.pairedAt } : null;
}

// 向发版台本机桥接发起 POST JSON 请求。
async function deskFetch(route, body = {}, opts = {}) {
  const session = opts.token ? { token: opts.token } : await getSession();
  if (!opts.anonymous && !session) {
    return { ok: false, status: 0, error: "还没连接发版台，请在发版台桌面端「本地设置」生成一次性配对码后连接" };
  }
  const headers = { "Content-Type": "application/json" };
  if (session && session.token) headers.Authorization = `Bearer ${session.token}`;
  let res;
  try {
    res = await fetch(SHIPDESK.ENDPOINT + route, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs || 5000),
    });
  } catch {
    return { ok: false, status: 0, offline: true, error: "无法连接本机发版台，请检查桌面端是否正在运行。" };
  }
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON */ }
  if (!res.ok) {
    if (res.status === 401 && !opts.anonymous) await clearSession();
    return { ok: false, status: res.status, error: (data && data.error) || `HTTP ${res.status}` };
  }
  return { ok: true, status: res.status, data };
}

const handlers = {
  async state() {
    const s = await getSession();
    if (!s) {
      return { ok: true, version: SHIPDESK.VERSION, paired: null, task: null, apps: [], offline: false };
    }
    const st = await deskFetch("/status", {}, { token: s.token });
    if (!st.ok) {
      if (st.offline) {
        return { ok: true, version: SHIPDESK.VERSION, paired: publicSession(s), task: null, apps: [], offline: true, error: st.error };
      }
      return { ok: true, version: SHIPDESK.VERSION, paired: null, task: null, apps: [], expired: true, error: st.error };
    }
    let task = (st.data && st.data.task) || null;
    if (task === null) {
      const cap = await deskFetch("/capture", {}, { token: s.token });
      if (cap.ok && cap.data) task = cap.data.task || null;
    }
    const appsRes = await deskFetch("/apps", {}, { token: s.token });
    const apps = appsRes.ok && appsRes.data && Array.isArray(appsRes.data.apps) ? appsRes.data.apps : [];
    return { ok: true, version: SHIPDESK.VERSION, paired: publicSession(s), task, apps, offline: false };
  },

  async pair({ code }) {
    const clean = String(code || "").trim();
    if (!clean) return { ok: false, error: "请输入发版台桌面端生成的配对码" };
    const r = await deskFetch("/pair", { code: clean }, { anonymous: true });
    if (!r.ok) return r;
    if (!r.data || !r.data.token) return { ok: false, error: "配对响应缺少会话令牌" };
    const rec = { token: r.data.token, pairedAt: Date.now() };
    await chrome.storage.session.set({ [SHIPDESK.KEY_SESSION]: rec });
    const cap = await deskFetch("/capture", {}, { token: rec.token });
    const appsRes = await deskFetch("/apps", {}, { token: rec.token });
    return {
      ok: true,
      paired: publicSession(rec),
      task: cap.ok && cap.data ? cap.data.task || null : null,
      apps: appsRes.ok && appsRes.data && Array.isArray(appsRes.data.apps) ? appsRes.data.apps : [],
    };
  },

  async unpair() {
    const s = await getSession();
    if (s) await deskFetch("/unlink", {}, { token: s.token }).catch(() => {});
    await chrome.storage.session.clear();
    return { ok: true };
  },

  async capture() {
    const r = await deskFetch("/capture", {});
    if (!r.ok) return r;
    return { ok: true, task: (r.data && r.data.task) || null };
  },

  async apps() {
    const r = await deskFetch("/apps", {});
    if (!r.ok) return r;
    const list = r.data && Array.isArray(r.data.apps) ? r.data.apps : [];
    return { ok: true, apps: list };
  },

  // 向发版台桌面端提交账号材料，等待用户在桌面端确认加密导入并执行只读验证。
  async submit({ platform, label, packageName, appId, binarySeq, fields, files, taskId }) {
    const payload = {
      platform,
      label: label || "",
      packageName: String(packageName || "").trim(),
      appId: String(appId || "").trim(),
      binarySeq: String(binarySeq || "").trim(),
      fields: fields || {},
      files: files || {},
    };
    if (taskId) payload.taskId = taskId;
    const r = await deskFetch("/import", payload, { timeoutMs: 180000 });
    if (!r.ok) return r;
    return {
      ok: true,
      account: {
        label: r.data && r.data.label,
        verification: (r.data && r.data.verification) || null,
      },
    };
  },

  async openConsole({ store, url }) {
    const recipe = SHIPDESK.recipeById(store);
    const targetUrl = (recipe && recipe.console) || url;
    if (!targetUrl) return { ok: false, error: "未知商店 " + store };
    if (recipe) {
      await chrome.storage.session.set({ [SHIPDESK.KEY_PENDING]: recipe.id });
    }
    const tab = await chrome.tabs.create({ url: targetUrl });
    return { ok: true, tabId: tab.id };
  },

  // 在后台页面（含同源 iframe）的主世界里挂一个下载钩子：blob / <a download> /
  // 带 attachment 的 fetch 与 XHR 一旦发生，就把文件内容 postMessage 给内容脚本，
  // 面板据此自动填好文件字段（支持华为 JSON 和小米 DER/PEM 公钥证书）。
  async injectHook(_msg, sender) {
    const tabId = sender && sender.tab && sender.tab.id;
    if (!tabId) return { ok: false, error: "no tab" };
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: "MAIN", func: downloadHook });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  },

  async openPanel({ tabId }) {
    try { await chrome.tabs.sendMessage(tabId, { type: "open-panel" }); return { ok: true }; }
    catch { return { ok: false, error: "这个页面上没有助手面板，刷新一下再试" }; }
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && handlers[msg.type];
  if (!h) { sendResponse({ ok: false, error: "unknown message " + (msg && msg.type) }); return false; }
  h(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true;
});

// 在商店后台页面上给图标点个绿点，提示「这里有发版台助手」。
function updateBadge(tabId, url) {
  const on = url && SHIPDESK.recipeForUrl(url);
  chrome.action.setBadgeText({ tabId, text: on ? "●" : "" });
  if (on) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#18E299" });
    chrome.action.setTitle({ tabId, title: `发版台助手 · ${on.cn}后台` });
  }
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.status === "complete" || info.url) updateBadge(tabId, tab.url); });
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try { const t = await chrome.tabs.get(tabId); updateBadge(tabId, t.url); } catch { /* 无权限的页面拿不到 url */ }
});

// 主世界里跑的下载钩子。只在页面自己发起下载时读一份副本，不改变原有行为。
// 限制 2MB 以内，同时支持文本（JSON/PEM）和二进制证书（DER .cer/.crt）。
function downloadHook() {
  if (window.__shipdeskDownloadHook) return;
  window.__shipdeskDownloadHook = true;
  const MAX = 2 * 1024 * 1024;
  const isBinaryCert = (name, mime) => /\.(cer|crt|der)(\?|$)/i.test(name || "") || /x509|pkix|pkcs/i.test(mime || "");
  const emit = (payload) => {
    try { window.postMessage({ source: "shipdesk-assistant-hook", type: "download", ...payload }, "*"); } catch { /* ignore */ }
  };
  const bufToBase64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };
  const readBlob = (blob, name) => {
    try {
      if (!blob || blob.size > MAX) return;
      const mime = String(blob.type || "");
      const safeName = String(name || "");
      if (isBinaryCert(safeName, mime)) {
        blob.arrayBuffer().then((buf) => emit({ name: safeName, mime, encoding: "base64", data: bufToBase64(buf) }));
      } else {
        blob.text().then((text) => emit({ name: safeName, mime, encoding: "text", text }));
      }
    } catch { /* ignore */ }
  };
  const blobs = new Map();
  const origCreate = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const url = origCreate.call(this, obj);
    try { if (obj instanceof Blob) blobs.set(url, obj); } catch { /* ignore */ }
    return url;
  };
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      const href = String(this.href || "");
      const name = this.download || href.split("/").pop().split("?")[0];
      if (blobs.has(href)) readBlob(blobs.get(href), name);
      else if (/^https?:/.test(href) && (this.download || /\.(json|cer|crt|pem|pub|p8|key)(\?|$)/i.test(href))) {
        fetch(href, { credentials: "include" }).then((r) => r.blob()).then((b) => readBlob(b, name)).catch(() => {});
      }
    } catch { /* ignore */ }
    return origClick.apply(this, arguments);
  };
  const isAttachment = (cd, ct) => /attachment/i.test(cd || "") || /octet-stream|x509|pkix/i.test(ct || "");
  const nameFrom = (cd, url) => {
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(cd || "");
    return m ? decodeURIComponent(m[1]) : String(url || "").split("/").pop().split("?")[0];
  };
  const origFetch = window.fetch;
  window.fetch = async function (input) {
    const r = await origFetch.apply(this, arguments);
    try {
      const cd = r.headers.get("content-disposition");
      const ct = r.headers.get("content-type");
      if (isAttachment(cd, ct)) r.clone().blob().then((b) => readBlob(b, nameFrom(cd, typeof input === "string" ? input : input.url)));
    } catch { /* ignore */ }
    return r;
  };
  const XO = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) {
    this.addEventListener("load", function () {
      try {
        const cd = this.getResponseHeader("content-disposition");
        const ct = this.getResponseHeader("content-type");
        if (!isAttachment(cd, ct)) return;
        const name = nameFrom(cd, u);
        const res = this.response;
        if (typeof res === "string") emit({ name, mime: String(ct || ""), encoding: "text", text: res });
        else if (res instanceof Blob) readBlob(res, name);
        else if (res instanceof ArrayBuffer) emit({ name, mime: String(ct || ""), encoding: "base64", data: bufToBase64(res) });
      } catch { /* ignore */ }
    });
    return XO.apply(this, arguments);
  };
}

// 浏览器层面的下载（页面直接跳到一个 URL、或钩子没覆盖到的路径）：把 URL 和文件名
// 告诉活跃标签页的内容脚本，由它带着页面 cookie 再取一份内容。
chrome.downloads.onCreated.addListener((item) => {
  const url = item.finalUrl || item.url || "";
  if (!/^https?:/.test(url)) return;
  if (!/\.(json|cer|crt|pem|pub|p8|key)(\?|$)/i.test(item.filename || url)) return;
  chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: "download-created", url, filename: item.filename || "" }).catch(() => {});
  });
});
