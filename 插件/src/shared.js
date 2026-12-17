// 各处共用的小工具。经典脚本（非 module），后台用 importScripts 引入，
// 内容脚本和弹窗按顺序 <script> 引入，共享一个全局作用域。
/* global SHIPDESK_RECIPES */

const SHIPDESK = {
  VERSION: chrome.runtime.getManifest().version,
  ENDPOINT: "http://127.0.0.1:43728",
  // 配对会话令牌仅存于 storage.session，重启浏览器或重启发版台桌面端即失效，不落盘。
  KEY_SESSION: "shipdeskSession",
  // 采集草稿（按商店）和「从助手跳过来自动打开面板」的标记。
  KEY_DRAFT: (storeId) => `draft:${storeId}`,
  KEY_PENDING: "pendingStore",

  verificationLabel(code) {
    const map = {
      invalid_credentials: "鉴权失败，请核对凭据是否完整或已重置",
      application_not_found: "目标应用不存在，或当前开发者账号没有该包名的访问权限",
      network_unavailable: "桌面端网络检查失败，请确认本机网络可访问商店接口",
      credential_mismatch: "账号凭据与目标应用包名/App ID 不匹配",
      credentials_unavailable: "凭据或密钥文件格式有误，无法读取",
      rejected: "商店平台拒绝访问，请确认接口权限已开通",
      unsupported_credential_method: "当前凭据方式不支持只读验证，保存后可在发布时使用",
    };
    return map[code] || code || "核验未通过，请在发版台桌面端「商店账号」查看详情";
  },

  errorHint(message) {
    const m = String(message || "");
    if (/无法连接本机发版台|Failed to fetch/i.test(m)) return "请确认已启动发版台（ShipDesk）桌面端，且本机桥接端口 43728 正常运行。";
    if (/请重新连接桌面端|配对码无效|连接已更改/.test(m)) return "请打开发版台桌面端「本地设置 → 生成一次性配对码」，在助手中重新输入配对。";
    if (/用户取消了导入/.test(m)) return "你在发版台桌面端取消了本次加密导入，如需保存可再次点击提交。";
    if (/查找任务已变更|过期/.test(m)) return "桌面端的「从浏览器获取配置」任务已更新或超时，请刷新任务或重新发起。";
    if (/包名|Bundle ID/i.test(m)) return "发版台要求按应用包名匹配账号，请先填写或选择目标应用包名。";
    if (/应用宝需要 App ID/.test(m)) return "请在应用宝应用列表页采集应用，或在下方选择/手动填写对应包名的 App ID。";
    if (/填齐当前渠道/.test(m)) return "请确认必填的密钥字段或密钥文件（如小米公钥证书、华为服务账号 JSON）已全部就绪。";
    return "";
  },

  maskSecret(v) {
    const s = String(v || "");
    if (s.length <= 8) return "••••••••";
    return s.slice(0, 3) + "••••••" + s.slice(-3);
  },

  recipeForUrl(url) {
    let host = "";
    try { host = new URL(url).hostname; } catch { return null; }
    return SHIPDESK_RECIPES.find((r) => r.hostRe.test(host)) || null;
  },

  recipeById(id) {
    if (!id) return null;
    const key = String(id).toLowerCase().trim();
    const alias = {
      harmony: "huawei",
      harmonyos: "huawei",
      hongmeng: "huawei",
      google: "google_play",
      googleplay: "google_play",
      play: "google_play",
      apple: "app_store",
      ios: "app_store",
      appstore: "app_store",
    };
    const targetId = alias[key] || key;
    return SHIPDESK_RECIPES.find((r) => r.id === targetId) || null;
  },

  // 判断桌面端下发的任务平台是否属于当前配方（华为后台同时支持 huawei 和 harmony）。
  taskMatchesRecipe(task, recipe) {
    if (!task || !recipe) return false;
    if (task.platform === recipe.id) return true;
    return Array.isArray(recipe.platforms) && recipe.platforms.some((p) => p.id === task.platform);
  },

  // 将二进制 DER 证书（首字节 0x30）转换为标准 PEM，文本文件直接返回 UTF-8 字符串。
  bytesToCredentialText(bytes, key) {
    if (!bytes || !bytes.length) return "";
    if (bytes.length > 65536) throw new Error("凭据文件不能超过 64 KB");
    if (key === "publicKey" && bytes[0] === 0x30) {
      let binary = "";
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const encoded = btoa(binary).match(/.{1,64}/g).join("\n");
      return "-----BEGIN CERTIFICATE-----\n" + encoded + "\n-----END CERTIFICATE-----";
    }
    return new TextDecoder("utf-8").decode(bytes);
  },

  base64ToBytes(b64) {
    const binary = atob(String(b64 || ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  },

  async readCredentialFile(file, key) {
    if (file.size > 65536) throw new Error("凭据文件不能超过 64 KB");
    const buf = await file.arrayBuffer();
    return SHIPDESK.bytesToCredentialText(new Uint8Array(buf), key);
  },

  send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(r || { ok: false, error: "后台没有响应" });
        });
      } catch (e) {
        resolve({ ok: false, error: e.message || String(e) });
      }
    });
  },
};
