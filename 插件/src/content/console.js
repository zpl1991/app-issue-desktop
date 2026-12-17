// 注入在各家商店后台页面上的发版台（ShipDesk）助手面板。
//
// 核心能力：
// 1. 直接在后台页输入一次性配对码连接本机发版台桌面端（127.0.0.1:43728）；
// 2. 自动同步桌面端「从浏览器获取配置」的任务目标（渠道、包名、App ID、备注）及已归档应用列表；
// 3. 保留各商店一键采集、响应嗅探、下载捕获、自动识别和点选拾取；
// 4. 采集完成后发送到发版台桌面端，由用户在桌面端弹窗确认加密保存并执行只读核验。
/* global SHIPDESK, SHIPDESK_PANEL_CSS */
(() => {
  if (window.top !== window) return;
  const recipe = SHIPDESK.recipeForUrl(location.href);
  if (!recipe || !recipe.verified) return;
  if (document.getElementById("shipdesk-assistant-root")) return;

  const escLabel = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const MARK = '<svg viewBox="0 0 100 100" fill="currentColor"><path d="M84 12 L12 38 L44 53 L59 86 Z"/></svg>';
  const DRAFT_KEY = SHIPDESK.KEY_DRAFT(recipe.id);

  // ---- state ----
  let draft = { platform: recipe.id, label: "", packageName: "", appId: "", config: {}, files: {} };
  let paired = null;
  let offline = false;
  let pairCodeInput = "";
  let pairBusy = false;
  let pairError = "";
  let deskTask = null;
  let lastTaskId = "";
  let apps = [];
  let picking = null;
  let result = null;
  let busy = false;
  let busyAction = "";
  let stage = "idle";
  let pendingNav = null;
  let pendingConfirm = null;
  let pendingPickApp = "";
  let manualOpen = false;

  // ---- shadow host ----
  const host = document.createElement("div");
  host.id = "shipdesk-assistant-root";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = SHIPDESK_PANEL_CSS;
  root.appendChild(style);
  const launch = document.createElement("button");
  launch.className = "launch";
  launch.title = `发版台助手 · ${recipe.cn}`;
  const launchSub = recipe.flow && recipe.flow.length ? "一键获取密钥" : "采集密钥发送到发版台";
  launch.innerHTML = MARK + `<span class="lbl">发版台助手<small>${escLabel(recipe.cn)} · ${launchSub}</small></span><span class="dot"></span>`;
  const panel = document.createElement("div");
  panel.className = "panel";
  const pickbar = document.createElement("div");
  pickbar.className = "pickbar";
  const notice = document.createElement("div");
  notice.className = "pickbar notice";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  const bubbleText = recipe.flow && recipe.flow.length
    ? `${escLabel(recipe.cn)}的密钥在哪？点这里，一键导入发版台 👇`
    : `${escLabel(recipe.cn)}的密钥怎么拿？点这里看步骤 👇`;
  bubble.innerHTML = `<span>${bubbleText}</span><button class="bx" title="知道了">×</button>`;
  bubble.addEventListener("click", (e) => {
    if (e.target.classList.contains("bx")) { hideBubble(); return; }
    hideBubble(); hideNotice(); togglePanel(true);
  });
  function hideBubble() { bubble.classList.remove("on"); try { chrome.storage.session.set({ launcherSeen: true }); } catch { /* ignore */ } }
  root.append(launch, panel, pickbar, notice, bubble);
  notice.addEventListener("click", (e) => { if (e.target.dataset.n === "open") { hideNotice(); togglePanel(true); } if (e.target.dataset.n === "x") hideNotice(); });
  function showNotice(html) { notice.innerHTML = `<span>${html}</span><button class="mini" data-n="open">打开面板</button><button class="x" data-n="x" title="关闭">×</button>`; notice.classList.add("on"); }
  function hideNotice() { notice.classList.remove("on"); }
  document.documentElement.appendChild(host);

  launch.addEventListener("click", () => { hideNotice(); togglePanel(); });
  (async () => {
    let seen = false;
    try { ({ launcherSeen: seen } = await chrome.storage.session.get("launcherSeen")); } catch { /* ignore */ }
    if (!seen) {
      launch.classList.add("attn"); bubble.classList.add("on");
      setTimeout(() => { launch.classList.remove("attn"); bubble.classList.remove("on"); }, 30000);
    }
  })();

  function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  function activeTask() {
    return deskTask && SHIPDESK.taskMatchesRecipe(deskTask, recipe) ? deskTask : null;
  }

  function applyTaskToDraft(task) {
    if (!task || !SHIPDESK.taskMatchesRecipe(task, recipe)) {
      lastTaskId = "";
      return;
    }
    if (task.id !== lastTaskId) {
      lastTaskId = task.id;
      draft.platform = task.platform || recipe.id;
      if (task.label) draft.label = task.label;
      if (task.packageName) draft.packageName = task.packageName;
      if (task.appId) draft.appId = task.appId;
      saveDraft();
    } else {
      draft.platform = task.platform || draft.platform || recipe.id;
      if (task.packageName) draft.packageName = task.packageName;
      if (task.appId) draft.appId = task.appId;
    }
  }

  function tencentAppsMap() {
    if (recipe.id !== "tencent" || !draft.config.__tencent_map) return null;
    try {
      const obj = JSON.parse(draft.config.__tencent_map);
      return obj && typeof obj === "object" && Object.keys(obj).length ? obj : null;
    } catch {
      return null;
    }
  }

  function readyToSubmitNow() {
    if (!paired || offline) return false;
    if (!String(draft.packageName || "").trim()) return false;
    const missing = recipe.fields.filter((f) => f.required && !draft.config[f.key]);
    if (missing.length) return false;
    if (typeof recipe.validate === "function" && recipe.validate(draft.config, draft)) return false;
    return true;
  }

  // ---- render ----
  function render() {
    const fields = recipe.fields;
    const hasFields = fields.length > 0;
    const captured = fields.filter((f) => valueOf(f)).length;
    launch.classList.toggle("has-draft", captured > 0);
    const task = activeTask();

    let connHtml = "";
    if (paired && !offline) {
      connHtml = `<div class="conn"><span class="sdot"></span><span style="flex:1">已连接发版台桌面端</span><button class="mini" data-act="refresh-state">刷新任务</button></div>`;
      if (task) {
        const pLabel = (recipe.platforms && recipe.platforms.find((p) => p.id === task.platform)?.label) || recipe.cn;
        const meta = [pLabel, task.packageName || "待填包名", task.appId ? `App ID ${task.appId}` : ""].filter(Boolean).join(" · ");
        connHtml += `<div class="task-banner"><strong>桌面端正在等待此配置</strong><span>${esc(meta)}</span></div>`;
      }
    } else if (offline) {
      connHtml = `<div class="conn-box"><div class="conn-top"><span class="sdot"></span><span style="flex:1">无法连接本机发版台（127.0.0.1:43728）</span><button class="mini" data-act="refresh-state">重试</button></div><div class="hint" style="margin-top:0">请先启动发版台（ShipDesk）桌面端后再重试。</div></div>`;
    } else {
      connHtml = `<div class="conn-box">
        <div class="conn-top"><span class="sdot"></span><span>还没连接发版台桌面端</span></div>
        <div class="row">
          <input class="in" data-k="__paircode" placeholder="粘贴桌面端「本地设置」生成的一次性配对码" value="${esc(pairCodeInput)}" autocomplete="off" spellcheck="false" ${pairBusy ? "disabled" : ""}>
          <button class="mini acc" data-act="pair" ${pairBusy ? "disabled" : ""}>${pairBusy ? "连接中…" : "连接"}</button>
        </div>
        ${pairError ? `<div class="msg err" style="margin-top:8px">${esc(pairError)}</div>` : '<div class="hint">打开发版台桌面端 → 本地设置 → 生成一次性配对码（5 分钟有效）。</div>'}
      </div>`;
    }

    const preHtml = recipe.prereq.length
      ? `<div class="sec"><div class="sec-t">先确认</div><ul class="pre">${recipe.prereq.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : "";

    const hasFlow = !!(recipe.flow && recipe.flow.length);
    const stepsHtml = `<div class="sec"><div class="sec-t">在 ${esc(recipe.product)} 里</div><ol class="steps">${recipe.steps.map((s, i) => `<li><span class="n">${i + 1}</span><div style="flex:1;min-width:0"><div class="st">${esc(s.t)}</div>${s.d ? `<div class="sd">${esc(s.d)}</div>` : ""}</div>${s.action ? `<button class="mini ${busyAction === s.action ? "on" : ""}" data-action="${esc(s.action)}" ${busyAction ? "disabled" : ""}>${busyAction === s.action ? "正在点…" : "帮我点"}</button>` : ""}</li>`).join("")}</ol></div>`;

    const running = stage !== "idle" && stage !== "done" && stage !== "error";

    // 平台切换（华为后台支持 huawei / harmony）
    const platformHtml = recipe.platforms
      ? `<div class="field"><label>目标分发渠道<b>*</b></label><select class="sel" data-k="__platform" ${task || running ? "disabled" : ""}>${recipe.platforms.map((p) => `<option value="${esc(p.id)}" ${(draft.platform || recipe.id) === p.id ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></div>`
      : "";

    // 应用宝采集到的应用下拉选择器
    const tcMap = tencentAppsMap();
    const tcPickerHtml = tcMap
      ? `<div class="field"><label><span>从应用宝已采集列表选择</span></label><select class="sel" data-k="__tencent_pick" ${task && task.packageName ? "disabled" : ""}><option value="">请选择要导入到发版台的应用（共 ${Object.keys(tcMap).length} 个）</option>${Object.entries(tcMap).map(([pkg, id]) => `<option value="${esc(pkg)}" ${draft.packageName === pkg ? "selected" : ""}>${esc(pkg)} · App ID ${esc(id)}</option>`).join("")}</select></div>`
      : "";

    // 桌面端已有应用快速填充
    const appQuickHtml = apps.length && !(task && task.packageName)
      ? `<select class="sel" data-k="__app_quick" style="margin-bottom:6px" ${running ? "disabled" : ""}><option value="">从发版台已有应用快速填充包名…</option>${apps.map((a) => `<option value="${esc(a.packageName)}" ${draft.packageName === a.packageName ? "selected" : ""}>${esc(a.name)} · ${esc(a.packageName)}</option>`).join("")}</select>`
      : "";

    const targetMetaHtml = `
      ${platformHtml}
      ${tcPickerHtml}
      <div class="field">
        <label><span>目标应用包名${recipe.id === "tencent" ? "（可自动采集或手填）" : ""}<b>*</b></span></label>
        ${appQuickHtml}
        <input class="in ${draft.packageName ? "ok" : ""}" data-k="__pkg" placeholder="如 com.example.app" value="${esc(draft.packageName)}" autocomplete="off" spellcheck="false" ${task && task.packageName ? "readonly" : ""} ${running ? "disabled" : ""}>
      </div>
      ${recipe.needsAppId ? `<div class="field"><label><span>应用 App ID<b>*</b></span></label><input class="in ${draft.appId ? "ok" : ""}" data-k="__appid" placeholder="纯数字，如 1101234567" value="${esc(draft.appId)}" autocomplete="off" spellcheck="false" ${task && task.appId ? "readonly" : ""} ${running ? "disabled" : ""}></div>` : ""}
      <div class="field"><label>账号备注（可选）</label><input class="in" data-k="__label" placeholder="默认「${esc(recipe.cn)}账号」" value="${esc(draft.label)}" ${running ? "disabled" : ""}></div>
    `;

    let formHtml = "";
    if (hasFields) {
      const autoable = fields.some((f) => f.hints && f.hints.length);
      formHtml = `<div class="sec"><div class="sec-t" style="display:flex;justify-content:space-between;align-items:center">采集字段
        ${autoable ? '<button class="mini" data-act="auto">自动识别本页</button>' : ""}</div>` +
        fields.map((f) => fieldHtml(f)).join("") +
        (!hasFlow ? targetMetaHtml : "") +
        (result && !hasFlow ? `<div class="msg ${result.kind}">${result.html}</div>` : "") +
        `<div class="actions"><button class="btn acc" data-act="save" ${busy || !paired || offline ? "disabled" : ""}>${busy ? "等待桌面端确认…" : "发送到发版台并验证"}</button><button class="btn ghost" data-act="clear">清空</button></div>
        <div class="hint">发送后会在发版台桌面端弹窗请你确认「加密导入」，并在本机执行只读验证。</div></div>`;
    } else {
      formHtml = `<div class="msg warn">请按上面的步骤拿到密钥后，直接在发版台桌面端「商店账号 → 添加商店账号」导入。</div>` +
        (result ? `<div class="msg ${result.kind}">${result.html}</div>` : "");
    }

    let bodyHtml;
    if (hasFlow) {
      // 小米在一键向导里也展示公钥证书文件选择，方便未自动下载时一步选文件并发送
      const wizardFileFields = recipe.id === "xiaomi" ? recipe.fields.filter((f) => f.kind.startsWith("file")) : [];
      const wizardFileHtml = wizardFileFields.map((f) => fieldHtml(f)).join("");
      const doneText = recipe.doneBtnText || "再获取一个";
      const wizardHint = recipe.wizardHint || "填写目标应用包名后，扩展会跳到密钥页、打开创建弹窗并填好；你点「确认」下载密钥后自动发送到发版台桌面端确认。";
      const canManualSend = !running && paired && !offline && readyToSubmitNow() && (stage !== "done") && (pendingPickApp || (recipe.id === "xiaomi" && draft.config.privateKey && draft.config.publicKey) || (recipe.id === "huawei" && draft.config.serviceAccountJson));

      const wizard = `<div class="sec wizard">
        ${targetMetaHtml}
        ${wizardFileHtml}
        <button class="btn acc" data-oneclick="1" ${running || busy || !paired || offline ? "disabled" : ""}>${busy ? "等待桌面端确认…" : running ? "进行中…" : pendingConfirm ? esc(pendingConfirm.label) : stage === "done" ? doneText : "一键获取并导入发版台"}</button>
        ${canManualSend ? `<button class="btn acc" data-act="save" style="margin-top:8px" ${busy ? "disabled" : ""}>${busy ? "等待桌面端确认…" : "立即发送到发版台"}</button>` : ""}
        ${pendingConfirm && !running ? `<div class="hint">${esc(pendingConfirm.hint || "")}</div>` : stage === "idle" ? `<div class="hint">${esc(wizardHint)}</div>` : stage === "done" && recipe.doneHint ? `<div class="hint">${esc(recipe.doneHint)}</div>` : ""}
        ${progressHtml()}
        ${pendingNav ? `<button class="btn acc" data-nav="1" style="margin-top:10px">${esc(pendingNav.label)}</button><div class="hint">会打开 ${esc(pendingNav.url.replace(/^https?:\/\//, ""))}，落地后自动接着采集。</div>` : ""}
      </div>`;
      const manual = recipe.noManual ? "" : `<details class="manual" ${manualOpen ? "open" : ""}><summary>手动模式：按步骤操作、自动识别或选文件</summary>${preHtml}${stepsHtml}${formHtml}</details>`;
      bodyHtml = connHtml + '<div style="height:12px"></div>' + wizard + manual;
    } else {
      bodyHtml = connHtml + '<div style="height:12px"></div>' + preHtml + stepsHtml + formHtml;
    }

    panel.innerHTML = `
      <div class="head"><span class="mark">${MARK}</span><div class="t">发版台助手<small>${esc(recipe.cn)} · ${esc(recipe.product)}</small></div><button class="x" data-act="close" title="收起">×</button></div>
      <div class="body">${bodyHtml}</div>`;
    if (result) { const m = panel.querySelector(".msg"); if (m) m.scrollIntoView({ block: "nearest" }); }
  }

  function progressHtml() {
    if (stage === "idle") return "";
    const defaultOrder = ["goto", "filling", "confirm", "captured", "saving", "done"];
    const order = recipe.progressOrder || defaultOrder;
    const defaultLabels = { goto: "跳到密钥页", filling: "打开创建弹窗并填好", confirm: "你点弹窗上的「确认」", captured: "抓到下载的密钥文件", saving: "发送到发版台并验证", done: "完成" };
    const labels = Object.assign(defaultLabels, recipe.progressLabels || {});
    const cur = stage === "error" ? -1 : order.indexOf(stage);
    const items = order.filter((k) => k !== "done").map((k, i) => {
      const st = stage === "error" ? (i < errorAt ? "ok" : i === errorAt ? "err" : "") : (i < cur || stage === "done" ? "ok" : i === cur ? "cur" : "");
      return `<li class="${st}"><span class="pn">${st === "ok" ? "✓" : st === "err" ? "!" : i + 1}</span>${esc(labels[k])}${st === "cur" && k === "confirm" ? '<span class="pw">← 请在页面操作</span>' : ""}</li>`;
    }).join("");
    const res = result ? `<div class="msg ${result.kind}">${result.html}</div>` : "";
    return `<ol class="prog">${items}</ol>${res}`;
  }
  let errorAt = 0;
  function setStage(s) {
    stage = s;
    const order = recipe.progressOrder || ["goto", "filling", "confirm", "captured", "saving", "done"];
    if (s !== "error") errorAt = order.indexOf(s);
    render();
  }

  function valueOf(f) {
    if (f.kind === "file-text") return draft.config[f.key] ? (draft.files[f.key] || "已选择文件") : "";
    return draft.config[f.key] || "";
  }

  function fieldHtml(f) {
    const req = f.required ? "<b>*</b>" : "";
    const v = draft.config[f.key] || "";
    const okc = v ? "ok" : "";
    if (f.kind === "file-text") {
      return `<div class="field"><label><span>${esc(f.label)}${req}</span></label>
        <div class="file"><span class="name ${okc}">${esc(draft.files[f.key] || "还没选择文件")}</span>
        <label class="mini">选文件<input type="file" data-file="${esc(f.key)}" accept="${esc(f.accept || "")}"></label>
        ${v ? `<button class="mini" data-unfile="${esc(f.key)}">移除</button>` : ""}</div></div>`;
    }
    const pickBtn = `<button class="mini ${picking === f.key ? "on" : ""}" data-pick="${esc(f.key)}">${picking === f.key ? "点页面上的值…" : "点选"}</button>`;
    if (f.kind === "multiline") {
      return `<div class="field"><label><span>${esc(f.label)}${req}</span>${pickBtn}</label><textarea class="in ${okc}" data-k="${esc(f.key)}" spellcheck="false" placeholder="${esc(f.placeholder || "")}">${esc(v)}</textarea></div>`;
    }
    const type = f.kind === "secret" ? "password" : "text";
    return `<div class="field"><label><span>${esc(f.label)}${req}</span>${pickBtn}</label>
      <div class="row"><input class="in ${okc}" type="${type}" data-k="${esc(f.key)}" spellcheck="false" autocomplete="off" placeholder="${esc(f.placeholder || "")}" value="${esc(v)}">${f.kind === "secret" ? `<button class="mini" data-eye="${esc(f.key)}">显示</button>` : ""}</div></div>`;
  }

  // ---- events (delegated) ----
  panel.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-act],[data-pick],[data-eye],[data-unfile],[data-action],[data-oneclick],[data-nav]");
    if (!t) return;
    if (t.dataset.act === "close") return togglePanel(false);
    if (t.dataset.act === "refresh-state") return refreshState();
    if (t.dataset.act === "pair") return doPair();
    if (t.dataset.act === "auto") return autoDetect();
    if (t.dataset.act === "clear") {
      const task = activeTask();
      draft = {
        platform: (task && task.platform) || recipe.id,
        label: (task && task.label) || "",
        packageName: (task && task.packageName) || "",
        appId: (task && task.appId) || "",
        config: {},
        files: {},
      };
      result = null; pendingConfirm = null; pendingPickApp = ""; stage = "idle";
      await saveDraft();
      return render();
    }
    if (t.dataset.act === "save") return submit();
    if (t.dataset.action) return runAction(t.dataset.action);
    if (t.dataset.oneclick) return oneClick();
    if (t.dataset.nav && pendingNav) {
      const { url } = pendingNav;
      chrome.storage.session.set({ [SHIPDESK.KEY_PENDING]: recipe.id, ["autorun:" + recipe.id]: true }).catch(() => {});
      location.href = url;
      return;
    }
    if (t.dataset.pick) return startPick(t.dataset.pick);
    if (t.dataset.eye) {
      const inp = panel.querySelector(`input[data-k="${t.dataset.eye}"]`);
      if (inp) { inp.type = inp.type === "password" ? "text" : "password"; t.textContent = inp.type === "password" ? "显示" : "隐藏"; }
      return;
    }
    if (t.dataset.unfile) { delete draft.config[t.dataset.unfile]; delete draft.files[t.dataset.unfile]; await saveDraft(); return render(); }
  });

  panel.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target && e.target.dataset && e.target.dataset.k === "__paircode") {
      e.preventDefault();
      doPair();
    }
  });

  panel.addEventListener("toggle", (e) => { if (e.target.classList && e.target.classList.contains("manual")) manualOpen = e.target.open; }, true);

  panel.addEventListener("input", async (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    if (k === "__paircode") { pairCodeInput = e.target.value; pairError = ""; return; }
    if (k === "__label") draft.label = e.target.value;
    else if (k === "__pkg") draft.packageName = e.target.value.trim();
    else if (k === "__appid") draft.appId = e.target.value.trim();
    else draft.config[k] = e.target.value;
    e.target.classList.toggle("ok", !!e.target.value);
    await saveDraft();
    launch.classList.toggle("has-draft", recipe.fields.some((f) => valueOf(f)));
  });

  panel.addEventListener("change", async (e) => {
    const k = e.target.dataset.k;
    if (k === "__platform") {
      draft.platform = e.target.value;
      await saveDraft();
      return render();
    }
    if (k === "__app_quick") {
      if (e.target.value) {
        draft.packageName = e.target.value;
        const tcMap = tencentAppsMap();
        if (tcMap && tcMap[draft.packageName]) draft.appId = String(tcMap[draft.packageName]);
        await saveDraft();
        render();
      }
      return;
    }
    if (k === "__tencent_pick") {
      const pkg = e.target.value;
      const tcMap = tencentAppsMap();
      if (pkg && tcMap && tcMap[pkg]) {
        draft.packageName = pkg;
        draft.appId = String(tcMap[pkg]);
        await saveDraft();
        render();
      }
      return;
    }
    const fk = e.target.dataset.file;
    if (!fk) return;
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      draft.config[fk] = await SHIPDESK.readCredentialFile(file, fk);
      draft.files[fk] = file.name;
      await saveDraft();
      render();
    } catch (err) {
      result = { kind: "err", html: "读取文件失败：" + esc(err.message || err) };
      render();
    }
  });

  async function doPair() {
    if (pairBusy) return;
    const code = String(pairCodeInput || "").trim();
    if (!code) { pairError = "请粘贴发版台桌面端生成的配对码"; render(); return; }
    pairBusy = true; pairError = ""; render();
    const r = await SHIPDESK.send({ type: "pair", code });
    pairBusy = false;
    if (r.ok) {
      paired = r.paired;
      offline = false;
      pairCodeInput = "";
      deskTask = r.task || null;
      apps = Array.isArray(r.apps) ? r.apps : [];
      applyTaskToDraft(deskTask);
    } else {
      pairError = r.error || "配对失败";
    }
    render();
  }

  async function preloadFields() {
    if (typeof recipe.preload === "function") {
      try {
        const pre = await recipe.preload({ docs, byText, textOf, draft });
        if (pre && typeof pre === "object") {
          let changed = false;
          for (const [k, v] of Object.entries(pre)) {
            if (v && !draft.config[k]) { draft.config[k] = v; changed = true; }
          }
          if (changed) { await saveDraft(); render(); }
        }
      } catch { /* ignore */ }
    }
  }

  function togglePanel(force) {
    const open = force === undefined ? !panel.classList.contains("open") : force;
    panel.classList.toggle("open", open);
    launch.classList.toggle("hide", open);
    if (open) {
      launch.classList.remove("attn"); bubble.classList.remove("on");
      try { chrome.storage.session.set({ launcherSeen: true }); } catch { /* ignore */ }
      refreshState(); ensureHook(); preloadFields();
    }
  }

  // ---- storage ----
  async function loadDraft() {
    try {
      const { [DRAFT_KEY]: d } = await chrome.storage.session.get(DRAFT_KEY);
      if (d) draft = { platform: recipe.id, label: "", packageName: "", appId: "", config: {}, files: {}, ...d };
    } catch { /* ignore */ }
  }
  async function saveDraft() {
    try { await chrome.storage.session.set({ [DRAFT_KEY]: draft }); } catch { /* ignore */ }
  }
  async function clearDraft() {
    const task = activeTask();
    draft = {
      platform: (task && task.platform) || recipe.id,
      label: "",
      packageName: "",
      appId: "",
      config: {},
      files: {},
    };
    try { await chrome.storage.session.remove(DRAFT_KEY); } catch { /* ignore */ }
  }
  async function refreshState() {
    const st = await SHIPDESK.send({ type: "state" });
    if (st.ok) {
      paired = st.paired || null;
      offline = !!st.offline;
      deskTask = st.task || null;
      apps = Array.isArray(st.apps) ? st.apps : [];
      applyTaskToDraft(deskTask);
    }
    render();
  }

  // ---- auto detect ----
  function docs() {
    const out = [document];
    document.querySelectorAll("iframe").forEach((f) => {
      try { const d = f.contentDocument; if (d && d.body) out.push(d); } catch { /* 跨域 */ }
    });
    return out;
  }
  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return false;
    const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    const cs = win.getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }
  function textOf(el) { return (el.innerText || el.textContent || "").trim(); }
  function valuesIn(el) {
    const out = [];
    el.querySelectorAll("input,textarea").forEach((i) => { if (i.value) out.push(i.value); });
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean).join(" ");
    if (own) out.push(own);
    el.querySelectorAll("*").forEach((c) => { if (!c.children.length) { const t = textOf(c); if (t) out.push(t); } });
    const t = textOf(el);
    if (t) out.push(t);
    return out;
  }
  function plausible(f, raw) {
    let v = String(raw || "").trim();
    if (!v || v.length > 4096 || /^[•*·]+$/.test(v)) return "";
    const m = v.match(/[:：]\s*([^\s:：]+)\s*$/);
    if (m && f.hints && f.hints.some((re) => re.test(v))) v = m[1];
    if (f.pattern) {
      if (f.pattern.test(v)) return v;
      const parts = v.split(/\s+/);
      if (parts.length <= 6) { const hit = parts.find((x) => f.pattern.test(x)); if (hit) return hit; }
      return "";
    }
    return v.length >= 4 && !/\n/.test(v) ? v : "";
  }
  function detectField(f) {
    if (!f.hints || !f.hints.length) return "";
    const labels = [];
    for (const doc of docs()) {
      const all = doc.body.querySelectorAll("label,th,td,dt,dd,span,div,p,strong,b,li,h1,h2,h3,h4");
      for (const el of all) {
        if (el.children.length > 3) continue;
        const t = textOf(el);
        if (!t || t.length > 60) continue;
        if (f.hints.some((re) => re.test(t)) && isVisible(el)) labels.push(el);
        if (labels.length > 40) break;
      }
    }
    for (const label of labels) {
      const cands = [];
      if (label.tagName === "LABEL" && label.htmlFor) {
        const inp = label.ownerDocument.getElementById(label.htmlFor);
        if (inp && inp.value) cands.push(inp.value);
      }
      const inner = plausible(f, textOf(label));
      if (inner && f.hints.some((re) => re.test(textOf(label)))) cands.push(textOf(label));
      let node = label;
      for (let depth = 0; depth < 4 && node; depth++, node = node.parentElement) {
        let sib = node.nextElementSibling;
        for (let n = 0; sib && n < 3; n++, sib = sib.nextElementSibling) cands.push(...valuesIn(sib));
        if (node.parentElement && node.parentElement.tagName === "TR") break;
      }
      for (const c of cands) { const v = plausible(f, c); if (v) return v; }
    }
    return "";
  }
  async function autoDetect() {
    let n = 0;
    if (typeof recipe.detect === "function") {
      try {
        const custom = await recipe.detect({ docs, byText, textOf, draft });
        if (custom && typeof custom === "object") {
          for (const [k, v] of Object.entries(custom)) {
            if (v && !draft.config[k]) { draft.config[k] = v; n++; }
          }
        }
      } catch { /* ignore */ }
    }
    for (const f of recipe.fields) {
      if (f.kind.startsWith("file") || draft.config[f.key]) continue;
      const v = detectField(f);
      if (v) { draft.config[f.key] = v; n++; }
    }
    await saveDraft();
    result = n ? { kind: "ok", html: `识别到 ${n} 个字段，请核对后发送到发版台。没识别到的可以用「点选」。` } : { kind: "warn", html: "这一页上没找到像密钥的内容。走到显示密钥的那一页再试，或者用「点选」。" };
    render();
  }

  // ---- pick mode ----
  let lastHover = null;
  let pickDocs = [];
  function startPick(key) {
    if (picking === key) return stopPick();
    picking = key;
    const f = recipe.fields.find((x) => x.key === key);
    pickbar.innerHTML = `点一下页面上的 <b>${esc(f.label)}</b>，Esc 取消`;
    pickbar.classList.add("on");
    pickDocs = docs();
    for (const d of pickDocs) {
      d.addEventListener("mouseover", onHover, true);
      d.addEventListener("click", onPickClick, true);
      d.addEventListener("keydown", onKey, true);
    }
    render();
  }
  function stopPick() {
    picking = null;
    pickbar.classList.remove("on");
    if (lastHover) { lastHover.style.outline = lastHover.__sdOutline || ""; lastHover = null; }
    for (const d of pickDocs) {
      d.removeEventListener("mouseover", onHover, true);
      d.removeEventListener("click", onPickClick, true);
      d.removeEventListener("keydown", onKey, true);
    }
    pickDocs = [];
    render();
  }
  function onHover(e) {
    const el = e.target;
    if (!el || !el.style || host.contains(el)) return;
    if (lastHover && lastHover !== el) lastHover.style.outline = lastHover.__sdOutline || "";
    if (el !== lastHover) { el.__sdOutline = el.style.outline; el.style.outline = "2px solid #18E299"; lastHover = el; }
  }
  function onKey(e) { if (e.key === "Escape") { e.preventDefault(); stopPick(); } }
  async function onPickClick(e) {
    const el = e.target;
    if (!el || host.contains(el)) return;
    e.preventDefault(); e.stopPropagation();
    const key = picking;
    const f = recipe.fields.find((x) => x.key === key);
    const v = (el.tagName === "INPUT" || el.tagName === "TEXTAREA") ? el.value : textOf(el);
    const cleaned = plausible(f, v) || v.trim();
    stopPick();
    if (!cleaned) { result = { kind: "warn", html: "这个位置上没有文字。" }; return render(); }
    draft.config[key] = cleaned;
    await saveDraft();
    result = f.pattern && !f.pattern.test(cleaned)
      ? { kind: "warn", html: `已填入「${esc(SHIPDESK.maskSecret(cleaned))}」，但看起来不太像 ${esc(f.label)}，发送前请核对。` }
      : null;
    render();
  }

  // ---- helpers for recipe actions ----
  function byText(sel, re, rootNode) {
    const roots = rootNode ? [rootNode] : docs().map((d) => d.body);
    for (const r of roots) {
      for (const el of r.querySelectorAll(sel)) {
        if (re.test(textOf(el)) && el.getClientRects().length) return el;
      }
    }
    return null;
  }
  function setInput(inp, value) {
    const proto = Object.getPrototypeOf(inp);
    const desc = Object.getOwnPropertyDescriptor(proto, "value") || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    if (desc && desc.set) desc.set.call(inp, value); else inp.value = value;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function highlight(el) {
    if (!el) return;
    el.style.outline = "3px solid #18E299";
    el.style.outlineOffset = "3px";
    const doc = el.ownerDocument || document;
    if (!doc.getElementById("shipdesk-highlight-style")) {
      const st = doc.createElement("style");
      st.id = "shipdesk-highlight-style";
      st.textContent = `
        @keyframes shipdesk-glow {
          0%, 100% { box-shadow: 0 0 8px #18E299, 0 0 16px rgba(24,226,153,.5); }
          50% { box-shadow: 0 0 22px #18E299, 0 0 40px rgba(24,226,153,.85), 0 0 60px rgba(24,226,153,.4); }
        }
        .shipdesk-glow-target {
          animation: shipdesk-glow 1.4s ease-in-out infinite alternate !important;
          transition: box-shadow .2s ease-in-out !important;
        }
      `;
      (doc.head || doc.documentElement).appendChild(st);
    }
    doc.querySelectorAll(".shipdesk-glow-target").forEach((e) => e.classList.remove("shipdesk-glow-target"));
    el.classList.add("shipdesk-glow-target");
    el.addEventListener("click", () => {
      el.classList.remove("shipdesk-glow-target");
      el.style.outline = "";
      el.style.outlineOffset = "";
    }, { once: true });
    try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ignore */ }
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms = 4000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = fn(); if (v) return v; await wait(120); }
    return null;
  }
  function onConsolePage() {
    if ((recipe.flowPages || []).some((re) => re.test(location.href))) return true;
    try {
      const target = new URL(recipe.console);
      const cur = new URL(location.href);
      if (cur.origin !== target.origin) return false;
      const targetPath = target.pathname.replace(/\/+$/, "");
      const curPath = cur.pathname.replace(/\/+$/, "");
      if (curPath !== targetPath) return false;
      if (target.hash && cur.hash !== target.hash) return false;
      return true;
    } catch {
      return location.href.split("#")[0] === recipe.console.split("#")[0];
    }
  }

  let sniffSeq = 0;
  function responses(timeout = 1200) {
    return new Promise((resolve) => {
      const id = ++sniffSeq;
      let done = false;
      const onMsg = (e) => {
        const d = e.data;
        if (e.source !== window || !d || d.source !== "shipdesk-assistant-sniff" || d.type !== "sniff-res" || d.id !== id) return;
        done = true; window.removeEventListener("message", onMsg);
        resolve((d.entries || []).map((x) => { try { return { url: x.url, json: JSON.parse(x.text) }; } catch { return null; } }).filter(Boolean));
      };
      window.addEventListener("message", onMsg);
      window.postMessage({ source: "shipdesk-assistant", type: "sniff-req", id }, location.origin);
      setTimeout(() => { if (!done) { window.removeEventListener("message", onMsg); resolve([]); } }, timeout);
    });
  }

  function storage() {
    const out = [];
    for (const d of docs()) {
      const w = d.defaultView;
      if (!w) continue;
      for (const [where, store] of [["local", "localStorage"], ["session", "sessionStorage"]]) {
        let s;
        try { s = w[store]; if (!s) continue; } catch { continue; }
        let keys = [];
        try { keys = Object.keys(s); } catch { continue; }
        for (const k of keys) {
          let v;
          try { v = s.getItem(k); } catch { continue; }
          if (!v || v.length > 64 * 1024) continue;
          let json = null;
          const t = v.trimStart();
          if (t[0] === "{" || t[0] === "[") { try { json = JSON.parse(v); } catch { /* ignore */ } }
          out.push({ where, key: k, text: v, json });
        }
      }
    }
    return out;
  }

  function deepFind(obj, names, ok) {
    const want = names.map((n) => n.toLowerCase());
    const seen = new Set();
    const walk = (o, depth) => {
      if (!o || typeof o !== "object" || depth > 8 || seen.has(o)) return null;
      seen.add(o);
      for (const [k, v] of Object.entries(o)) {
        if (want.includes(k.toLowerCase()) && (typeof v === "string" || typeof v === "number")) {
          const s = String(v).trim();
          if (s && (!ok || ok(s))) return s;
        }
      }
      for (const v of Object.values(o)) { const r = walk(v, depth + 1); if (r) return r; }
      return null;
    };
    return walk(obj, 0);
  }

  function scanText(re) {
    for (const d of docs()) {
      for (const inp of d.querySelectorAll("input, textarea")) {
        const v = (inp.value || inp.getAttribute("value") || inp.placeholder || "").trim();
        const m = v.match(re); if (m) return m[0];
      }
      const m = (d.body && d.body.innerText || "").match(re);
      if (m) return m[0];
    }
    return "";
  }

  async function reloadAndResume(reason) {
    const guard = "sniffReload:" + recipe.id;
    let already = false;
    try { ({ [guard]: already } = await chrome.storage.session.get(guard)); } catch { /* ignore */ }
    if (already) return false;
    try { await chrome.storage.session.set({ [guard]: true, ["autorun:" + recipe.id]: true, [SHIPDESK.KEY_PENDING]: recipe.id }); } catch { /* ignore */ }
    result = { kind: "ok", html: esc(reason || "正在刷新页面重试…") };
    render();
    location.reload();
    return true;
  }

  function requestNav(url, label, navStage) { pendingNav = { url, label, stage: navStage }; render(); }
  function requestPickApp(hint) { pendingPickApp = hint || "请在上方选择目标应用后点击发送。"; render(); }

  async function runAction(id, extra = {}) {
    if (id === "goto") {
      if (!onConsolePage()) { location.href = recipe.console; return false; }
      result = { kind: "ok", html: "已经在这一页了。" }; render(); return true;
    }
    const fn = recipe.actions && recipe.actions[id];
    if (!fn) return false;
    busyAction = id; result = null; render();
    try {
      await ensureHook();
      const msg = await fn({
        docs, byText, setInput, highlight, wait, waitFor, draft, textOf,
        responses, storage, deepFind, scanText, reloadAndResume, requestNav,
        requestPickApp, onConsolePage,
        bytesToCredentialText: SHIPDESK.bytesToCredentialText,
        ...extra,
      });
      await saveDraft();
      result = { kind: "ok", html: esc(msg || "已完成。") };
      busyAction = ""; render();
      if (!autoSave) {
        togglePanel(false);
        showNotice(esc(msg || "已完成。"));
      }
      return true;
    } catch (e) {
      result = { kind: "warn", html: esc(e.message || String(e)) };
      if (e && e.confirm && e.confirm.kind && e.confirm.label) pendingConfirm = e.confirm;
    }
    busyAction = ""; render();
    return false;
  }

  async function checkLogin() {
    const url = location.href;
    if (/login|passport|account\.xiaomi\.com|id\d*\.cloud\.huawei\.com|portal\/loginAuth/i.test(url)) return false;
    for (const d of docs()) {
      if (d.querySelector("#login_form, .login-container, form[action*='login']")) return false;
    }
    if (typeof recipe.isLoggedIn === "function") {
      try { return await recipe.isLoggedIn({ docs, byText, textOf, draft }); } catch { /* ignore */ }
    }
    return true;
  }

  let autoSave = false;
  async function oneClick() {
    const flow = recipe.flow || [];
    if (!flow.length) return;
    const confirmed = pendingConfirm ? pendingConfirm.kind : stage === "done" ? "reset" : "";
    const isReset = !!confirmed;
    pendingConfirm = null;
    pendingPickApp = "";
    result = null;

    // 除应用宝可自动从应用列表页拉取包名外，其余渠道需先填目标包名，避免采集完却无法提交到发版台。
    if (recipe.id !== "tencent" && !String(draft.packageName || "").trim()) {
      result = { kind: "warn", html: "发版台需要按应用包名绑定账号，请先在上方填写或选择目标应用包名，再点「一键获取并导入发版台」。" };
      render();
      const pkgInput = panel.querySelector('input[data-k="__pkg"]');
      if (pkgInput) pkgInput.focus();
      return;
    }

    const loggedIn = await checkLogin();
    if (!loggedIn) {
      result = {
        kind: "warn",
        html: `检测到您尚未登录 <b>${esc(recipe.cn)} 开放平台</b>，请先登录开发者账号后再获取密钥。`,
      };
      setStage("error");
      showNotice(`请先登录 ${esc(recipe.cn)} 开放平台开发者账号。`);
      return;
    }

    if (isReset) {
      for (const f of recipe.fields) {
        if (!f.kind.startsWith("file") || recipe.id === "huawei") {
          delete draft.config[f.key];
          delete draft.files[f.key];
        }
      }
      await saveDraft();
    }
    if (!onConsolePage()) {
      setStage("goto");
      try { await chrome.storage.session.set({ [SHIPDESK.KEY_PENDING]: recipe.id, ["autorun:" + recipe.id]: true }); } catch { /* ignore */ }
      location.href = recipe.console;
      return;
    }
    autoSave = true;
    pendingNav = null;
    setStage("filling");
    for (const id of flow) {
      if (!(await runAction(id, { isReset, confirmed }))) {
        autoSave = false;
        if (!recipe.noManual) manualOpen = true;
        setStage("error");
        return;
      }
      if (pendingNav) {
        autoSave = false;
        setStage(pendingNav.stage || "filling");
        render();
        return;
      }
      if (pendingPickApp) {
        autoSave = false;
        setStage("apps");
        render();
        return;
      }
    }

    if (readyToSubmitNow()) {
      setStage("saving");
      return submit();
    }

    setStage("confirm");
    togglePanel(false);
    showNotice(esc((result && result.html) || "请完成页面上的确认或文件下载，剩下的交给我。"));
  }

  // ---- 下载自动抓取（华为 JSON / 小米 DER 或 PEM 公钥证书） ----
  const hookedWindows = new WeakSet();
  async function ensureHook() {
    if (!recipe.fields.some((f) => f.capture)) return;
    await SHIPDESK.send({ type: "injectHook" });
    for (const d of docs()) {
      const w = d.defaultView;
      if (!w || hookedWindows.has(w)) continue;
      hookedWindows.add(w);
      w.addEventListener("message", onHookMessage);
    }
  }
  function onHookMessage(e) {
    const d = e.data;
    if (!d || d.source !== "shipdesk-assistant-hook" || d.type !== "download") return;
    ingestDownload(d);
  }
  const fingerprint = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return `${t.length}:${h}`; };
  let lastCapture = "";
  let lastSaved = "";
  async function ingestDownload({ name, mime, encoding, text, data }) {
    const f = recipe.fields.find((x) => x.capture && ((x.capture.name && x.capture.name.test(name || "")) || (x.capture.mime && x.capture.mime.test(mime || ""))));
    if (!f) return;
    let normalized = "";
    try {
      if (encoding === "base64" && data) {
        normalized = SHIPDESK.bytesToCredentialText(SHIPDESK.base64ToBytes(data), f.key);
      } else {
        normalized = String(text || "");
      }
    } catch (err) {
      result = { kind: "err", html: "解析下载文件失败：" + esc(err.message || err) };
      togglePanel(true); render();
      return;
    }
    if (!normalized) return;
    const fp = fingerprint(normalized);
    if (fp === lastSaved) {
      result = { kind: "ok", html: `这份 ${esc(name || "文件")} 刚才已经发送到发版台了，不用重复提交。` };
      togglePanel(true); render(); return;
    }
    if (fp === lastCapture) return;
    lastCapture = fp;
    draft.config[f.key] = normalized;
    draft.files[f.key] = name || "下载的文件";
    await saveDraft();
    hideNotice();
    togglePanel(true);
    if (autoSave && readyToSubmitNow()) {
      autoSave = false;
      result = { kind: "ok", html: `已自动抓到 ${esc(name || "文件")}，正在发送到发版台桌面端确认…` };
      setStage("saving");
      submit(fp);
    } else {
      result = { kind: "ok", html: `已自动抓到 ${esc(name || "文件")}，核对后点「发送到发版台」。` };
      if (stage === "confirm") setStage("captured");
      else render();
    }
  }
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "download-created" && recipe.fields.some((f) => f.capture)) {
      const filename = String(msg.filename || "").split(/[\\/]/).pop() || "";
      fetch(msg.url, { credentials: "include" })
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => {
          if (!buf) return;
          const bytes = new Uint8Array(buf);
          let bin = "";
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
          ingestDownload({ name: filename, mime: "", encoding: "base64", data: btoa(bin) });
        })
        .catch(() => {});
    }
  });

  // ---- submit to ShipDesk Desktop ----
  async function submit(capturedFp) {
    if (busy) return;
    if (!paired || offline) {
      result = { kind: "warn", html: "请先连接本机发版台桌面端。" };
      return render();
    }
    const packageName = String(draft.packageName || "").trim();
    if (!packageName) {
      result = { kind: "warn", html: "请填写目标应用包名（如 com.example.app）。" };
      return render();
    }
    const missing = recipe.fields.filter((f) => f.required && !draft.config[f.key]);
    if (missing.length) {
      result = { kind: "warn", html: "还差：" + missing.map((f) => esc(f.label)).join("、") };
      return render();
    }
    if (typeof recipe.validate === "function") {
      const bad = recipe.validate(draft.config, draft);
      if (bad) { result = { kind: "warn", html: esc(bad) }; return render(); }
    }

    const fields = {};
    const files = {};
    for (const f of recipe.fields) {
      if (f.virtual || !draft.config[f.key]) continue;
      if (f.kind.startsWith("file")) files[f.key] = draft.config[f.key];
      else fields[f.key] = draft.config[f.key];
    }

    const task = activeTask();
    const platform = (task && task.platform) || draft.platform || recipe.id;
    busy = true;
    result = { kind: "ok", html: "已发送到发版台，请在桌面端弹窗点击「加密导入」并等待验证…" };
    render();

    const r = await SHIPDESK.send({
      type: "submit",
      platform,
      label: String(draft.label || "").trim(),
      packageName,
      appId: String(draft.appId || "").trim(),
      fields,
      files,
      taskId: task ? task.id : undefined,
    });
    busy = false;

    if (r.ok) {
      const ver = r.account && r.account.verification;
      const acctName = (r.account && r.account.label) || `${recipe.cn}账号`;
      if (ver && ver.verified) {
        result = { kind: "ok", html: `「${esc(acctName)}」已加密保存至发版台，${esc(recipe.cn)}只读验证通过！` };
      } else {
        const reason = ver ? SHIPDESK.verificationLabel(ver.code) : "请在发版台「商店账号」页查看验证状态";
        result = { kind: "warn", html: `「${esc(acctName)}」已加密保存至发版台，但验证未通过：${esc(reason)}。` };
      }
      if (capturedFp) lastSaved = capturedFp;
      pendingPickApp = "";
      await clearDraft();
      launch.classList.remove("has-draft");
      if (stage !== "idle") stage = "done";
      await refreshState();
    } else {
      const hint = SHIPDESK.errorHint(r.error);
      result = { kind: "err", html: `${esc(r.error)}${hint ? `<div class="hint" style="color:inherit;opacity:.85">${esc(hint)}</div>` : ""}` };
      if (r.status === 401) { paired = null; deskTask = null; }
      if (r.offline) offline = true;
      if (stage !== "idle") {
        const order = recipe.progressOrder || ["goto", "filling", "confirm", "captured", "saving", "done"];
        errorAt = Math.max(0, order.indexOf("saving"));
        stage = "error";
        if (!recipe.noManual) manualOpen = true;
      }
    }
    render();
  }

  // ---- messages from popup / background ----
  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg && msg.type === "open-panel") { togglePanel(true); sendResponse({ ok: true }); }
  });

  // ---- init ----
  (async () => {
    await loadDraft();
    render();
    preloadFields();
    try {
      const { [SHIPDESK.KEY_PENDING]: pending, ["autorun:" + recipe.id]: autorun } = await chrome.storage.session.get([SHIPDESK.KEY_PENDING, "autorun:" + recipe.id]);
      if (pending === recipe.id) { await chrome.storage.session.remove(SHIPDESK.KEY_PENDING); togglePanel(true); }
      if (autorun) {
        await chrome.storage.session.remove("autorun:" + recipe.id);
        stage = "goto";
        togglePanel(true);
        await refreshState();
        await wait(1500);
        oneClick();
      }
    } catch { /* ignore */ }
  })();
})();
