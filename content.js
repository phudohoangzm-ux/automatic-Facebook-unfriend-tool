(() => {
  'use strict';
  if (window.top !== window) return;
  if (window.__bulkUnfriendLoaded) return;
  window.__bulkUnfriendLoaded = true;

  const KEY = 'bulkUnfriendJob';
  // Text Facebook shows on buttons (Vietnamese + English UI)
  const TXT = {
    friendsBtn: ['Bạn bè', 'Friends'],
    unfriend: ['Hủy kết bạn', 'Unfriend'],
    confirm: ['Xác nhận', 'Confirm'],
  };
  // Facebook warnings that mean "slow down" → stop immediately
  const BLOCKED_RE = /tạm thời bị chặn|bị hạn chế|quá nhanh|temporarily blocked|going too fast|misusing this feature|lạm dụng/i;
  const RESERVED = new Set([
    'friends', 'groups', 'pages', 'watch', 'marketplace', 'events', 'photo', 'photos',
    'reel', 'reels', 'stories', 'notifications', 'messages', 'settings', 'help', 'me',
    'gaming', 'saved', 'memories', 'bookmarks', 'login', 'checkpoint', 'privacy',
    'policies', 'ads', 'business', 'hashtag', 'search', 'home.php', 'fundraisers',
  ]);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

  const store = {
    get: () => new Promise((r) => chrome.storage.local.get(KEY, (o) => r(o[KEY] || null))),
    set: (v) => new Promise((r) => chrome.storage.local.set({ [KEY]: v }, r)),
  };

  async function waitFor(fn, timeout = 10000, step = 300) {
    const t = Date.now();
    while (Date.now() - t < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  const isFriendsPage = () =>
    /\/friends/.test(location.pathname) || new URL(location.href).searchParams.get('sk') === 'friends';

  // ---------- Profile URL handling ----------
  function toProfileUrl(href) {
    let u;
    try { u = new URL(href, location.origin); } catch { return null; }
    if (!/(^|\.)facebook\.com$/.test(u.hostname)) return null;
    const segs = u.pathname.split('/').filter(Boolean);
    let pid = u.searchParams.get('profile_id') || (u.pathname === '/profile.php' ? u.searchParams.get('id') : null);
    if (!pid && segs[0] === 'people' && /^\d+$/.test(segs[2] || '')) pid = segs[2];
    if (pid) return /^\d+$/.test(pid) ? `${location.origin}/profile.php?id=${pid}` : null;
    if (segs.length !== 1) return null;
    const s = segs[0];
    if (RESERVED.has(s.toLowerCase()) || !/^[A-Za-z0-9.]{3,}$/.test(s)) return null;
    return `${location.origin}/${s}`;
  }

  function ownIdentifiers() {
    const ids = new Set();
    const myId = (document.cookie.match(/c_user=(\d+)/) || [])[1];
    if (myId) ids.add(`${location.origin}/profile.php?id=${myId}`);
    // Current page = profile/friends tab → first segment is the profile owner
    const cur = toProfileUrl(location.pathname.split('/').filter(Boolean)[0] || '');
    if (cur) ids.add(cur);
    const curId = new URL(location.href).searchParams.get('id');
    if (curId) ids.add(`${location.origin}/profile.php?id=${curId}`);
    return ids;
  }

  function collect(into) {
    const main = document.querySelector('[role="main"]') || document.body;
    const own = ownIdentifiers();
    for (const a of main.querySelectorAll('a[href]')) {
      const name = norm(a.innerText);
      if (!name || name.length > 80 || /bạn chung|mutual/i.test(name)) continue;
      const url = toProfileUrl(a.getAttribute('href'));
      if (!url || own.has(url) || into.has(url)) continue;
      into.set(url, { url, name, checked: false });
    }
    return into;
  }

  // ---------- Shared click helpers ----------
  function findButton(scope, labels) {
    for (const el of scope.querySelectorAll('[role="button"]')) {
      if (!visible(el)) continue;
      const label = norm(el.getAttribute('aria-label'));
      const text = norm(el.innerText);
      if (labels.includes(label) || labels.includes(text)) return el;
    }
    return null;
  }

  const findUnfriendMenuItem = () => [...document.querySelectorAll('[role="menuitem"]')]
    .find((el) => visible(el) && TXT.unfriend.some((t) => norm(el.innerText).includes(t)));

  function findConfirmButton() {
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      const b = findButton(d, TXT.confirm);
      if (b) return b;
    }
    return null;
  }

  const blockedWarning = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')]
    .some((d) => visible(d) && BLOCKED_RE.test(d.innerText || ''));

  const pressEscape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));

  // Menu "Hủy kết bạn" → dialog "Xác nhận". Shared by both modes.
  async function clickUnfriendAndConfirm() {
    const item = await waitFor(findUnfriendMenuItem, 5000, 200);
    if (!item) { pressEscape(); return { ok: false, msg: 'Không thấy mục "Hủy kết bạn" trong menu' }; }
    await sleep(rand(250, 500));
    item.click();

    const confirmBtn = await waitFor(findConfirmButton, 5000, 200);
    if (!confirmBtn) { pressEscape(); return { ok: false, msg: 'Không thấy nút "Xác nhận"' }; }
    await sleep(rand(300, 600));
    confirmBtn.click();

    await waitFor(() => !confirmBtn.isConnected || !visible(confirmBtn), 4000, 200);
    await sleep(500);
    if (blockedWarning()) throw new Error('STOP: Facebook cảnh báo thao tác quá nhanh / tạm chặn tính năng');
    return { ok: true, msg: 'Đã hủy kết bạn' };
  }

  // ---------- Mode 1: on the friend's profile page ----------
  async function unfriendHere() {
    if (/checkpoint|login/.test(location.href)) throw new Error('STOP: Facebook yêu cầu xác minh/đăng nhập');
    const main = await waitFor(() => document.querySelector('[role="main"]'), 15000);
    if (!main) return { ok: false, msg: 'Trang không tải được' };

    const friendsBtn = await waitFor(() => findButton(main, TXT.friendsBtn), 12000);
    if (!friendsBtn) return { ok: false, msg: 'Không thấy nút "Bạn bè" (có thể đã không còn là bạn)' };
    friendsBtn.click();
    return clickUnfriendAndConfirm();
  }

  // ---------- Mode 2: straight from the friends list ("..." on each card) ----------
  function findCardMenuButton(url) {
    const main = document.querySelector('[role="main"]') || document.body;
    const anchors = [...main.querySelectorAll('a[href]')].filter((a) => toProfileUrl(a.getAttribute('href')) === url);
    for (const a of anchors) {
      let el = a;
      for (let i = 0; i < 12; i++) {
        el = el.parentElement;
        if (!el || el === main) break;
        // Went past the card if this container also holds another person's link
        const hasOthers = [...el.querySelectorAll('a[href]')].some((x) => {
          const u = toProfileUrl(x.getAttribute('href'));
          return u && u !== url;
        });
        if (hasOthers) break;
        const btns = [...el.querySelectorAll('[role="button"]')]
          .filter((b) => visible(b) && !b.closest('a') && !b.querySelector('a'));
        if (btns.length) return { anchor: a, btn: btns[btns.length - 1] };
      }
    }
    return null;
  }

  async function unfriendInList(url) {
    if (/checkpoint|login/.test(location.href)) throw new Error('STOP: Facebook yêu cầu xác minh/đăng nhập');
    let found = findCardMenuButton(url);
    for (let i = 0; !found && i < 8; i++) { // card not loaded yet → scroll to load more
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(1500);
      found = findCardMenuButton(url);
    }
    if (!found) return { ok: false, msg: 'Không thấy người này trong danh sách đang mở' };
    found.anchor.scrollIntoView({ block: 'center' });
    await sleep(rand(250, 450));
    found = findCardMenuButton(url) || found;
    found.btn.click();
    return clickUnfriendAndConfirm();
  }

  // ---------- UI ----------
  const host = document.createElement('div');
  host.id = 'bulk-unfriend-host';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 13px; }
  #fab { position: fixed; right: 20px; top: 50%; z-index: 2147483646; height: 44px; padding: 0 16px; border-radius: 22px;
         border: none; background: #e4405f; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.3); }
  #fab:hover { background: #c9304d; }
  #panel { position: fixed; right: 20px; top: 70px; z-index: 2147483647; width: 360px; max-height: calc(100vh - 90px); overflow: auto;
           background: #fff; color: #1c1e21; border-radius: 12px; box-shadow: 0 8px 30px rgba(0,0,0,.3); padding: 12px; }
  header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
  header b { font-size: 15px; }
  .sec { border-top: 1px solid #e4e6eb; padding: 8px 0; }
  .row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
  button { border: 1px solid #ccd0d5; background: #f0f2f5; color: #1c1e21; border-radius: 6px; padding: 6px 10px; cursor: pointer; }
  button:hover { background: #e4e6eb; }
  button:disabled { opacity: .5; cursor: default; }
  button.danger { background: #e4405f; color: #fff; border-color: #e4405f; }
  button.ghost { border: none; background: none; font-size: 16px; }
  input[type=text], textarea { width: 100%; padding: 6px; border: 1px solid #ccd0d5; border-radius: 6px; }
  input[type=number] { width: 56px; padding: 4px; border: 1px solid #ccd0d5; border-radius: 6px; }
  textarea { height: 70px; margin: 4px 0; }
  label.mode { display: flex; gap: 6px; align-items: flex-start; margin: 3px 0; cursor: pointer; }
  #list { max-height: 220px; overflow: auto; border: 1px solid #e4e6eb; border-radius: 6px; margin-top: 6px; }
  #list label { display: flex; gap: 6px; padding: 4px 6px; align-items: center; border-bottom: 1px solid #f0f2f5; cursor: pointer; }
  #list label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #status { margin: 6px 0; font-weight: 600; }
  #log { max-height: 140px; overflow: auto; font-size: 12px; }
  .ok { color: #1a7f37; } .fail { color: #c62828; }
  .muted { color: #65676b; font-size: 12px; }
</style>
<button id="fab" title="Xóa bạn bè hàng loạt">👥 Xóa bạn</button>
<div id="panel" hidden>
  <header><b>Xóa bạn bè hàng loạt</b><button id="close" class="ghost">✕</button></header>
  <div class="sec">
    <div class="muted">Mở trang hồ sơ của bạn → tab <b>Bạn bè</b>, rồi bấm Quét.</div>
    <div class="row"><button id="scan">Quét danh sách bạn bè</button><button id="stopScan" hidden>Dừng quét</button></div>
    <details><summary class="muted">Hoặc dán link hồ sơ</summary>
      <textarea id="paste" placeholder="Mỗi dòng một link hồ sơ Facebook"></textarea>
      <button id="addPaste">Thêm vào danh sách</button>
    </details>
  </div>
  <div class="sec">
    <input id="filter" type="text" placeholder="Lọc theo tên...">
    <div class="row"><button id="all">Chọn tất cả (đang lọc)</button><button id="none">Bỏ chọn hết</button></div>
    <div class="muted" id="count">Chưa có danh sách</div>
    <div id="list"></div>
  </div>
  <div class="sec">
    <b>Cách xóa</b>
    <label class="mode"><input type="radio" name="mode" value="list" checked><span><b>Nhanh</b> — xóa thẳng trên tab Bạn bè (nút "…" của từng người)</span></label>
    <label class="mode"><input type="radio" name="mode" value="profile"><span><b>Từng trang</b> — mở trang cá nhân từng người (chậm hơn, dùng được cho link dán vào)</span></label>
  </div>
  <div class="sec">
    <div class="row">Chờ giữa mỗi người: <input id="dmin" type="number" min="2" value="8"> – <input id="dmax" type="number" min="2" value="15"> giây</div>
    <div class="row">Tối đa mỗi lượt: <input id="max" type="number" min="1" value="30"> người</div>
    <div class="muted">Khuyến nghị ≤ 30–50 người/lượt rồi nghỉ vài giờ để tránh bị Facebook tạm khóa tính năng.</div>
  </div>
  <div class="sec">
    <div class="row"><button id="start" class="danger">Bắt đầu hủy kết bạn</button><button id="resumeBtn" class="danger" hidden>Tiếp tục</button><button id="stop">Dừng</button></div>
    <div id="status"></div>
    <div id="log"></div>
    <div class="row"><button id="export">Xuất log CSV</button></div>
  </div>
</div>`;
  const attach = () => { if (!host.isConnected) (document.body || document.documentElement).appendChild(host); };
  attach();
  // Facebook sometimes rebuilds the page; put the button back if it gets removed
  setInterval(attach, 3000);
  const $ = (id) => root.getElementById(id);

  let items = new Map();
  let scanning = false;
  let countdownTimer = null;

  const setStatus = (t) => { $('status').textContent = t; };
  const openPanel = () => { $('panel').hidden = false; };
  const selectedMode = () => (root.querySelector('input[name=mode]:checked') || {}).value || 'list';

  function renderList() {
    const f = norm($('filter').value).toLowerCase();
    const arr = [...items.values()];
    const shown = arr.filter((i) => !f || i.name.toLowerCase().includes(f));
    $('list').innerHTML = shown.map((i) =>
      `<label title="${esc(i.url)}"><input type="checkbox" data-url="${esc(i.url)}" ${i.checked ? 'checked' : ''}><span>${esc(i.name)}</span></label>`
    ).join('');
    const sel = arr.filter((i) => i.checked).length;
    $('count').textContent = arr.length ? `Đã chọn ${sel} / ${arr.length} người${f ? ` (đang hiện ${shown.length})` : ''}` : 'Chưa có danh sách';
  }

  async function renderLog() {
    const job = await store.get();
    if (!job) { $('log').innerHTML = ''; $('resumeBtn').hidden = true; return; }
    $('log').innerHTML = job.log.slice(-60).reverse().map((l) =>
      `<div class="${l.ok ? 'ok' : 'fail'}">${l.ok ? '✔' : '✖'} ${esc(l.name)} — ${esc(l.msg)}</div>`
    ).join('');
    $('start').disabled = !!job.running;
    const left = job.queue.length - job.index;
    $('resumeBtn').hidden = !!job.running || left <= 0;
    $('resumeBtn').textContent = `Tiếp tục (còn ${left} người)`;
    if (!job.running && job.log.length) {
      setStatus(`Đã xử lý ${job.log.length}: ${job.done} thành công.` + (left > 0 ? ` Còn ${left} người — bấm "Tiếp tục" để chạy tiếp.` : ''));
    }
  }

  $('fab').onclick = () => { $('panel').hidden = !$('panel').hidden; };
  $('close').onclick = () => { $('panel').hidden = true; };
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'toggle-panel') { attach(); $('panel').hidden = !$('panel').hidden; }
  });

  $('filter').oninput = renderList;
  $('list').onchange = (e) => {
    const it = items.get(e.target.dataset.url);
    if (it) it.checked = e.target.checked;
    renderList();
  };
  $('all').onclick = () => {
    const f = norm($('filter').value).toLowerCase();
    for (const i of items.values()) if (!f || i.name.toLowerCase().includes(f)) i.checked = true;
    renderList();
  };
  $('none').onclick = () => { for (const i of items.values()) i.checked = false; renderList(); };

  $('scan').onclick = async () => {
    scanning = true;
    $('scan').disabled = true; $('stopScan').hidden = false;
    let last = -1, stable = 0;
    while (scanning && stable < 4) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(rand(1200, 2000));
      const n = collect(items).size;
      setStatus(`Đang quét... đã thấy ${n} người`);
      if (n === last) stable++; else { stable = 0; last = n; }
    }
    scanning = false;
    $('scan').disabled = false; $('stopScan').hidden = true;
    setStatus(`Quét xong: ${items.size} người. Hãy kiểm tra và chọn người muốn hủy kết bạn.`);
    renderList();
  };
  $('stopScan').onclick = () => { scanning = false; };

  $('addPaste').onclick = () => {
    let added = 0;
    for (const line of $('paste').value.split(/\s+/)) {
      const url = line && toProfileUrl(line);
      if (url && !items.has(url)) { items.set(url, { url, name: url.replace(location.origin + '/', ''), checked: true }); added++; }
    }
    $('paste').value = '';
    setStatus(`Đã thêm ${added} link.`);
    renderList();
  };

  function readSettings() {
    const dmin = Math.max(2, +$('dmin').value || 8);
    const dmax = Math.max(dmin, +$('dmax').value || 15);
    const max = Math.max(1, +$('max').value || 30);
    return { dmin, dmax, max };
  }

  function startRunner(job) {
    if (job.mode === 'list') {
      if (!isFriendsPage()) {
        setStatus('Chế độ Nhanh cần mở tab Bạn bè trên trang cá nhân của bạn. Hãy mở tab đó rồi bấm "Tiếp tục".');
        return false;
      }
      runListJob();
    } else {
      goNext(job, true);
    }
    return true;
  }

  $('start').onclick = async () => {
    const selected = [...items.values()].filter((i) => i.checked);
    if (!selected.length) {
      const old = await store.get();
      setStatus(old && old.index < old.queue.length
        ? 'Danh sách đã chọn bị mất khi chuyển trang. Bấm "Tiếp tục" để chạy nốt danh sách cũ, hoặc về tab Bạn bè để quét lại.'
        : 'Chưa chọn ai. Hãy về tab Bạn bè của bạn và bấm "Quét danh sách bạn bè".');
      return;
    }
    const mode = selectedMode();
    if (mode === 'list' && !isFriendsPage()) {
      setStatus('Chế độ Nhanh chỉ chạy trên tab Bạn bè. Hãy mở tab Bạn bè, hoặc chọn chế độ "Từng trang".');
      return;
    }
    const { dmin, dmax, max } = readSettings();
    const n = Math.min(max, selected.length);
    if (!confirm(`Hủy kết bạn ${n} người?\n\nThao tác này KHÔNG thể hoàn tác tự động. Chờ ${dmin}–${dmax} giây giữa mỗi người.\nĐừng đóng tab này trong lúc chạy.`)) return;
    const job = {
      running: true, awaiting: false, index: 0, done: 0, runDone: 0, log: [], mode,
      queue: selected.map(({ url, name }) => ({ url, name })),
      settings: { dmin, dmax, max },
    };
    await store.set(job);
    startRunner(job);
  };

  $('resumeBtn').onclick = async () => {
    const job = await store.get();
    if (!job || job.running || job.index >= job.queue.length) { renderLog(); return; }
    job.settings = readSettings();
    job.mode = selectedMode();
    if (job.mode === 'list' && !isFriendsPage()) {
      setStatus('Chế độ Nhanh chỉ chạy trên tab Bạn bè. Hãy mở tab Bạn bè rồi bấm "Tiếp tục", hoặc chọn chế độ "Từng trang".');
      return;
    }
    const n = Math.min(job.settings.max, job.queue.length - job.index);
    if (!confirm(`Tiếp tục hủy kết bạn ${n} người còn lại trong danh sách cũ?`)) return;
    job.running = true; job.awaiting = false; job.runDone = 0;
    await store.set(job);
    $('resumeBtn').hidden = true;
    $('start').disabled = true;
    startRunner(job);
  };

  $('stop').onclick = async () => {
    clearInterval(countdownTimer);
    const job = await store.get();
    if (job) { job.running = false; job.awaiting = false; await store.set(job); }
    setStatus('Đã dừng.');
    renderLog();
  };

  $('export').onclick = async () => {
    const job = await store.get();
    if (!job || !job.log.length) { setStatus('Chưa có log.'); return; }
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const csv = 'name,url,ok,message,time\n' + job.log.map((l) =>
      [q(l.name), q(l.url), l.ok, q(l.msg), q(new Date(l.at).toLocaleString())].join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = `unfriend-log-${Date.now()}.csv`;
    a.click();
  };

  // ---------- Job runner ----------
  const runLimitReached = (job) => job.index >= job.queue.length || (job.runDone || 0) >= job.settings.max;

  async function finishJob(job) {
    job.running = false; job.awaiting = false;
    await store.set(job);
    openPanel();
    await renderLog();
    const left = job.queue.length - job.index;
    setStatus(left > 0
      ? `Đã đủ ${job.settings.max} người cho lượt này. Còn ${left} người — nên nghỉ vài giờ rồi bấm "Tiếp tục".`
      : `Hoàn tất: ${job.done} thành công / ${job.log.length} đã xử lý.`);
  }

  async function countdown(ms, label) {
    const until = Date.now() + ms;
    clearInterval(countdownTimer);
    const tick = () => setStatus(`${label} sau ${Math.max(0, Math.ceil((until - Date.now()) / 1000))}s...`);
    tick();
    countdownTimer = setInterval(tick, 1000);
    await sleep(ms);
    clearInterval(countdownTimer);
  }

  // Records one result; returns false if the job must stop.
  async function recordResult(item, res) {
    const job = await store.get();
    if (!job || !job.running) return null;
    job.log.push({ ...item, ok: res.ok, msg: res.msg, at: Date.now() });
    if (res.ok) { job.done++; job.runDone = (job.runDone || 0) + 1; }
    job.index++;
    job.awaiting = false;
    if (res.msg.startsWith('STOP')) {
      job.running = false;
      await store.set(job);
      await renderLog();
      setStatus('Đã dừng: Facebook cảnh báo/yêu cầu xác minh. Hãy nghỉ ít nhất vài giờ trước khi chạy tiếp.');
      return null;
    }
    await store.set(job);
    return job;
  }

  // Mode "list": everything happens on the friends tab, no page loads.
  async function runListJob() {
    openPanel();
    $('start').disabled = true;
    let job = await store.get();
    while (job && job.running) {
      if (runLimitReached(job)) { await finishJob(job); return; }
      const item = job.queue[job.index];
      setStatus(`(${(job.runDone || 0) + 1}/${Math.min(job.settings.max, job.queue.length - job.index + (job.runDone || 0))}) Đang xóa ${item.name}...`);
      let res;
      try { res = await unfriendInList(item.url); } catch (e) { res = { ok: false, msg: e.message }; }
      job = await recordResult(item, res);
      if (!job) return;
      if (res.ok) { items.delete(item.url); renderList(); }
      renderLog();
      if (runLimitReached(job)) { await finishJob(job); return; }
      await countdown(rand(job.settings.dmin, job.settings.dmax) * 1000, `Người tiếp theo: ${job.queue[job.index].name}`);
      job = await store.get();
    }
  }

  // Mode "profile": open each friend's page (state survives navigation via chrome.storage).
  async function goNext(job, first = false) {
    if (runLimitReached(job)) { await finishJob(job); return; }
    renderLog();
    const next = job.queue[job.index];
    const wait = first ? 1000 : rand(job.settings.dmin, job.settings.dmax) * 1000;
    await countdown(wait, `(${job.index + 1}/${job.queue.length}) Chuyển tới ${next.name}`);
    const cur = await store.get();
    if (!cur || !cur.running) return; // user pressed Stop
    cur.awaiting = true;
    await store.set(cur);
    location.href = next.url;
  }

  async function resume() {
    const job = await store.get();
    renderLog();
    if (!job || !job.running) return;
    openPanel();
    if (job.mode === 'list') {
      if (isFriendsPage()) { runListJob(); return; }
      job.running = false;
      await store.set(job);
      renderLog();
      return;
    }
    if (!job.awaiting) { await goNext(job); return; } // was mid-countdown when page reloaded
    const item = job.queue[job.index];
    setStatus(`Đang xử lý: ${item.name}...`);
    await sleep(rand(800, 1500)); // let the profile page settle (waitFor handles the rest)
    let res;
    try { res = await unfriendHere(); } catch (e) { res = { ok: false, msg: e.message }; }
    const updated = await recordResult(item, res);
    if (updated) await goNext(updated);
  }

  console.log('[Xóa bạn hàng loạt] đã sẵn sàng');
  resume();
})();
