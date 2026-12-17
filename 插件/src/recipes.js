// 每家商店一份「配方」：后台域名、入口页、前置条件、步骤、要采集的字段。
//
// 字段 key 与发版台（ShipDesk）的 extension/channels.js 及 desktop/accounts.cjs 严格一致：
//   kind:
//     text      单行明文 → fields[key]
//     secret    单行密文 → fields[key]
//     multiline 多行密文 → fields[key]
//     file-text 选文件/自动捕获 → files[key]（原始文本；小米 DER .cer 自动转为 PEM）
//
// verified: true = 已在真实后台跑通，才会在页面上展示助手入口。
const SHIPDESK_RECIPES = [
  {
    id: "huawei", verified: true, cn: "华为", product: "AppGallery Connect",
    hostRe: /(^|\.)developer\.huawei\.com$/,
    console: "https://developer.huawei.com/consumer/cn/service/josp/agc/index.html#/ups/9249519184595983326",
    platforms: [
      { id: "huawei", label: "华为应用市场 (Android)" },
      { id: "harmony", label: "鸿蒙市场 (HarmonyOS)" },
    ],
    prereq: [
      "需要团队管理员账号，否则顶部没有「用户与访问」",
      "华为推荐使用 Service Account JSON；也可以在手动模式填 Client ID / Client Secret",
    ],
    steps: [
      { t: "登录 AppGallery Connect，顶部点「用户与访问」", d: "" },
      { t: "左侧「API密钥 → Connect API」，停在「Service Account」页签", d: "需要一个「开发者级 · APP管理员」角色的服务账号。", action: "goto" },
      { t: "点「创建」，填名称、选「开发者级」、勾「APP管理员」", d: "「帮我点」会打开弹窗并填好，最后的「确认」留给你点。", action: "open-create" },
      { t: "点「确认」后下载 JSON，面板会自动抓到并发送到发版台", d: "没抓到可手动「选文件」。JSON 只能下载一次。" },
    ],
    fields: [
      { key: "serviceAccountJson", label: "服务账号 JSON 文件", kind: "file-text", accept: ".json,application/json", required: false, capture: { name: /\.json$/i, mime: /json/i } },
      { key: "clientId", label: "Client ID（未使用 JSON 时必填）", kind: "text", hints: [/client[\s_-]*id/i, /客户端\s*ID/i], pattern: /^[A-Za-z0-9]{6,}$/, required: false },
      { key: "clientSecret", label: "Client Secret（未使用 JSON 时必填）", kind: "secret", hints: [/client[\s_-]*secret/i, /客户端密钥|密钥|secret/i], pattern: /^[A-Za-z0-9]{16,}$/, required: false },
    ],
    validate(cfg) {
      if (cfg.serviceAccountJson) return "";
      if (cfg.clientId && cfg.clientSecret) return "";
      return "请下载/选择服务账号 JSON 文件，或在手动模式填齐 Client ID 与 Client Secret。";
    },
    isLoggedIn: async (h) => {
      if (/login|id\d*\.cloud\.huawei\.com|portal\/loginAuth/i.test(location.href)) return false;
      for (const doc of h.docs()) {
        if (doc.querySelector("#login_form, .login-container, input[type='password'][name*='login']")) return false;
        const hasLogin = [...doc.querySelectorAll("a, button, span")].some((el) => /^登录$/.test(h.textOf(el).trim()) && el.getClientRects().length);
        const hasUser = doc.querySelector(".agc-header, .header-user, .user-info, .head-portrait, [class*='avatar'], [class*='account-name']");
        if (hasLogin && !hasUser) return false;
      }
      return true;
    },
    flow: ["open-create"],
    actions: {
      "open-create": async (h) => {
        if (/login|id\d*\.cloud\.huawei\.com|portal\/loginAuth/i.test(location.href)) {
          throw new Error("检测到您尚未登录华为开发者账号，请先完成登录后再获取密钥。");
        }
        let dlg = h.byText(".el-dialog", /创建Service Account/);
        if (!dlg) {
          const btn = h.byText("button", /^创建$/);
          if (!btn) throw new Error("没找到「创建」按钮。请确认停在「用户与访问 → API密钥 → Connect API」的 Service Account 页签。");
          btn.click();
          dlg = await h.waitFor(() => h.byText(".el-dialog", /创建Service Account/), 4000);
          if (!dlg) throw new Error("点了「创建」但没等到弹窗，请手动点一次再试。");
        }
        const name = dlg.querySelector('input.el-input__inner[type="text"]');
        if (name && !name.value) h.setInput(name, "shipdesk");
        const norm = (t) => String(t || "").replace(/\s+/g, "").toLowerCase();
        const findText = (want) => {
          const els = [...dlg.querySelectorAll("*")].filter((el) => el.children.length <= 2 && norm(h.textOf(el)) === want && el.getClientRects().length);
          const el = els[els.length - 1];
          if (!el) return null;
          const c1 = el.closest('label, [role="checkbox"], [role="radio"], .el-checkbox, .el-radio');
          if (c1) return c1;
          const c2 = el.parentElement && el.parentElement.closest('[class*="checkbox"], [class*="radio"], li');
          return c2 || el.parentElement || el;
        };
        const state = (t) => {
          const inp = t.querySelector('input[type="checkbox"], input[type="radio"]');
          if (inp) return inp.checked;
          const ariaEl = t.hasAttribute("aria-checked") ? t : t.querySelector("[aria-checked]");
          if (ariaEl) return ariaEl.getAttribute("aria-checked") === "true";
          if (/is-checked|checked|is-active|active|selected/i.test(t.className)) return true;
          if (t.querySelector('[class*="is-checked"], [class*="checked"], [class*="active"], [class*="selected"]')) return true;
          return null;
        };
        const notes = [];
        await h.waitFor(() => [...dlg.querySelectorAll(".el-checkbox")].some((x) => norm(h.textOf(x)) === "app管理员"), 6000);
        const radio = findText("开发者级");
        if (radio && state(radio) !== true) radio.click();
        const cb = findText("app管理员");
        if (!cb) {
          const roleLabel = [...dlg.querySelectorAll("*")].find((el) => el.children.length <= 2 && /^角色/.test(h.textOf(el)));
          const box = roleLabel ? (roleLabel.closest(".el-form-item") || roleLabel.parentElement) : null;
          const opts = box ? [...box.querySelectorAll("*")].filter((el) => !el.children.length && h.textOf(el) && h.textOf(el).length <= 8 && !/^角色/.test(h.textOf(el))).map((el) => h.textOf(el)) : [];
          notes.push("没找到「APP管理员」角色，请在弹窗里手动勾上" + (opts.length ? "（看到的选项：" + [...new Set(opts)].join("、") + "）" : ""));
        } else {
          const before = state(cb);
          if (before !== true) { cb.click(); await h.wait(150); }
          const after = state(cb);
          if (after === false) { const inp = cb.querySelector("input"); if (inp) { inp.click(); await h.wait(100); } }
          if (state(cb) !== true) notes.push("已点「APP管理员」，请在弹窗里确认它勾上了");
        }
        const ok = h.byText("button", /^确认$/, dlg);
        if (!ok) throw new Error("弹窗里没找到「确认」按钮。");
        h.highlight(ok);
        return (notes.length ? "⚠️ " + notes.join("；") + "。然后" : "已填好：名称 shipdesk、类型「开发者级」、角色「APP管理员」。请核对后") + "点绿框里的「确认」，抓到下载的 JSON 后会自动发送到发版台确认。";
      },
    },
  },
  {
    id: "xiaomi", verified: true, cn: "小米", product: "小米开放平台",
    hostRe: /(^|\.)dev\.(mi|xiaomi)\.com$/,
    console: "https://dev.mi.com/xiaomihyperos/console/app-services/auto-publish-api",
    prereq: [
      "请用主账号；团队子账号可能没有「自动发布」入口",
      "小米后台不会再显示已生成的私钥：要拿到私钥只能重置一把新的（旧的立即失效），或者首次生成；两种都会先请你确认",
      "发版台需要同时提供小米平台公钥证书（.cer/.pem），助手会尝试自动下载或捕获，也可手动选择已下载文件",
    ],
    doneBtnText: "重置私钥并重新导入",
    doneHint: "小米一个账号只有一把私钥，重置后旧私钥立即失效。",
    wizardHint: "先填好目标应用包名，助手会自动获取开发者邮箱与私钥（重置前会先请确认），并尝试自动获取平台公钥证书，最后发送到发版台确认保存。",
    progressOrder: ["goto", "filling", "confirm", "captured", "saving", "done"],
    progressLabels: {
      filling: "获取开发者邮箱、私钥与公钥证书",
      confirm: "下载或选择平台公钥证书",
      captured: "公钥证书已就绪",
      saving: "发送到发版台并验证",
    },
    steps: [
      { t: "登录小米开放平台 → 管理中心", d: "用主账号。" },
      { t: "左侧菜单「应用服务 → 自动发布接口」", d: "直达接口配置页面。", action: "goto" },
      { t: "获取邮箱与私钥，并获取平台公钥证书", d: "私钥要重置或首次生成时会先请你确认；公钥可点击页面下载自动捕获或手动选择。", action: "fetch-key" },
    ],
    fields: [
      { key: "userName", label: "开发者账号邮箱", kind: "text", hints: [/邮箱|e-?mail|账号/i], pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, required: true, auto: true },
      { key: "privateKey", label: "API 访问密码（私钥）", kind: "secret", hints: [/私钥|private\s*key|password|密码/i], pattern: /^[A-Za-z0-9+/=_-]{16,}$/, required: true, auto: true },
      { key: "publicKey", label: "平台公钥证书（.cer/.pem）", kind: "file-text", accept: ".cer,.crt,.pem,.pub", required: true, capture: { name: /\.(cer|crt|pem|pub|der)$/i, mime: /x509|pkix|pem|cert/i } },
    ],
    preload: async () => {
      const userName = await xiaomiEmail();
      return userName ? { userName } : null;
    },
    detect: async (h) => {
      const out = {};
      const email = await xiaomiEmail();
      if (email) out.userName = email;
      const key = (await xiaomiSniffedKey(h)) || xiaomiKeyIn(xiaomiKeySection(h), h);
      if (key) out.privateKey = key;
      return out;
    },
    isLoggedIn: async (h) => {
      if (/login|account\.xiaomi\.com/i.test(location.href)) return false;
      const phMatch = document.cookie.match(/mideveloper_ph=([^;]+)/);
      const uidMatch = document.cookie.match(/\buserId=([^;]+)/);
      if (!phMatch || !uidMatch) {
        for (const doc of h.docs()) {
          const hasLogin = [...doc.querySelectorAll("a, button, span")].some((el) => /^登录$/.test(h.textOf(el).trim()) && el.getClientRects().length);
          const hasUser = doc.querySelector(".user-name, .user-info, [class*='avatar'], .logout");
          if (hasLogin && !hasUser) return false;
        }
      }
      return true;
    },
    flow: ["fetch-key"],
    actions: {
      "fetch-key": async (h) => {
        if (/login|account\.xiaomi\.com/i.test(location.href)) {
          throw new Error("检测到您尚未登录小米开放平台，请先登录开发者账号后再获取密钥。");
        }
        h.draft.config.userName = (await xiaomiEmail()) || h.draft.config.userName;
        if (!h.draft.config.userName) {
          throw new Error("未能自动获取到开发者邮箱，请确认已登录小米开放平台。");
        }

        // 1. 先尝试静默获取平台公钥证书（如果还没拿到）
        if (!h.draft.config.publicKey) {
          const cert = await xiaomiFetchPublicKey(h);
          if (cert) {
            h.draft.config.publicKey = cert.text;
            h.draft.files.publicKey = cert.name;
          }
        }

        // 2. 获取或重置私钥
        if (!h.isReset) {
          const key = (await xiaomiSniffedKey(h)) || xiaomiKeyIn(xiaomiKeySection(h), h);
          if (key) {
            h.draft.config.privateKey = key;
            if (h.draft.config.publicKey) {
              return `已自动获取邮箱（${h.draft.config.userName}）、私钥与公钥证书！正在发送到发版台…`;
            }
            const dlBtn = xiaomiPublicKeyBtn(h);
            if (dlBtn) h.highlight(dlBtn);
            return `已获取邮箱与私钥！${dlBtn ? "请点击页面绿框里的下载公钥按钮（会自动捕获），或在下方手动选择公钥证书文件。" : "请在下方选择小米公钥证书文件（.cer/.pem）后发送到发版台。"}`;
          }
          const hasKey = await xiaomiHasKey(h);
          if (hasKey === null) throw new Error("没读到这个账号的私钥状态。请确认停在「应用服务 → 自动发布接口」并已加载完，刷新后再试。");
          throw xiaomiNeedsConfirm(hasKey);
        }

        const hasKey = await xiaomiHasKey(h);
        if (hasKey === null) throw new Error("没读到这个账号的私钥状态。请确认停在「应用服务 → 自动发布接口」并已加载完，刷新后再试。");
        const kind = hasKey ? "reset" : "generate";
        if (h.confirmed && h.confirmed !== kind) throw xiaomiNeedsConfirm(hasKey);
        const section = xiaomiKeySection(h);
        const btn = xiaomiActionBtn(section, h, kind);
        if (!btn) throw new Error(`页面上没找到「${kind === "reset" ? "重置私钥" : "获取私钥"}」按钮。请刷新页面后再试。`);
        const old = new Set([await xiaomiSniffedKey(h), xiaomiKeyIn(section, h)]);
        btn.click();
        if (kind === "reset") {
          const ok = await h.waitFor(() => xiaomiConfirmBtn(h), 3000);
          if (ok) ok.click();
        }
        let fresh = null;
        const end = Date.now() + 15000;
        while (!fresh && Date.now() < end) {
          await h.wait(800);
          const seen = [await xiaomiSniffedKey(h), xiaomiKeyIn(xiaomiKeySection(h), h)];
          fresh = seen.find((k) => k && !old.has(k)) || null;
        }
        if (!fresh) {
          throw new Error(`已点「${kind === "reset" ? "重置私钥" : "获取私钥"}」，但没拿到新的私钥。如果页面上弹出了确认框，请点确认，等新私钥显示出来后再点「一键获取密钥」（不用再重置）。`);
        }
        h.draft.config.privateKey = fresh;
        if (!h.draft.config.publicKey) {
          const cert = await xiaomiFetchPublicKey(h);
          if (cert) {
            h.draft.config.publicKey = cert.text;
            h.draft.files.publicKey = cert.name;
          }
        }
        if (h.draft.config.publicKey) {
          return `已${kind === "reset" ? "重置" : "生成"}并获取新私钥与公钥证书（邮箱 ${h.draft.config.userName}）！正在发送到发版台…`;
        }
        const dlBtn = xiaomiPublicKeyBtn(h);
        if (dlBtn) h.highlight(dlBtn);
        return `已获取新私钥！还差平台公钥证书：${dlBtn ? "请点页面绿框里的「下载公钥」按钮（会自动捕获并提交），或在下方手动选择。" : "请在下方选择公钥证书文件后提交。"}`;
      },
    },
  },
  {
    id: "oppo", verified: true, cn: "OPPO", product: "OPPO 开放平台",
    hostRe: /(^|\.)open\.oppomobile\.com$/,
    console: "https://open.oppomobile.com/new/ecological/app",
    noManual: true,
    hideWizardFields: true,
    progressOrder: ["goto", "filling", "saving", "done"],
    progressLabels: { filling: "自动获取 Client ID 与 Secret", saving: "发送到发版台并验证" },
    wizardHint: "填写目标应用包名后，助手会直接通过官方接口获取或创建服务端应用，提取 Client ID 和 Secret 并发送到发版台桌面端确认。",
    doneBtnText: "重新获取并导入",
    doneHint: "已发送到发版台并完成处理。",
    prereq: [
      "请登录 OPPO 开放平台开发者账号（主账号或管理员）",
      "自动通过官方接口获取或新建服务端应用并提取 Client ID 和 Secret",
    ],
    steps: [
      { t: "登录 OPPO 开放平台", d: "用主账号或管理员账号。" },
      { t: "进入「生态应用」管理页", d: "https://open.oppomobile.com/new/ecological/app" },
      { t: "一键获取服务端应用密钥", d: "直接通过后台接口获取 Client ID 和 Secret，发送到发版台验证。" },
    ],
    fields: [
      { key: "clientId", label: "Client ID", kind: "text", hints: [/client[\s_-]*id/i, /客户端\s*ID/i], pattern: /^\d{4,}$/, required: true },
      { key: "clientSecret", label: "Client Secret", kind: "secret", hints: [/client[\s_-]*secret/i, /密钥|secret/i], pattern: /^[A-Za-z0-9]{16,}$/, required: true },
    ],
    detect: async () => {
      const out = {};
      try {
        const res = await fetch("https://open.oppomobile.com/myapi/server/app-list", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: "client_type=6&page=1&limit=20&service_id=",
          credentials: "include",
        });
        if (res.ok) {
          const d = await res.json();
          if (d && d.errno === 0 && d.data && Array.isArray(d.data.rows) && d.data.rows.length) {
            const target = d.data.rows.find((r) => /^(shipdesk|apkgo)/i.test(r.client_name)) || d.data.rows[0];
            if (target && target.client_id && target.client_secret) {
              out.clientId = String(target.client_id);
              out.clientSecret = String(target.client_secret);
              return out;
            }
          }
        }
      } catch { /* ignore */ }
      return out;
    },
    isLoggedIn: async (h) => {
      if (/login|passport|cas\./i.test(location.href)) return false;
      const ck = document.cookie || "";
      if (ck.includes("isLogin=0")) return false;
      if (ck.includes("isLogin=1") || ck.includes("OPENPLATLOGIN=1") || ck.includes("OPPOSID=")) return true;
      for (const doc of h.docs()) {
        if (doc.querySelector("#login_form, .login-container, form[action*='login']")) return false;
        const hasLogin = [...doc.querySelectorAll("a, button, span")].some((el) => /^登录$/.test(h.textOf(el).trim()) && el.getClientRects().length);
        const hasUser = doc.querySelector(".user-name, .user-info, [class*='avatar'], .header-user, .store-user, .logout");
        if (hasLogin && !hasUser) return false;
      }
      return true;
    },
    flow: ["fetch-key"],
    actions: {
      "fetch-key": async (h) => {
        if (/login|passport|cas\./i.test(location.href) || (document.cookie && document.cookie.includes("isLogin=0"))) {
          throw new Error("检测到您尚未登录 OPPO 开放平台，请先登录开发者账号后再获取密钥。");
        }

        const listServerApps = async () => {
          try {
            const res = await fetch("https://open.oppomobile.com/myapi/server/app-list", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
              body: "client_type=6&page=1&limit=20&service_id=",
              credentials: "include",
            });
            if (res.ok) {
              const d = await res.json();
              if (d && d.errno === 0 && d.data && Array.isArray(d.data.rows)) {
                return d.data.rows;
              }
            }
          } catch { /* ignore */ }
          return null;
        };

        const addServerApp = async (name) => {
          try {
            const res = await fetch("https://open.oppomobile.com/myapi/server/app-add", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
              body: `client_name=${encodeURIComponent(name)}&client_type=&id=`,
              credentials: "include",
            });
            if (res.ok) {
              const d = await res.json();
              return d && d.errno === 0;
            }
          } catch { /* ignore */ }
          return false;
        };

        let serverApps = await listServerApps();

        if (serverApps && serverApps.length > 0) {
          const target = serverApps.find((r) => /^(shipdesk|apkgo)/i.test(r.client_name)) || serverApps[0];
          if (target && target.client_id && target.client_secret) {
            h.draft.config.clientId = String(target.client_id);
            h.draft.config.clientSecret = String(target.client_secret);
            return `已获取服务端应用「${target.client_name}」凭据！正在发送到发版台…`;
          }
        }

        if (serverApps && serverApps.length === 0) {
          const appName = "shipdesk";
          const added = await addServerApp(appName);
          if (added) {
            await h.wait(500);
            serverApps = await listServerApps();
            const target = (serverApps && serverApps.find((r) => r.client_name === appName)) || (serverApps && serverApps[0]);
            if (target && target.client_id && target.client_secret) {
              h.draft.config.clientId = String(target.client_id);
              h.draft.config.clientSecret = String(target.client_secret);
              return `已自动创建应用「${target.client_name}」并获取凭据！正在发送到发版台…`;
            }
          }
        }

        for (const doc of h.docs()) {
          const text = (doc.body && doc.body.innerText) || "";
          const idMatch = text.match(/\b(\d{6,22})\b/);
          const secretMatch = text.match(/\b([a-fA-F0-9]{32,64})\b/);
          if (idMatch && secretMatch) {
            h.draft.config.clientId = idMatch[1];
            h.draft.config.clientSecret = secretMatch[1];
            return "已获取凭据！正在发送到发版台…";
          }
        }

        throw new Error("未能通过接口获取到 Client ID 与 Client Secret，请确认处于登录状态。");
      },
    },
  },
  {
    id: "vivo", verified: true, cn: "vivo", product: "vivo 开放平台",
    hostRe: /(^|\.)dev\.vivo\.com\.cn$/,
    console: "https://dev.vivo.com.cn/apiAccess/detail",
    noManual: true,
    hideWizardFields: true,
    progressOrder: ["goto", "filling", "saving", "done"],
    progressLabels: { filling: "自动获取 Access Key 与 Secret", saving: "发送到发版台并验证" },
    wizardHint: "填写目标应用包名后，助手会自动通过官方接口获取 Access Key 和 Access Secret，并发送到发版台桌面端确认。",
    doneBtnText: "重新获取并导入",
    doneHint: "已发送到发版台并完成处理。",
    prereq: [
      "请登录 vivo 开放平台开发者账号（主账号）",
      "自动通过官方后台接口获取 Access Key 和 Access Secret",
    ],
    steps: [
      { t: "登录 vivo 开放平台", d: "用主账号操作。" },
      { t: "进入 API 管理页面", d: "https://dev.vivo.com.cn/apiAccess/detail" },
      { t: "一键获取并导入凭据", d: "自动获取 Access Key 和 Access Secret 发送到发版台验证。" },
    ],
    fields: [
      { key: "accessKey", label: "Access Key", kind: "text", hints: [/access[\s_-]*key/i], pattern: /^[A-Za-z0-9]{8,}$/, required: true },
      { key: "accessSecret", label: "Access Secret", kind: "secret", hints: [/access[\s_-]*secret/i, /secret|密钥/i], pattern: /^[A-Za-z0-9]{16,}$/, required: true },
    ],
    detect: async () => {
      const out = {};
      try {
        const getCsrf = () => {
          const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
          return m ? m[1] : "";
        };
        const headers = { Accept: "application/json, text/plain, */*" };
        const csrf = getCsrf();
        if (csrf) headers.csrftoken = csrf;
        const ts = Date.now();
        const reqId = `${ts}${Math.random().toString().slice(2, 13)}`;
        const res = await fetch(`https://dev.vivo.com.cn/webapi/access/detail?timestamp=${ts}&requestId=${reqId}`, {
          method: "GET",
          headers,
          credentials: "include",
        });
        if (res.ok) {
          const d = await res.json();
          if (d && d.code === 0 && d.data && d.data.accessKey && d.data.accessSecret) {
            out.accessKey = String(d.data.accessKey);
            out.accessSecret = String(d.data.accessSecret);
            return out;
          }
        }
      } catch { /* ignore */ }
      return out;
    },
    isLoggedIn: async (h) => {
      if (/passport|login/i.test(location.href)) return false;
      const ck = document.cookie || "";
      if (ck.includes("b_account_token") || ck.includes("b_account_username")) return true;
      for (const doc of h.docs()) {
        if (doc.querySelector("#login_form, .login-container, form[action*='login']")) return false;
        const hasLogin = [...doc.querySelectorAll("a, button, span")].some((el) => /^登录$/.test(h.textOf(el).trim()) && el.getClientRects().length);
        const hasUser = doc.querySelector(".user-name, .user-info, [class*='avatar'], .header-user, .store-user, .logout, .head-portrait");
        if (hasLogin && !hasUser) return false;
      }
      return true;
    },
    flow: ["fetch-key"],
    actions: {
      "fetch-key": async (h) => {
        if (/login|passport/i.test(location.href)) {
          throw new Error("检测到您尚未登录 vivo 开放平台，请先登录开发者账号后再获取密钥。");
        }

        const getCsrf = () => {
          const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
          return m ? m[1] : "";
        };

        const fetchDetail = async () => {
          try {
            const ts = Date.now();
            const reqId = `${ts}${Math.random().toString().slice(2, 13)}`;
            const headers = { Accept: "application/json, text/plain, */*" };
            const csrf = getCsrf();
            if (csrf) headers.csrftoken = csrf;

            const res = await fetch(`https://dev.vivo.com.cn/webapi/access/detail?timestamp=${ts}&requestId=${reqId}`, {
              method: "GET",
              headers,
              credentials: "include",
            });
            if (res.ok) {
              const d = await res.json();
              if (d && d.code === 0 && d.data && d.data.accessKey && d.data.accessSecret) {
                return d.data;
              }
            }
          } catch { /* ignore */ }
          return null;
        };

        const detail = await fetchDetail();
        if (detail && detail.accessKey && detail.accessSecret) {
          h.draft.config.accessKey = String(detail.accessKey);
          h.draft.config.accessSecret = String(detail.accessSecret);
          return `已成功获取 vivo API 凭据（Access Key: ${detail.accessKey}）！正在发送到发版台…`;
        }

        for (const doc of h.docs()) {
          const text = (doc.body && doc.body.innerText) || "";
          const keyMatch = text.match(/20\d{6}[A-Za-z0-9]{6,20}/) || text.match(/\b([A-Za-z0-9]{12,24})\b/);
          const secMatch = text.match(/\b([a-fA-F0-9]{32})\b/);
          if (keyMatch && secMatch && keyMatch[1] !== secMatch[1]) {
            h.draft.config.accessKey = keyMatch[1] || keyMatch[0];
            h.draft.config.accessSecret = secMatch[1] || secMatch[0];
            return "已获取凭据！正在发送到发版台…";
          }
        }

        const targetUrl = "https://dev.vivo.com.cn/apiAccess/detail";
        if (!location.href.includes("/apiAccess/detail")) {
          location.href = targetUrl;
          throw new Error("未能获取到凭据，正在为您跳转到 API 管理页面。请在页面上点击「立即开通」签署协议，完成后再点击「一键获取密钥」。");
        }

        for (const doc of h.docs()) {
          const openBtn = [...doc.querySelectorAll("button, a, div, span")].find(
            (el) => /^(立即开通|开通|签署协议|去签约)$/.test(h.textOf(el).trim()) && el.getClientRects().length
          );
          if (openBtn) {
            h.highlight(openBtn);
            throw new Error("检测到您尚未开通 API 传包能力。请先点击页面上绿框标注的「立即开通」按钮签署协议，开通后再点击「一键获取密钥」。");
          }
        }

        throw new Error("未能获取到 Access Key 与 Access Secret，请确认处于登录状态并已在「API管理」中开通 API 传包能力。");
      },
    },
  },
  {
    id: "honor", verified: true, cn: "荣耀", product: "荣耀开发者服务平台",
    hostRe: /(^|\.)developer\.(honor|hihonor)\.com$/,
    console: "https://developer.honor.com/cn/manageCenter/certificate?cardRouteCode=E00069&~id=69",
    noManual: true,
    hideWizardFields: true,
    progressOrder: ["goto", "filling", "saving", "done"],
    progressLabels: { filling: "生成并获取 Client ID 与 Secret", saving: "发送到发版台并验证" },
    wizardHint: "填写目标应用包名后，助手会自动在凭据管理页面生成 API 客户端凭证（Client ID 与 Secret），并发送到发版台桌面端确认。",
    doneBtnText: "重新获取并导入",
    doneHint: "已发送到发版台并完成处理。",
    prereq: [
      "请登录荣耀开发者服务平台开发者账号（管理员）",
      "自动通过官方后台接口生成 API 密钥凭证并自动提取",
    ],
    steps: [
      { t: "登录荣耀开发者服务平台", d: "用管理员账号。" },
      { t: "进入凭据管理页面", d: "https://developer.honor.com/cn/manageCenter/certificate?cardRouteCode=E00069&~id=69" },
      { t: "一键生成并获取凭证", d: "自动生成 API 凭证并提取 Client ID 和 Secret 发送到发版台验证。" },
    ],
    fields: [
      { key: "clientId", label: "Client ID", kind: "text", hints: [/client[\s_-]*id/i, /客户端\s*ID/i], pattern: /^[A-Za-z0-9]{6,}$/, required: true },
      { key: "clientSecret", label: "Client Secret", kind: "secret", hints: [/client[\s_-]*secret/i, /密钥|secret/i], pattern: /^[A-Za-z0-9]{16,}$/, required: true },
    ],
    isLoggedIn: async (h) => {
      if (/login|cas\./i.test(location.href)) return false;
      const ck = document.cookie || "";
      if (ck.includes("HonorID_CAS_ISCASLOGIN=true") || ck.includes("cn_islogged=true") || ck.includes("developer_cn_islogged=true") || ck.includes("X-ACCESS-TOKEN=")) return true;
      for (const doc of h.docs()) {
        if (doc.querySelector("#login_form, .login-container, form[action*='login']")) return false;
        const hasLogin = [...doc.querySelectorAll("a, button, span")].some((el) => /^登录$/.test(h.textOf(el).trim()) && el.getClientRects().length);
        const hasUser = doc.querySelector(".user-name, .user-info, [class*='avatar'], .header-user, .store-user, .logout");
        if (hasLogin && !hasUser) return false;
      }
      return true;
    },
    flow: ["fetch-key"],
    actions: {
      "fetch-key": async (h) => {
        if (/login|cas\./i.test(location.href)) {
          throw new Error("检测到您尚未登录荣耀开发者服务平台，请先登录开发者账号后再获取密钥。");
        }

        const getCsrfToken = async () => {
          try {
            const res = await fetch("https://developer.honor.com/portal/auth/csrf?withSite=true", {
              method: "GET",
              headers: { Accept: "application/json, text/plain, */*" },
              credentials: "include",
            });
            if (res.ok) {
              const d = await res.json();
              if (d && (d.code === "200" || d.code === 200) && d.data && d.data.csrfToken) {
                return d.data.csrfToken;
              }
            }
          } catch { /* ignore */ }
          return null;
        };

        const genAuth = async (csrfToken) => {
          try {
            const res = await fetch("https://developer.honor.com/portal/auth/genAuthenticate", {
              method: "POST",
              headers: {
                Accept: "application/json, text/plain, */*",
                "Content-Type": "application/json;charset=UTF-8",
                "developer-csrftoken": csrfToken,
              },
              body: JSON.stringify({ type: 2 }),
              credentials: "include",
            });
            if (res.ok) {
              const d = await res.json();
              if (d && (d.code === "200" || d.code === 200) && d.data && d.data.clientId && d.data.clientSecret) {
                return d.data;
              }
            }
          } catch { /* ignore */ }
          return null;
        };

        const csrf = await getCsrfToken();
        if (csrf) {
          const auth = await genAuth(csrf);
          if (auth && auth.clientId && auth.clientSecret) {
            h.draft.config.clientId = String(auth.clientId);
            h.draft.config.clientSecret = String(auth.clientSecret);
            return `已成功生成并获取荣耀 API 凭据（Client ID: ${auth.clientId}）！正在发送到发版台…`;
          }
        }

        for (const doc of h.docs()) {
          const text = (doc.body && doc.body.innerText) || "";
          const idMatch = text.match(/\b([a-fA-F0-9]{32})\b/);
          const secMatch = text.match(/\b([A-Za-z0-9]{32})\b/);
          if (idMatch && secMatch && idMatch[1] !== secMatch[1]) {
            h.draft.config.clientId = idMatch[1];
            h.draft.config.clientSecret = secMatch[1];
            return "已获取凭据！正在发送到发版台…";
          }
        }

        throw new Error("未能通过接口生成 Client ID 与 Client Secret，请确认处于登录状态并在凭据管理页面中。");
      },
    },
  },
  {
    id: "tencent", verified: true, cn: "应用宝", product: "腾讯开放平台",
    hostRe: /(^|\.)open\.qq\.com$/,
    console: "https://app.open.qq.com/p/developer/team_manage/apply_api",
    needsAppId: true,
    prereq: [
      "API 发布接口要先「申请开通」并等审核，通过后这一页才会显示 access_secret",
      "发版台按「包名 + App ID」绑定应用宝账号，助手会在应用列表页自动提取",
    ],
    steps: [
      { t: "登录腾讯开放平台（应用宝）", d: "" },
      { t: "账号管理 → API发布接口", d: "没开通就先点「申请开通」，审核通过后再回来。", action: "goto" },
      { t: "读出 access_secret 和开发者 ID", d: "助手从本页读 access_secret，开发者 ID 从登录信息里取。", action: "fetch-key" },
      { t: "去应用列表页采集应用包名与 App ID", d: "匹配目标包名自动填入 App ID；若有多个应用可在面板下拉选择。", action: "fetch-apps" },
    ],
    progressOrder: ["goto", "filling", "apps", "saving", "done"],
    progressLabels: { filling: "读取 access_secret 与开发者 ID", apps: "采集应用包名与 App ID", saving: "发送到发版台并验证" },
    wizardHint: "第一步在本页取 access_secret 和开发者 ID；若未指定 App ID，第二步跳到应用列表页自动匹配包名与 App ID，再发送到发版台。",
    doneBtnText: "重新获取并导入",
    doneHint: "已发送到发版台并完成处理。",
    fields: [
      { key: "userId", label: "User ID（开发者 ID）", kind: "text", hints: [/user[\s_-]*id/i, /开发者\s*ID|用户\s*ID/i], pattern: /^\d{4,}$/, required: true, auto: true },
      { key: "accessSecret", label: "Access Secret", kind: "secret", hints: [/access[\s_-]*secret/i, /secret|密钥/i], pattern: /^[A-Za-z0-9]{16,}$/, required: true, auto: true },
    ],
    validate(_cfg, fullDraft) {
      const pkg = String((fullDraft && fullDraft.packageName) || "").trim();
      const appId = String((fullDraft && fullDraft.appId) || "").trim();
      if (!pkg) return "请先选择或填写目标应用包名。";
      if (!appId || !/^\d+$/.test(appId)) return "应用宝需要数字格式的 App ID，请从上方采集列表中选择应用或手动填写。";
      return "";
    },
    flowPages: [/\/p\/app\/list/],
    flow: ["fetch-key", "fetch-apps"],
    actions: {
      "fetch-key": async (h) => {
        const notes = [];
        let secret = "";
        try {
          const res = await fetch("https://app.open.qq.com/api/xy/runtime/env/prod/manage/datasource/collection/request/open/apply_signature/apply_api/request", {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              "X-Requested-With": "XMLHttpRequest",
              "xy-env": "prod",
              "xy-mode": "runtime",
              "xy-project-id": "open",
              "xy-page-id": "apply_signature",
              "xy-page-path": "/developer/team_manage/apply_api",
            },
            body: "{}",
          });
          if (res.ok) {
            const j = await res.json();
            const s = h.deepFind(j, ["secret", "access_secret", "accessSecret"], (x) => /^[A-Za-z0-9]{16,}$/.test(x));
            if (s) secret = s;
          }
        } catch { /* 接口挪了走页面兜底 */ }

        const label = secret ? null : h.byText("*", /^access_secret$/i);
        if (label) {
          let node = label;
          for (let i = 0; i < 4 && node && !secret; i++, node = node.parentElement) {
            for (const el of [...(node.parentElement ? node.parentElement.querySelectorAll("input, textarea") : [])]) {
              const v = (el.value || el.getAttribute("value") || el.placeholder || "").trim();
              if (/^[A-Za-z0-9]{16,}$/.test(v)) { secret = v; break; }
            }
          }
        }
        if (!secret) secret = h.scanText(/\b[0-9a-f]{32}\b/);
        if (!secret) secret = h.scanText(/\b[A-Za-z0-9]{24,64}\b/);
        if (!secret) {
          const apply = h.byText("button, a, span", /^\s*申请开通\s*$/);
          if (apply) { h.highlight(apply); throw new Error("这一页还没有 access_secret，多半是 API 发布接口还没开通。已高亮「申请开通」，审核通过后再回来点一次。"); }
          throw new Error("没在本页读到 access_secret。请确认停在「账号管理 → API发布接口」页，且接口已开通。");
        }

        const digits = (s) => /^\d{4,}$/.test(s);
        let uid = "";
        for (const item of h.storage()) {
          if (!item.json) continue;
          uid = h.deepFind(item.json, ["userId", "user_id", "developerId", "uin"], digits);
          if (uid) break;
        }
        const entries = uid ? [] : await h.responses();
        for (const e of entries) {
          uid = h.deepFind(e.json, ["userId", "user_id", "developerId", "uin"], digits);
          if (uid) break;
        }
        if (!uid && !entries.length) {
          if (await h.reloadAndResume("正在刷新页面，让助手赶在后台请求之前就位…")) return "正在刷新…";
        }
        if (!uid) {
          notes.push("没从后台返回里取到开发者 ID，请在手动模式补充 User ID");
        }

        h.draft.config.accessSecret = secret;
        if (uid) h.draft.config.userId = uid;

        return (uid ? "已读到 access_secret 和开发者 ID。" : "已读到 access_secret。") + (notes.length ? notes.join("；") + "。" : "");
      },

      "fetch-apps": async (h) => {
        // 如果包名和 App ID 均已明确（例如由桌面端任务带入或用户已手填），直接跳过列表页采集。
        if (h.draft.packageName && /^\d+$/.test(String(h.draft.appId || ""))) {
          return "目标包名与 App ID 已就绪，正在发送到发版台…";
        }

        const applyMap = (apps) => {
          const entries = Object.entries(apps || {});
          if (!entries.length) return false;
          h.draft.config.__tencent_map = JSON.stringify(apps);
          if (h.draft.packageName && apps[h.draft.packageName]) {
            h.draft.appId = String(apps[h.draft.packageName]);
            return true;
          }
          if (h.draft.appId) {
            const found = entries.find(([, id]) => String(id) === String(h.draft.appId));
            if (found) {
              h.draft.packageName = found[0];
              return true;
            }
          }
          if (entries.length === 1) {
            h.draft.packageName = entries[0][0];
            h.draft.appId = String(entries[0][1]);
            return true;
          }
          return false;
        };

        if (h.draft.config.__tencent_map) {
          try {
            const cached = JSON.parse(h.draft.config.__tencent_map);
            if (applyMap(cached)) return `已匹配应用 ${h.draft.packageName}（App ID: ${h.draft.appId}），正在发送到发版台…`;
            if (Object.keys(cached).length > 1) {
              h.requestPickApp(`共采集到 ${Object.keys(cached).length} 个应用，请在上方下拉框选择要导入到发版台的应用后点击提交。`);
              return `已采集 ${Object.keys(cached).length} 个应用，请选择目标应用后发送。`;
            }
          } catch { /* ignore */ }
        }

        const pickApps = (list) => {
          const out = {};
          const scan = (o, depth) => {
            if (!o || typeof o !== "object" || depth > 6) return;
            if (Array.isArray(o)) {
              for (const it of o) {
                if (it && typeof it === "object") {
                  let pkg = "", id = "";
                  for (const [k, v] of Object.entries(it)) {
                    const s = String(v == null ? "" : v);
                    if (!pkg && /pkg|package|bundle/i.test(k) && /^[a-zA-Z][\w]*(\.[\w]+){1,}$/.test(s)) pkg = s;
                    if (!id && /app_?id/i.test(k) && /^\d{4,}$/.test(s)) id = s;
                  }
                  if (pkg && id) out[pkg] = id;
                }
                scan(it, depth + 1);
              }
              return;
            }
            for (const v of Object.values(o)) scan(v, depth + 1);
          };
          for (const e of list) scan(e.json, 0);
          return out;
        };

        const onList = /\/p\/app\/list/.test(location.href);
        if (!onList) {
          h.requestNav("https://app.open.qq.com/p/app/list", "去应用列表页采集应用 →", "apps");
          return "access_secret 和开发者 ID 已就绪。点下面的按钮跳到应用列表页，落地后自动采集包名与 App ID。";
        }
        let apps = pickApps(await h.responses());
        if (!Object.keys(apps).length) { await h.wait(2000); apps = pickApps(await h.responses()); }
        const count = Object.keys(apps).length;
        if (count) {
          if (applyMap(apps)) {
            return `已匹配应用 ${h.draft.packageName}（App ID: ${h.draft.appId}），正在发送到发版台…`;
          }
          h.requestPickApp(`采集到 ${count} 个应用，请在上方选择要导入到发版台的应用后点「发送到发版台」。`);
          return `已采集 ${count} 个应用，请在上方选择目标应用后发送。`;
        }
        throw new Error("在应用列表页没抓到应用列表。请刷新一下这一页再点「一键获取密钥」，或在上方手动填写包名和 App ID。");
      },
    },
  },
  {
    id: "meizu", cn: "魅族", product: "魅族 Flyme 开放平台",
    hostRe: /(^|\.)open\.flyme\.cn$/,
    console: "https://open.flyme.cn/",
    prereq: [],
    steps: [
      { t: "登录魅族开放平台", d: "" },
      { t: "找到「客户端凭证」/ API 密钥页", d: "" },
      { t: "在发版台桌面端手动添加账号", d: "" },
    ],
    fields: [
      { key: "clientId", label: "Client ID", kind: "text", hints: [/client[\s_-]*id/i, /客户端\s*ID/i], pattern: /^[A-Za-z0-9]{4,}$/, required: true },
      { key: "clientSecret", label: "Client Secret", kind: "secret", hints: [/client[\s_-]*secret/i, /密钥|secret/i], pattern: /^[A-Za-z0-9]{16,}$/, required: true },
    ],
  },
  {
    id: "samsung", cn: "Samsung", product: "Galaxy Store Seller Portal",
    hostRe: /(^|\.)seller\.samsungapps\.com$/,
    console: "https://seller.samsungapps.com/",
    prereq: ["需要 Seller Portal 的 Assign 权限来创建 service account"],
    steps: [
      { t: "登录 Seller Portal", d: "" },
      { t: "Assistance → API Service → Create Service Account", d: "下载私钥 PEM，只能下载一次。" },
      { t: "在发版台桌面端手动导入", d: "" },
    ],
    fields: [
      { key: "serviceAccountId", label: "Service Account ID", kind: "text", hints: [/service\s*account\s*id/i], required: true },
      { key: "privateKey", label: "私钥文件（PEM）", kind: "file-text", accept: ".pem,.key,.txt", required: true },
    ],
  },
  {
    id: "app_store", cn: "App Store", product: "App Store Connect",
    hostRe: /(^|\.)appstoreconnect\.apple\.com$/,
    console: "https://appstoreconnect.apple.com/access/integrations/api",
    prereq: ["需要 Account Holder 或 Admin 角色", ".p8 私钥只能下载一次，下载后妥善保存"],
    steps: [
      { t: "用户和访问 → 集成 → App Store Connect API", d: "选「团队密钥」。" },
      { t: "生成 API 密钥，访问权限选 App Manager 或 Admin", d: "" },
      { t: "在发版台桌面端「商店账号」中手动添加", d: "" },
    ],
    fields: [],
  },
  {
    id: "google_play", cn: "Google Play", product: "Google Play Console",
    hostRe: /(^|\.)play\.google\.com$/,
    console: "https://play.google.com/console/",
    prereq: ["要先在 Google Cloud 创建服务账号并下载 JSON，再回 Play Console 邀请它"],
    steps: [
      { t: "Play Console → 设置 → API 访问权限", d: "关联一个 Google Cloud 项目。" },
      { t: "在 Google Cloud 创建服务账号并生成 JSON 密钥", d: "" },
      { t: "在发版台桌面端上传该 JSON", d: "" },
    ],
    fields: [],
  },
];

// ---- 小米：「自动发布接口」页的私钥与公钥 ----
const XIAOMI_KEY_RE = /^[A-Za-z0-9]{32,128}$/;
const xiaomiNorm = (t) => String(t || "").replace(/\s+/g, "");

function xiaomiKeySection(h) {
  for (const doc of h.docs()) {
    const title = [...doc.querySelectorAll("span, div, p, h3, h4, label")]
      .find((el) => !el.children.length && !el.closest("button") && xiaomiNorm(h.textOf(el)) === "获取私钥");
    if (title) return title.closest('[class*="auto-publish-api_item"]') || title.parentElement;
  }
  return null;
}

function xiaomiKeyIn(section, h) {
  if (!section) return "";
  for (const inp of section.querySelectorAll("input, textarea")) {
    const v = (inp.value || "").trim();
    if (XIAOMI_KEY_RE.test(v)) return v;
  }
  for (const el of section.querySelectorAll("*")) {
    if (el.children.length || el.closest("button")) continue;
    const v = h.textOf(el);
    if (XIAOMI_KEY_RE.test(v)) return v;
  }
  return "";
}

function xiaomiActionBtn(section, h, kind) {
  const want = kind === "reset" ? "重置私钥" : "获取私钥";
  const roots = section ? [section] : h.docs().map((d) => d.body);
  for (const r of roots) {
    const b = [...r.querySelectorAll("button, [role='button']")].find((x) => xiaomiNorm(h.textOf(x)) === want && x.getClientRects().length);
    if (b) return b;
  }
  return null;
}

function xiaomiConfirmBtn(h) {
  const sel = '[role="dialog"] button, [class*="modal"] button, [class*="popconfirm"] button, [class*="popover"] button, [class*="message-box"] button';
  for (const doc of h.docs()) {
    for (const b of doc.querySelectorAll(sel)) {
      if (/^(确认重置|确定|确认|重置)$/.test(xiaomiNorm(h.textOf(b))) && b.getClientRects().length) return b;
    }
  }
  return null;
}

// 尝试找到页面上的公钥/证书下载链接或按钮。
function xiaomiPublicKeyBtn(h) {
  for (const doc of h.docs()) {
    for (const el of doc.querySelectorAll("a, button, [role='button']")) {
      if (!el.getClientRects().length) continue;
      const t = xiaomiNorm(h.textOf(el));
      if (/下载(平台)?公钥|下载证书|公钥下载|cer/i.test(t)) return el;
      const href = el.getAttribute && el.getAttribute("href");
      if (href && /\.(cer|crt|pem|pub)(\?|$)/i.test(href)) return el;
    }
  }
  return null;
}

// 如果页面上有直接的公钥证书链接，主动 fetch 并按 DER/PEM 规范化。
async function xiaomiFetchPublicKey(h) {
  const urls = [];
  for (const doc of h.docs()) {
    for (const a of doc.querySelectorAll("a[href]")) {
      const href = a.href || "";
      const t = xiaomiNorm(h.textOf(a));
      if (/\.(cer|crt|pem|pub)(\?|$)/i.test(href) || /下载(平台)?公钥|下载证书/i.test(t)) {
        if (/^https?:/.test(href)) urls.push({ url: href, name: href.split("/").pop().split("?")[0] || "dev.api.public.cer" });
      }
    }
  }
  for (const item of urls) {
    try {
      const r = await fetch(item.url, { credentials: "include" });
      if (!r.ok) continue;
      const buf = await r.arrayBuffer();
      const text = h.bytesToCredentialText(new Uint8Array(buf), "publicKey");
      if (text && /BEGIN (CERTIFICATE|PUBLIC KEY)/i.test(text)) {
        return { text, name: item.name };
      }
    } catch { /* ignore */ }
  }
  return null;
}

async function xiaomiHasKey(h) {
  const end = Date.now() + 6000;
  for (;;) {
    if (await xiaomiSniffedKey(h)) return true;
    const sec = xiaomiKeySection(h);
    if (sec && (/已生成私钥/.test(xiaomiNorm(h.textOf(sec))) || xiaomiActionBtn(sec, h, "reset"))) return true;
    const status = (await h.responses())
      .filter((x) => /\/devtool\/getPrivateKeyStatus\b/.test(x.url) && x.json && x.json.code === 0);
    if (status.length) return !!status[status.length - 1].json.data;
    if (Date.now() > end) return null;
    await h.wait(400);
  }
}

function xiaomiNeedsConfirm(hasKey) {
  const e = new Error(hasKey
    ? "小米后台不会再显示已经生成过的私钥，要拿到私钥只能重置一把新的。重置后旧私钥立即失效。确认要重置，就点下面的「重置私钥并导入」。"
    : "这个账号还没有私钥，小米接口目前用开发者账号的登录密码。生成私钥后，接口就只认私钥、不再认登录密码。确认要生成，就点下面的「生成私钥并导入」。");
  e.confirm = hasKey
    ? { kind: "reset", label: "重置私钥并导入", hint: "会在小米后台重置私钥（旧私钥立即失效），再发送到发版台确认保存。" }
    : { kind: "generate", label: "生成私钥并导入", hint: "会在小米后台生成私钥，再发送到发版台确认保存。" };
  return e;
}

function xiaomiSession() {
  const ph = document.cookie.match(/mideveloper_ph=([^;]+)/);
  const uid = document.cookie.match(/\buserId=([^;]+)/);
  return ph && uid ? `mideveloper_ph=${encodeURIComponent(ph[1])}&userId=${encodeURIComponent(uid[1])}` : "";
}

async function xiaomiEmail() {
  try {
    const session = xiaomiSession();
    if (!session) return "";
    const r = await fetch(`/pltapi/uiue/user?edit=1&${session}`, { credentials: "include" });
    if (!r.ok) return "";
    const d = await r.json();
    const email = d && d.data && d.data.email;
    return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
  } catch {
    return "";
  }
}

async function xiaomiSniffedKey(h) {
  const hits = (await h.responses())
    .filter((x) => /\/devtool\/getPrivateKey\b/.test(x.url) && x.json && x.json.code === 0 && typeof x.json.data === "string")
    .map((x) => x.json.data.trim())
    .filter((k) => XIAOMI_KEY_RE.test(k));
  return hits.length ? hits[hits.length - 1] : "";
}
