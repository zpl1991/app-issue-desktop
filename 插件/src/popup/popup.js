/* global SHIPDESK, SHIPDESK_RECIPES */
(async () => {
  document.getElementById("ver").textContent = "v" + SHIPDESK.VERSION;
  const conn = document.getElementById("conn");
  const here = document.getElementById("here");
  const stores = document.getElementById("stores");

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  async function renderConn(errorMsg = "") {
    const st = await SHIPDESK.send({ type: "state" });
    if (!st.ok || !st.paired) {
      conn.innerHTML = `
        <div>在发版台桌面端「本地设置」生成一次性配对码，粘贴到下方连接：</div>
        <form id="pairForm" class="row">
          <input class="in" id="pairCode" placeholder="输入一次性配对码" autocomplete="off" spellcheck="false">
          <button class="btn acc" id="pairBtn" type="submit">连接</button>
        </form>
        ${errorMsg || st.error ? `<div class="err">${esc(errorMsg || st.error)}</div>` : ""}`;
      const form = document.getElementById("pairForm");
      form.onsubmit = async (e) => {
        e.preventDefault();
        const code = document.getElementById("pairCode").value.trim();
        if (!code) return renderConn("请粘贴配对码");
        const btn = document.getElementById("pairBtn");
        btn.disabled = true;
        btn.textContent = "连接中…";
        const r = await SHIPDESK.send({ type: "pair", code });
        if (r.ok) renderConn();
        else renderConn(r.error || "配对失败");
      };
      return;
    }

    if (st.offline) {
      conn.innerHTML = `
        <div class="n">本机发版台未响应</div>
        <div class="o">${esc(SHIPDESK.ENDPOINT)}</div>
        <div class="err">${esc(st.error || "请检查发版台桌面端是否正在运行")}</div>
        <div class="row">
          <button class="btn acc" id="retry">重试</button>
          <button class="btn ghost" id="unpair">断开连接</button>
        </div>`;
      document.getElementById("retry").onclick = () => renderConn();
      document.getElementById("unpair").onclick = async () => { await SHIPDESK.send({ type: "unpair" }); renderConn(); };
      return;
    }

    const task = st.task;
    const taskRecipe = task ? SHIPDESK.recipeById(task.platform) : null;
    const taskHtml = task
      ? `<div class="task">
          <strong>桌面端等待配置 · ${esc(taskRecipe ? taskRecipe.cn : task.platform)}</strong>
          <div>${esc([task.packageName || "未指定包名", task.label || ""].filter(Boolean).join(" · "))}</div>
          ${taskRecipe ? `<div class="row"><button class="btn acc" id="goTask">前往 ${esc(taskRecipe.cn)} 后台</button></div>` : ""}
        </div>`
      : "";

    conn.innerHTML = `
      <div class="n">已连接本机发版台</div>
      <div class="o">${esc(st.paired.endpoint)} · 已同步 ${st.apps ? st.apps.length : 0} 个应用</div>
      ${taskHtml}
      <div class="row">
        <button class="btn ghost" id="refresh">刷新任务</button>
        <button class="btn ghost" id="unpair">断开连接</button>
      </div>`;

    document.getElementById("refresh").onclick = () => renderConn();
    document.getElementById("unpair").onclick = async () => { await SHIPDESK.send({ type: "unpair" }); renderConn(); };
    const goTask = document.getElementById("goTask");
    if (goTask && taskRecipe) {
      goTask.onclick = async () => {
        await SHIPDESK.send({ type: "openConsole", store: taskRecipe.id });
        window.close();
      };
    }
  }

  async function renderHere() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const r = tab && tab.url ? SHIPDESK.recipeForUrl(tab.url) : null;
    if (!r || !r.verified) {
      here.innerHTML = "当前不是已适配的商店后台页面。点击下方商店打开后台，或在已打开的后台页面右下角点击「发版台助手」。";
      return;
    }
    here.innerHTML = `<div>${esc(r.cn)} · ${esc(r.product)}</div><div class="row"><button class="btn acc" id="open">打开助手面板</button></div>`;
    document.getElementById("open").onclick = async () => {
      const res = await SHIPDESK.send({ type: "openPanel", tabId: tab.id });
      if (res.ok) window.close();
      else here.insertAdjacentHTML("beforeend", `<div class="err">${esc(res.error)}</div>`);
    };
  }

  function renderStores() {
    const list = SHIPDESK_RECIPES.filter((r) => r.verified);
    stores.innerHTML = list.map((r) => `<button class="chip" data-id="${r.id}">${esc(r.cn)}</button>`).join("")
      + '<div class="note">其余渠道（App Store、Google Play、蒲公英、魅族、Samsung）请在发版台桌面端「商店账号」直接添加。</div>';
    stores.onclick = async (e) => {
      const b = e.target.closest("[data-id]");
      if (!b) return;
      await SHIPDESK.send({ type: "openConsole", store: b.dataset.id });
      window.close();
    };
  }

  renderConn();
  renderHere();
  renderStores();
})();
