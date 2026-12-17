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
    // "Following" tab: people & Pages you follow
    followingBtn: ['Đang theo dõi', 'Following', 'Đã thích', 'Liked', 'Đã theo dõi'],
    unfollow: ['Bỏ theo dõi', 'Unfollow', 'Bỏ thích', 'Unlike'],
    followAgain: ['Theo dõi', 'Follow', 'Thích', 'Like'],
    confirm: ['Xác nhận', 'Confirm'],
    // Post deletion
    postActions: ['Hành động cho bài viết này', 'Actions for this post'],
    trash: ['chuyển vào thùng rác', 'move to trash', 'move to recycle bin', 'xóa bài viết', 'xoá bài viết', 'delete post',
      'xóa ảnh', 'xoá ảnh', 'delete photo', 'xóa video', 'xoá video', 'delete video', 'delete'],
    hide: ['ẩn khỏi trang cá nhân', 'hide from profile', 'ẩn khỏi dòng thời gian', 'hide from timeline'],
    postConfirm: ['Chuyển', 'Move', 'Xóa', 'Xoá', 'Delete', 'Ẩn', 'Hide', 'Xác nhận', 'Confirm', 'OK'],
    editProfile: ['Chỉnh sửa trang cá nhân', 'Edit profile'],
  };
  // Facebook warnings that mean "slow down" → stop immediately
  const BLOCKED_RE = /tạm thời bị chặn|bị hạn chế|quá nhanh|temporarily blocked|going too fast|misusing this feature|lạm dụng/i;
  const RESERVED = new Set([
    'friends', 'groups', 'pages', 'watch', 'marketplace', 'events', 'photo', 'photos',
    'reel', 'reels', 'stories', 'notifications', 'messages', 'settings', 'help', 'me',
    'gaming', 'saved', 'memories', 'bookmarks', 'login', 'checkpoint', 'privacy',
    'policies', 'ads', 'business', 'hashtag', 'search', 'home.php', 'fundraisers',
  ]);

  // Chrome throttles timers in background tabs (after ~5 min: once per minute), which made
  // runs look frozen. While the tab is hidden, the extension's service worker wakes us instead.
  const bgSleep = (ms) => new Promise((r) => {
    let done = false;
    const finish = () => { if (!done) { done = true; r(); } };
    try {
      chrome.runtime.sendMessage({ type: 'sleep', ms }, () => { void chrome.runtime.lastError; finish(); });
    } catch { setTimeout(finish, ms); }
  });
  // page-hook.js (page world) keeps Facebook's own UI running in a hidden tab while a job
  // is active: it needs the flag on <html> and a "tick" from us to run its queued frames/timers.
  const tickPage = () => document.dispatchEvent(new CustomEvent('__bulkUnfriendTick'));
  const setPageActive = (on) => {
    if (on) document.documentElement.setAttribute('data-bulk-unfriend-active', '1');
    else document.documentElement.removeAttribute('data-bulk-unfriend-active');
  };
  const refreshPageActive = () => chrome.storage.local.get(['bulkUnfriendJob', 'bulkDeletePostsJob'], (o) => {
    setPageActive(!!((o.bulkUnfriendJob && o.bulkUnfriendJob.running) || (o.bulkDeletePostsJob && o.bulkDeletePostsJob.running)));
  });
  refreshPageActive();
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && (ch.bulkUnfriendJob || ch.bulkDeletePostsJob)) refreshPageActive();
  });

  async function sleep(ms) {
    if (!document.hidden) return new Promise((r) => setTimeout(r, ms));
    const end = Date.now() + ms;
    // Short waits = an action is in progress → wake the page often so menus/dialogs open and close.
    const chunk = ms <= 5000 ? 100 : 20000;
    while (Date.now() < end) {
      await bgSleep(Math.min(chunk, end - Date.now()));
      tickPage();
    }
  }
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
  const isFollowingPage = () =>
    /\/following|\/likes|\/friends_following/.test(location.pathname)
    || /^(following|likes|friends_following|likes_all)$/.test(new URL(location.href).searchParams.get('sk') || '');
  const isListPage = () => isFriendsPage() || isFollowingPage();
  const kindLabel = (k) => (k === 'follow' ? 'Theo dõi' : 'Bạn bè');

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

  // "Những người bạn có thể biết" (People you may know): Facebook shows these on the friends tab,
  // mostly when the list gets short. They are not friends → never scan them.
  const SUGGEST_REGION_RE = /có thể biết|may know|gợi ý kết bạn|friend suggestions|suggested for you|gợi ý cho bạn/i;
  const SUGGEST_BTN_RE = /^(thêm bạn bè|thêm bạn|kết bạn|add friend|gỡ|remove|xóa gợi ý|xoá gợi ý|hủy yêu cầu|huỷ yêu cầu|cancel request|đã gửi lời mời|request sent)$/i;
  function isSuggestion(a, main) {
    for (let el = a; el && el !== main; el = el.parentElement) {
      if (SUGGEST_REGION_RE.test(el.getAttribute('aria-label') || '')) return true;
    }
    // Walk up to this person's card (stop before a container holding another person's avatar);
    // a suggestion card has an "Thêm bạn bè"/"Gỡ" button, a friend card does not.
    const url = toProfileUrl(a.getAttribute('href'));
    let el = a;
    for (let i = 0; i < 12; i++) {
      el = el.parentElement;
      if (!el || el === main) break;
      const hasOthers = [...el.querySelectorAll('a[href]')].some((x) => {
        if (!x.querySelector('img, image, svg')) return false;
        const u = toProfileUrl(x.getAttribute('href'));
        return u && u !== url;
      });
      if (hasOthers) break;
      for (const b of el.querySelectorAll('[role="button"], button')) {
        if (SUGGEST_BTN_RE.test(norm(b.getAttribute('aria-label'))) || SUGGEST_BTN_RE.test(norm(b.innerText))) return true;
      }
    }
    return false;
  }

  function collect(into) {
    const main = document.querySelector('[role="main"]') || document.body;
    const own = ownIdentifiers();
    const kind = isFollowingPage() ? 'follow' : 'friend';
    for (const a of main.querySelectorAll('a[href]')) {
      const name = norm(a.innerText);
      if (!name || name.length > 80 || /bạn chung|mutual/i.test(name)) continue;
      const url = toProfileUrl(a.getAttribute('href'));
      if (!url || own.has(url) || into.has(url)) continue;
      if (kind === 'friend' && isSuggestion(a, main)) continue;
      into.set(url, { url, name, kind, checked: false });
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

  const allDialogs = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')];
  // Dialogs already open before an action (chat windows, etc.) must not count: a chat message
  // containing "quá nhanh" used to stop the whole run after a few people.
  const snapshotDialogs = () => new Set(allDialogs().filter(visible));
  const blockedWarning = (before = new Set()) => allDialogs()
    .some((d) => !before.has(d) && visible(d) && BLOCKED_RE.test(d.innerText || ''));

  const pressEscape = () => {
    const targets = new Set([document.activeElement, ...document.querySelectorAll('[role="menu"]'), document]);
    for (const t of targets) {
      if (t) t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    }
  };
  const menuOpen = () => [...document.querySelectorAll('[role="menuitem"]')].some(visible);
  const confirmOpen = () => !!findConfirmButton();
  // A menu or confirm dialog left open by the previous person blocks every next click.
  async function closeLeftovers() {
    for (let i = 0; i < 3 && (menuOpen() || confirmOpen()); i++) {
      const cancel = confirmOpen() && [...document.querySelectorAll('[role="dialog"]')]
        .map((d) => findButton(d, ['Hủy', 'Cancel', 'Đóng', 'Close'])).find(Boolean);
      if (cancel) cancel.click(); else pressEscape();
      await waitFor(() => !menuOpen() && !confirmOpen(), 2000, 200);
    }
  }

  // Menu "Hủy kết bạn" → dialog "Xác nhận". Shared by both modes.
  async function clickUnfriendAndConfirm(before = snapshotDialogs()) {
    const item = await waitFor(findUnfriendMenuItem, 5000, 200);
    if (!item) { pressEscape(); return { ok: false, msg: 'Không thấy mục "Hủy kết bạn" trong menu' }; }
    await sleep(rand(250, 500));
    item.click();

    const confirmBtn = await waitFor(findConfirmButton, 5000, 200);
    if (!confirmBtn) { pressEscape(); return { ok: false, msg: 'Không thấy nút "Xác nhận"' }; }
    await sleep(rand(300, 600));
    confirmBtn.click();

    await waitFor(() => !confirmBtn.isConnected || !visible(confirmBtn), 4000, 200);
    await sleep(800);
    if (blockedWarning(before)) throw new Error('STOP: Facebook cảnh báo thao tác quá nhanh / tạm chặn tính năng');
    if (confirmBtn.isConnected && visible(confirmBtn)) { // dialog never closed → not unfriended
      await closeLeftovers();
      return { ok: false, msg: 'Bấm "Xác nhận" nhưng hộp thoại không đóng' };
    }
    return { ok: true, msg: 'Đã hủy kết bạn' };
  }

  // ---------- Unfollow (people & Pages from the "Following" tab) ----------
  const findMenuItemByText = (labels) => [...document.querySelectorAll('[role="menuitem"]')]
    .find((el) => visible(el) && labels.some((t) => norm(el.innerText).startsWith(t)));

  // Called right after clicking the "Đang theo dõi"/"…" button.
  async function clickUnfollow(btn, before = snapshotDialogs()) {
    // Either a menu opens ("Bỏ theo dõi"), or the button itself toggles to "Theo dõi".
    const item = await waitFor(() => findMenuItemByText(TXT.unfollow)
      || (btn && (!btn.isConnected || TXT.followAgain.includes(norm(btn.innerText)) || TXT.followAgain.includes(norm(btn.getAttribute('aria-label'))))), 5000, 200);
    if (!item) { pressEscape(); return { ok: false, msg: 'Không thấy mục "Bỏ theo dõi" trong menu' }; }
    if (item !== true && item.getAttribute && item.getAttribute('role') === 'menuitem') {
      await sleep(rand(250, 500));
      item.click();
      // Some versions ask to confirm
      const confirmBtn = await waitFor(() => {
        for (const d of document.querySelectorAll('[role="dialog"]')) {
          const b = visible(d) && findButton(d, [...TXT.confirm, ...TXT.unfollow]);
          if (b) return b;
        }
        return null;
      }, 2000, 200);
      if (confirmBtn) { await sleep(rand(300, 600)); confirmBtn.click(); await sleep(800); }
    }
    await sleep(500);
    if (blockedWarning(before)) throw new Error('STOP: Facebook cảnh báo thao tác quá nhanh / tạm chặn tính năng');
    return { ok: true, msg: 'Đã bỏ theo dõi' };
  }

  // ---------- Mode 1: on the friend's profile page ----------
  async function unfriendHere(kind) {
    if (/checkpoint|login/.test(location.href)) throw new Error('STOP: Facebook yêu cầu xác minh/đăng nhập');
    const main = await waitFor(() => document.querySelector('[role="main"]'), 15000);
    await closeLeftovers();
    if (!main) return { ok: false, msg: 'Trang không tải được' };

    if (kind === 'follow') {
      const fBtn = await waitFor(() => findButton(main, TXT.followingBtn), 12000);
      if (!fBtn) return { ok: false, msg: 'Không thấy nút "Đang theo dõi"/"Đã thích" (có thể đã bỏ theo dõi rồi)' };
      const before = snapshotDialogs();
      fBtn.click();
      return clickUnfollow(fBtn, before);
    }

    const friendsBtn = await waitFor(() => findButton(main, TXT.friendsBtn), 12000);
    if (!friendsBtn) return { ok: false, msg: 'Không thấy nút "Bạn bè" (có thể đã không còn là bạn)' };
    const before = snapshotDialogs();
    friendsBtn.click();
    if (!await waitFor(menuOpen, 4000, 200) && friendsBtn.isConnected) friendsBtn.click(); // one retry
    return clickUnfriendAndConfirm(before);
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
        // Went past the card if this container also holds another person's avatar link.
        // (Plain text links — workplace/school Pages, "bạn chung" — are part of the same card;
        // counting them used to make the "…" button unreachable for many people.)
        const hasOthers = [...el.querySelectorAll('a[href]')].some((x) => {
          if (!x.querySelector('img, image, svg')) return false;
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

  async function unfriendInList(url, kind) {
    if (/checkpoint|login/.test(location.href)) throw new Error('STOP: Facebook yêu cầu xác minh/đăng nhập');
    let found = findCardMenuButton(url);
    for (let i = 0; !found && i < 8; i++) { // card not loaded yet → scroll to load more
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(1500);
      found = findCardMenuButton(url);
    }
    if (!found) return { ok: false, msg: 'Không thấy người này trong danh sách đang mở' };
    await closeLeftovers();
    found.anchor.scrollIntoView({ block: 'center' });
    await sleep(rand(250, 450));
    found = findCardMenuButton(url) || found;
    const before = snapshotDialogs();
    found.btn.click();
    if (kind !== 'follow' && !await waitFor(menuOpen, 4000, 200) && found.btn.isConnected) {
      found.btn.click(); // menu didn't open (click swallowed while the list re-rendered) → retry once
    }
    return kind === 'follow' ? clickUnfollow(found.btn, before) : clickUnfriendAndConfirm(before);
  }

  // ---------- Posts: delete / share removal on own profile timeline ----------
  const lc = (s) => norm(s).normalize('NFC').toLowerCase();
  const triedPostBtns = new WeakSet();

  const POST_BTN_RE = /hành động cho bài viết|hành động với bài viết|actions for this post|tùy chọn khác cho bài viết|more options for this post|chỉnh sửa hoặc xóa bài viết/i;
  const NOT_POST_RE = /bình luận|comment|bộ lọc|filter|ảnh bìa|cover|avatar|đại diện|tin nhắn|message|thông báo|notification/i;

  function postButtonCandidates() {
    const main = document.querySelector('[role="main"]') || document.body;
    const out = [];
    for (const b of main.querySelectorAll('[aria-label], [aria-haspopup="menu"]')) {
      if (!visible(b)) continue;
      const label = norm(b.getAttribute('aria-label'));
      if (POST_BTN_RE.test(label)) { out.push(b); continue; }
      // Fallback: a "..." menu button inside a feed post (aria-posinset), not a comment's
      if (b.getAttribute('aria-haspopup') === 'menu' && !NOT_POST_RE.test(label) && b.closest('[aria-posinset]')
          && !b.closest('[role="article"] [role="article"]')) out.push(b);
    }
    return out;
  }

  const postKey = (info) => info.url || null;
  const findNextPostButton = (skip) => postButtonCandidates()
    .find((b) => {
      if (triedPostBtns.has(b)) return false;
      const k = skip && skip.size ? postKey(describePost(b)) : null;
      return !(k && skip.has(k));
    }) || null;

  // Report what the tool sees on this page, so a user can tell us why it fails.
  async function diagnosePage() {
    const main = document.querySelector('[role="main"]');
    const lines = [
      `URL: ${location.pathname}`,
      `role=main: ${main ? 'có' : 'KHÔNG'}`,
      `Nút "Chỉnh sửa trang cá nhân": ${main && findButton(main, TXT.editProfile) ? 'có' : 'KHÔNG'}`,
      `Bài (aria-posinset): ${document.querySelectorAll('[aria-posinset]').length}, role=article: ${document.querySelectorAll('[role="article"]').length}`,
    ];
    const cands = postButtonCandidates();
    lines.push(`Nút "…" của bài tìm được: ${cands.length}`);
    const labels = new Map();
    for (const b of (main || document.body).querySelectorAll('[aria-haspopup="menu"], [aria-label]')) {
      if (!visible(b) || b.getAttribute('role') !== 'button') continue;
      const l = norm(b.getAttribute('aria-label')) || '(không nhãn)';
      labels.set(l, (labels.get(l) || 0) + 1);
    }
    lines.push('Nhãn các nút trên trang: ' + [...labels].slice(0, 25).map(([l, c]) => `${l}×${c}`).join(' | '));
    if (cands[0]) {
      cands[0].scrollIntoView({ block: 'center' });
      await sleep(400);
      cands[0].click();
      await waitFor(() => [...document.querySelectorAll('[role="menuitem"]')].some(visible), 4000, 200);
      const items = [...document.querySelectorAll('[role="menuitem"]')].filter(visible).map((el) => norm(el.innerText).slice(0, 40));
      lines.push(`Menu bài đầu tiên (${norm(cands[0].getAttribute('aria-label'))}): ` + (items.join(' | ') || 'KHÔNG mở được menu'));
      pressEscape();
    }
    return lines.join('\n');
  }

  // A stable, unique id for a post link (or '' if the link has none). Query strings are kept
  // where the id lives in them (photo.php?fbid=…, permalink.php?story_fbid=…).
  function postIdFromHref(h) {
    let u;
    try { u = new URL(h, location.origin); } catch { return ''; }
    const q = u.searchParams;
    const qid = q.get('story_fbid') || q.get('fbid') || q.get('v');
    if (qid) return `${u.pathname}?id=${qid}`;
    const m = u.pathname.match(/\/(?:posts|videos|reel|permalink)\/([^/]+)/) || u.pathname.match(/(pfbid\w+)/);
    return m ? `${u.pathname.split('/').slice(0, 4).join('/')}` : '';
  }

  function describePost(btn) {
    const art = btn.closest('[role="article"]') || btn.closest('[aria-posinset]') || btn.parentElement;
    let url = '';
    for (const a of (art ? art.querySelectorAll('a[href]') : [])) {
      const id = postIdFromHref(a.getAttribute('href') || '');
      if (id) { url = id; break; }
    }
    // Facebook hides real text behind junk like "Facebook Facebook Facebook…": strip it for the log
    let text = norm(art ? art.innerText : '').replace(/(\bFacebook\b\s*){2,}/g, ' ');
    text = norm(text).slice(0, 80);
    if (text.replace(/[^\p{L}\p{N}]/gu, '').length < 3) text = url ? `Bài ${url}` : '(bài viết)';
    return { art, url, name: text };
  }

  const findMenuItem = (labels) => [...document.querySelectorAll('[role="menuitem"]')]
    .find((el) => visible(el) && labels.some((t) => lc(el.innerText).startsWith(t)));

  function findPostConfirmButton() {
    for (const d of document.querySelectorAll('[role="dialog"]')) {
      if (!visible(d)) continue;
      const b = findButton(d, TXT.postConfirm);
      if (b) return b;
    }
    return null;
  }

  // Opens the "..." menu of one post and moves it to trash (or hides it).
  async function deleteOnePost(btn, allowHide) {
    if (/checkpoint|login/.test(location.href)) throw new Error('STOP: Facebook yêu cầu xác minh/đăng nhập');
    if (menuOpen()) { pressEscape(); await waitFor(() => !menuOpen(), 2000, 200); }
    btn.scrollIntoView({ block: 'center' });
    await sleep(rand(300, 600));
    btn.click();
    let menu = await waitFor(menuOpen, 5000, 200);
    if (!menu && btn.isConnected) { btn.click(); menu = await waitFor(menuOpen, 4000, 200); } // one retry
    if (!menu) { pressEscape(); return { ok: false, msg: 'Không mở được menu "…" của bài viết' }; }
    await sleep(rand(200, 400));
    let item = await waitFor(() => findMenuItem(TXT.trash), 2500, 200);
    let action = 'Đã chuyển vào thùng rác';
    if (!item && allowHide) { item = findMenuItem(TXT.hide); action = 'Đã ẩn khỏi trang cá nhân'; }
    if (!item) {
      const seen = [...document.querySelectorAll('[role="menuitem"]')].filter(visible)
        .map((el) => norm(el.innerText).split(' ').slice(0, 5).join(' ')).slice(0, 6).join(' | ');
      pressEscape();
      return { ok: false, skip: true, msg: `Bỏ qua: menu không có mục xóa (menu có: ${seen || 'trống'})` };
    }
    item.click();

    const confirmBtn = await waitFor(findPostConfirmButton, 5000, 200);
    if (confirmBtn) {
      await sleep(rand(300, 600));
      confirmBtn.click();
      await waitFor(() => !confirmBtn.isConnected || !visible(confirmBtn), 6000, 200);
    }
    await sleep(800);
    if (blockedWarning()) throw new Error('STOP: Facebook cảnh báo thao tác quá nhanh / tạm chặn tính năng');
    return { ok: true, msg: action };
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
  #panel { position: fixed; right: 20px; top: 70px; z-index: 2147483647; width: min(760px, calc(100vw - 40px)); max-height: calc(100vh - 90px); overflow: auto;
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
  #cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
  #paneF { order: 1; } #paneP { order: 2; }
  @media (max-width: 760px) { #cols { grid-template-columns: 1fr; } }
  h3 { margin: 0 0 4px; font-size: 14px; color: #e4405f; }
  #plog { max-height: 160px; overflow: auto; font-size: 12px; }
  #toast { position: fixed; left: 50%; top: 24px; transform: translateX(-50%); z-index: 2147483647; background: #1c1e21; color: #fff;
           padding: 12px 18px; border-radius: 10px; font-size: 14px; font-weight: 600; box-shadow: 0 6px 24px rgba(0,0,0,.4); max-width: 80vw; }
</style>
<button id="fab" title="Xóa bạn bè & bài viết hàng loạt">🧹 Dọn dẹp FB</button>
<div id="toast" hidden></div>
<div id="panel" hidden>
  <header><b>Dọn dẹp Facebook</b><button id="close" class="ghost">✕</button></header>
  <div id="cols">
  <div id="paneP">
    <h3>📝 Xóa bài viết / bài chia sẻ</h3>
    <div class="sec">
      <div class="muted">Mở <b>trang cá nhân của bạn</b> (tab Bài viết). Tool sẽ lần lượt bấm "…" trên từng bài viết / bài chia sẻ → <b>Chuyển vào thùng rác</b> → xác nhận. Bài trong thùng rác được giữ 30 ngày, có thể khôi phục ở Nhật ký hoạt động.</div>
      <label class="mode"><input type="checkbox" id="pHide"><span>Bài không xóa được (vd. bài người khác đăng lên tường) thì <b>ẩn khỏi trang cá nhân</b></span></label>
      <div class="row">Chờ giữa mỗi bài: <input id="pdmin" type="number" min="2" value="3"> – <input id="pdmax" type="number" min="2" value="6"> giây</div>
      <div class="row">Mỗi đợt: <input id="pmax" type="number" min="1" value="50"> bài, rồi nghỉ <input id="pbreak" type="number" min="5" value="10"> giây</div>
      <label class="mode"><input type="checkbox" id="pAuto" checked><span><b>Tự động chạy tiếp</b> sau mỗi đợt; hết bài thì tự tải lại trang, quét và xóa tiếp cho đến khi sạch</span></label>
    </div>
    <div class="sec">
      <div class="row"><button id="pstart" class="danger">Bắt đầu xóa bài viết</button><button id="pstop">Dừng</button><button id="pdiag">🔍 Kiểm tra trang</button></div>
      <textarea id="pdiagOut" hidden readonly style="height:120px;font-size:11px"></textarea>
      <div id="pstatus" style="margin:6px 0;font-weight:600"></div>
      <div class="muted" id="ptotal"></div>
      <div id="plog"></div>
      <div class="row"><button id="pexport">Xuất log CSV</button></div>
    </div>
  </div>
  <div id="paneF">
  <h3>👥 Xóa bạn bè</h3>
  <div class="sec">
    <div class="muted">Mở trang cá nhân của bạn → tab <b>Bạn bè</b> (để hủy kết bạn) hoặc mục <b>Đang theo dõi</b> (để bỏ theo dõi người & Trang), rồi bấm Quét. Có thể quét cả 2 mục, danh sách sẽ gộp lại.</div>
    <div class="row"><button id="scan">Quét danh sách đang mở</button><button id="goFollowing">Mở mục Đang theo dõi</button><button id="stopScan" hidden>Dừng quét</button></div>
    <details><summary class="muted">Hoặc dán link hồ sơ</summary>
      <textarea id="paste" placeholder="Mỗi dòng một link hồ sơ Facebook"></textarea>
      <button id="addPaste">Thêm vào danh sách</button>
    </details>
  </div>
  <div class="sec">
    <div class="row" style="flex-wrap:nowrap"><input id="filter" type="text" placeholder="Lọc theo tên (đừng dán link vào đây)"><button id="clearFilter" title="Xóa ô lọc">✕</button></div>
    <div class="row"><button id="all">Chọn tất cả</button><button id="none">Bỏ chọn hết</button></div>
    <div class="muted" id="count">Chưa có danh sách</div>
    <div id="list"></div>
  </div>
  <div class="sec">
    <b>Cách xóa</b>
    <label class="mode"><input type="radio" name="mode" value="list" checked><span><b>Nhanh</b> — xử lý thẳng trên tab Bạn bè / Đang theo dõi đang mở (nút "…" của từng người)</span></label>
    <label class="mode"><input type="radio" name="mode" value="profile"><span><b>Từng trang</b> — mở trang cá nhân từng người (chậm hơn, dùng được cho link dán vào)</span></label>
  </div>
  <div class="sec">
    <div class="row">Chờ giữa mỗi người: <input id="dmin" type="number" min="2" value="8"> – <input id="dmax" type="number" min="2" value="15"> giây</div>
    <div class="row">Mỗi đợt: <input id="max" type="number" min="1" value="30"> người, rồi nghỉ <input id="fbreak" type="number" min="5" value="10"> giây</div>
    <label class="mode"><input type="checkbox" id="fAuto" checked><span><b>Tự động chạy tiếp</b> sau mỗi đợt; hết danh sách thì tự quét lại tab đang mở và xóa tiếp cho đến khi hết (chỉ chế độ Nhanh)</span></label>
    <div class="muted">Xóa quá nhiều trong thời gian ngắn có thể bị Facebook tạm khóa tính năng — khi đó tool tự dừng.</div>
  </div>
  <div class="sec">
    <div class="row"><button id="start" class="danger">Bắt đầu hủy kết bạn / bỏ theo dõi</button><button id="resumeBtn" class="danger" hidden>Tiếp tục</button><button id="stop">Dừng</button></div>
    <div id="status"></div>
    <div id="log"></div>
    <div class="row"><button id="export">Xuất log CSV</button></div>
  </div>
  </div>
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
    const shown = arr.filter((i) => matchesFilter(i, f));
    $('list').innerHTML = shown.map((i) =>
      `<label title="${esc(i.url)}"><input type="checkbox" data-url="${esc(i.url)}" ${i.checked ? 'checked' : ''}><span>${i.kind === 'follow' ? '<i style="color:#1877f2">[Theo dõi]</i> ' : ''}${esc(i.name)}</span></label>`
    ).join('');
    const sel = arr.filter((i) => i.checked).length;
    $('count').textContent = arr.length ? `Đã chọn ${sel} / ${arr.length} người${f ? ` (đang hiện ${shown.length})` : ''}` : 'Chưa có danh sách';
    if (f && /^https?:|facebook\.com|profile\.php/.test(f)) {
      $('count').textContent += ' — Ô lọc đang chứa link! Bấm ✕ để xóa; muốn thêm link thì dùng mục "Hoặc dán link hồ sơ".';
    }
  }
  function matchesFilter(i, f) {
    if (!f) return true;
    return i.name.toLowerCase().includes(f) || i.url.toLowerCase().includes(f.replace(/^https?:\/\/(www\.|web\.|m\.)?facebook\.com/, ''));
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
  $('clearFilter').onclick = () => { $('filter').value = ''; renderList(); };
  $('all').onclick = () => {
    const f = norm($('filter').value).toLowerCase();
    let shown = [...items.values()].filter((i) => matchesFilter(i, f));
    if (f && !shown.length) { // filter hides everyone (e.g. a link pasted into it) → select all instead
      $('filter').value = '';
      shown = [...items.values()];
      setStatus('Ô lọc không khớp ai nên đã xóa ô lọc và chọn tất cả.');
    }
    if (!items.size) setStatus('Chưa có danh sách. Hãy mở tab Bạn bè và bấm "Quét danh sách đang mở".');
    for (const i of shown) i.checked = true;
    renderList();
  };
  $('none').onclick = () => { for (const i of items.values()) i.checked = false; renderList(); };

  // Scroll the open friends/following tab to the end, collecting everyone into `into`.
  async function scanInto(into, keepGoing = () => true) {
    window.scrollTo(0, 0);
    await sleep(800);
    collect(into);
    let last = -1, stable = 0;
    while (keepGoing() && stable < 4) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(rand(1200, 2000));
      const n = collect(into).size;
      setStatus(`Đang quét... đã thấy ${n} người`);
      if (n === last) stable++; else { stable = 0; last = n; }
    }
    return into;
  }

  $('scan').onclick = async () => {
    scanning = true;
    $('scan').disabled = true; $('stopScan').hidden = false;
    await scanInto(items, () => scanning);
    scanning = false;
    $('scan').disabled = false; $('stopScan').hidden = true;
    const nf = [...items.values()].filter((i) => i.kind === 'follow').length;
    setStatus(`Quét xong: ${items.size - nf} bạn bè, ${nf} người/Trang đang theo dõi. Hãy kiểm tra và chọn.`);
    renderList();
  };
  $('stopScan').onclick = () => { scanning = false; };
  $('goFollowing').onclick = () => {
    const myId = (document.cookie.match(/c_user=(\d+)/) || [])[1];
    if (!myId) { setStatus('Không xác định được tài khoản. Hãy tự mở trang cá nhân → Bạn bè → Đang theo dõi.'); return; }
    location.href = `${location.origin}/profile.php?id=${myId}&sk=following`;
  };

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
    const breakSec = Math.max(5, +$('fbreak').value || 10);
    const auto = $('fAuto').checked;
    return { dmin, dmax, max, breakSec, auto };
  }

  function startRunner(job) {
    if (job.mode === 'list') {
      if (!isListPage()) {
        setStatus('Chế độ Nhanh cần mở tab Bạn bè hoặc Đang theo dõi trên trang cá nhân của bạn. Hãy mở tab đó rồi bấm "Tiếp tục".');
        return false;
      }
      runListJob();
    } else {
      goNext(job, true);
    }
    return true;
  }

  $('start').onclick = async () => {
    if (await postsJobRunning()) { setStatus('Đang chạy xóa bài viết — hãy bấm "Dừng" bên phần bài viết trước.'); return; }
    let selected = [...items.values()].filter((i) => i.checked);
    if (!selected.length && $('fAuto').checked && isListPage() && selectedMode() === 'list') {
      const what = isFollowingPage() ? 'bỏ theo dõi TẤT CẢ người/Trang' : 'hủy kết bạn TẤT CẢ bạn bè';
      if (!confirm(`Chưa chọn ai. Quét tab đang mở rồi ${what} trong đó?`)) return;
      await scanInto(items);
      for (const i of items.values()) i.checked = true;
      renderList();
      selected = [...items.values()].filter((i) => i.checked);
    }
    if (!selected.length) {
      const old = await store.get();
      setStatus(old && old.index < old.queue.length
        ? 'Danh sách đã chọn bị mất khi chuyển trang. Bấm "Tiếp tục" để chạy nốt danh sách cũ, hoặc về tab Bạn bè để quét lại.'
        : 'Chưa chọn ai. Hãy về tab Bạn bè của bạn và bấm "Quét danh sách bạn bè".');
      return;
    }
    const mode = selectedMode();
    if (mode === 'list' && !isListPage()) {
      setStatus('Chế độ Nhanh chỉ chạy trên tab Bạn bè / Đang theo dõi. Hãy mở tab đó, hoặc chọn chế độ "Từng trang".');
      return;
    }
    if (mode === 'list') {
      const need = isFollowingPage() ? 'friend' : 'follow';
      const wrong = selected.filter((i) => (i.kind || 'friend') === need).length;
      if (wrong && !confirm(`${wrong} mục đã chọn thuộc mục "${kindLabel(need)}" nhưng bạn đang mở mục "${kindLabel(need === 'follow' ? 'friend' : 'follow')}".\nChế độ Nhanh sẽ không tìm thấy các mục đó (nên dùng chế độ "Từng trang"). Vẫn tiếp tục?`)) return;
    }
    const settings = readSettings();
    const { dmin, dmax, max, breakSec, auto } = settings;
    const nFollow = selected.filter((i) => i.kind === 'follow').length;
    const plan = auto
      ? `Mỗi đợt ${max} người, nghỉ ${breakSec} giây rồi tự chạy tiếp${mode === 'list' ? '; hết danh sách thì tự quét lại và xóa tiếp đến khi hết' : ''}.`
      : `Chỉ chạy 1 đợt ${Math.min(max, selected.length)} người.`;
    if (!confirm(`Hủy kết bạn ${selected.length - nFollow} người, bỏ theo dõi ${nFollow} người/Trang?\n\n${plan}\nChờ ${dmin}–${dmax} giây giữa mỗi người. Thao tác này KHÔNG thể hoàn tác tự động.\nĐừng đóng tab này trong lúc chạy.`)) return;
    const job = {
      running: true, awaiting: false, index: 0, done: 0, runDone: 0, round: 1, emptyRescans: 0, log: [], mode,
      path: location.pathname + location.search,
      queue: selected.map(({ url, name, kind }) => ({ url, name, kind: kind || 'friend' })),
      settings,
    };
    await store.set(job);
    startRunner(job);
  };

  $('resumeBtn').onclick = async () => {
    if (await postsJobRunning()) { setStatus('Đang chạy xóa bài viết — hãy bấm "Dừng" bên phần bài viết trước.'); return; }
    const job = await store.get();
    if (!job || job.running || job.index >= job.queue.length) { renderLog(); return; }
    job.settings = readSettings();
    job.mode = selectedMode();
    if (job.mode === 'list' && !isListPage()) {
      setStatus('Chế độ Nhanh chỉ chạy trên tab Bạn bè / Đang theo dõi. Hãy mở tab đó rồi bấm "Tiếp tục", hoặc chọn chế độ "Từng trang".');
      return;
    }
    const n = Math.min(job.settings.max, job.queue.length - job.index);
    if (!confirm(`Tiếp tục xử lý ${n} mục còn lại trong danh sách cũ?`)) return;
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

  // ---------- Posts tab ----------

  // State lives in chrome.storage so the run survives the page reloads used to load more posts.
  const PKEY = 'bulkDeletePostsJob';
  const pstore = {
    get: () => new Promise((r) => chrome.storage.local.get(PKEY, (o) => r(o[PKEY] || null))),
    set: (v) => new Promise((r) => chrome.storage.local.set({ [PKEY]: v }, r)),
  };
  let postRunning = false;
  let postLog = [];
  let toastTimer = null;
  const setPStatus = (t) => { $('pstatus').textContent = t; };
  const renderPLog = () => {
    $('plog').innerHTML = postLog.slice(-60).reverse().map((l) =>
      `<div class="${l.ok ? 'ok' : 'fail'}">${l.ok ? '✔' : '✖'} ${esc(l.name)} — ${esc(l.msg)}</div>`).join('');
  };
  const renderPTotal = (job) => {
    $('ptotal').textContent = job ? `Tổng đã xóa: ${job.total} bài · đợt hiện tại: ${job.batch}/${job.settings.batch} · đợt thứ ${job.round}` : '';
  };
  const baseTitle = document.title;
  function notify(msg, sticky = false) {
    setPStatus(msg);
    $('toast').textContent = '🧹 ' + msg;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(() => { $('toast').hidden = true; }, 8000);
    document.title = '🔔 ' + msg.slice(0, 40);
    setTimeout(() => { document.title = baseTitle; }, 8000);
  }
  $('toast').onclick = () => { $('toast').hidden = true; };

  async function waitWithStatus(ms, label) {
    const until = Date.now() + ms;
    while (postRunning && Date.now() < until) {
      setPStatus(`${label} ${Math.ceil((until - Date.now()) / 1000)}s...`);
      await sleep(500);
    }
  }

  // Scroll down (and once back to top) looking for a post not yet handled.
  async function findPostWithScroll(skip) {
    let btn = findNextPostButton(skip);
    for (let i = 0; !btn && postRunning && i < 8; i++) {
      setPStatus('Đang quét để tìm thêm bài...');
      if (i === 4) window.scrollTo(0, 0); else window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(rand(1500, 2500));
      btn = findNextPostButton(skip);
    }
    return btn;
  }

  async function finishPosts(job, msg) {
    postRunning = false;
    if (job) { job.running = false; job.lastMsg = msg; await pstore.set(job); renderPTotal(job); }
    $('pstart').disabled = false;
    openPanel();
    notify(msg, true);
  }

  async function runPostJob() {
    let job = await pstore.get();
    if (!job || !job.running) return;
    postRunning = true;
    $('pstart').disabled = true;
    openPanel();
    postLog = job.log || [];
    renderPLog(); renderPTotal(job);
    const skip = new Set(job.skip || []);
    let misses = 0;
    while (postRunning) {
      const btn = await findPostWithScroll(skip);
      if (!postRunning) break;
      if (!btn) {
        if (job.settings.auto && job.emptyReloads < 2) {
          job.emptyReloads++;
          await pstore.set(job);
          notify(`Không thấy bài mới — tải lại trang để quét tiếp (lần ${job.emptyReloads}/2)...`);
          await waitWithStatus(4000, 'Tải lại trang sau');
          if (!postRunning) break;
          location.reload();
          return;
        }
        await finishPosts(job, `✅ Hoàn tất: đã hết bài để xóa. Tổng cộng đã xóa ${job.total} bài.`);
        return;
      }
      triedPostBtns.add(btn);
      const info = describePost(btn);
      setPStatus(`(Đợt ${job.round}: ${job.batch + 1}/${job.settings.batch}) Đang xóa: ${info.name.slice(0, 40)}...`);
      let res;
      try { res = await deleteOnePost(btn, job.settings.allowHide); } catch (e) { res = { ok: false, msg: e.message }; }

      job = (await pstore.get()) || job;
      if (!job.running) { postRunning = false; break; } // Stop pressed meanwhile
      job.log = [...(job.log || []), { name: info.name, url: info.url, ok: res.ok, msg: res.msg, at: Date.now() }].slice(-500);
      if (res.ok) { job.total++; job.batch++; job.emptyReloads = 0; misses = 0; }
      else {
        const k = postKey(info);
        if (k) { skip.add(k); job.skip = [...skip].slice(-1000); }
        if (!res.skip) misses++;
      }
      await pstore.set(job);
      postLog = job.log; renderPLog(); renderPTotal(job);

      if (res.msg.startsWith('STOP')) { await finishPosts(job, '⛔ Đã dừng: Facebook cảnh báo/yêu cầu xác minh. Hãy nghỉ vài giờ rồi chạy tiếp.'); return; }
      if (misses >= 10) { await finishPosts(job, `⛔ Dừng: 10 bài liên tiếp không xóa được. Đã xóa ${job.total} bài. Bấm "🔍 Kiểm tra trang" để xem nguyên nhân.`); return; }

      if (job.batch >= job.settings.batch) {
        if (!job.settings.auto) { await finishPosts(job, `Đã xóa đủ ${job.batch} bài của đợt này (tổng ${job.total}).`); return; }
        notify(`Xong đợt ${job.round}: đã xóa ${job.batch} bài (tổng ${job.total}). Nghỉ ${job.settings.breakSec}s rồi tự chạy tiếp...`);
        await waitWithStatus(job.settings.breakSec * 1000, `Nghỉ giữa đợt — chạy tiếp sau`);
        job = (await pstore.get()) || job;
        if (!postRunning || !job.running) break;
        job.batch = 0; job.round++;
        await pstore.set(job);
        renderPTotal(job);
        notify(`Bắt đầu đợt ${job.round} — tiếp tục quét và xóa...`);
        continue;
      }
      await waitWithStatus(rand(job.settings.dmin, job.settings.dmax) * 1000, `Đã xóa ${job.batch}/${job.settings.batch} (tổng ${job.total}). Bài tiếp theo sau`);
    }
    // Stopped by the user
    job = (await pstore.get()) || job;
    await finishPosts(job, `Đã dừng. Tổng cộng đã xóa ${job.total} bài.`);
  }

  $('pstart').onclick = async () => {
    if (postRunning) return;
    const fj = await store.get();
    if (fj && fj.running) { setPStatus('Đang chạy xóa bạn bè — hãy bấm "Dừng" bên phần bạn bè trước.'); return; }
    const main = document.querySelector('[role="main"]') || document.body;
    const ownProfile = !!findButton(main, TXT.editProfile);
    if (!ownProfile && !confirm('Có vẻ đây KHÔNG phải trang cá nhân của bạn (không thấy nút "Chỉnh sửa trang cá nhân").\nVẫn tiếp tục?')) return;
    if (!findNextPostButton()) {
      window.scrollTo(0, Math.min(document.documentElement.scrollHeight, window.scrollY + 1500));
      await sleep(2000);
    }
    if (!findNextPostButton()) { setPStatus('Không thấy bài viết nào (nút "…" của bài). Hãy cuộn xuống phần bài viết rồi thử lại, hoặc bấm "🔍 Kiểm tra trang" và gửi kết quả cho người hỗ trợ.'); return; }
    const dmin = Math.max(2, +$('pdmin').value || 3);
    const dmax = Math.max(dmin, +$('pdmax').value || 6);
    const batch = Math.max(1, +$('pmax').value || 50);
    const breakSec = Math.max(5, +$('pbreak').value || 10);
    const auto = $('pAuto').checked;
    const allowHide = $('pHide').checked;
    if (!confirm(auto
      ? `Xóa TẤT CẢ bài viết / bài chia sẻ trên trang cá nhân này?\n\nMỗi đợt ${batch} bài, nghỉ ${breakSec} giây rồi tự chạy tiếp cho đến khi hết bài. Chờ ${dmin}–${dmax} giây giữa mỗi bài.\nBài được chuyển vào thùng rác (khôi phục được trong 30 ngày).\nĐừng đóng tab này trong lúc chạy.`
      : `Xóa ${batch} bài viết / bài chia sẻ trên trang cá nhân này?\n\nBài được chuyển vào thùng rác (khôi phục được trong 30 ngày). Chờ ${dmin}–${dmax} giây giữa mỗi bài.`)) return;
    await pstore.set({
      running: true, path: location.pathname + location.search, total: 0, batch: 0, round: 1, emptyReloads: 0,
      skip: [], log: [], settings: { dmin, dmax, batch, breakSec, auto, allowHide },
    });
    runPostJob();
  };

  // After a reload in the middle of a run: continue automatically.
  async function resumePosts() {
    const job = await pstore.get();
    if (!job) return;
    postLog = job.log || []; renderPLog(); renderPTotal(job);
    if (!job.running) { if (job.lastMsg) setPStatus(job.lastMsg); return; }
    if (location.pathname !== job.path.split('?')[0]) {
      job.running = false; job.lastMsg = 'Đã dừng vì trang đã chuyển sang địa chỉ khác.'; await pstore.set(job);
      setPStatus(job.lastMsg);
      return;
    }
    openPanel();
    notify('Đã tải lại trang — tiếp tục quét và xóa bài...');
    await sleep(4000); // let the timeline render
    runPostJob();
  }

  $('pdiag').onclick = async () => {
    $('pdiagOut').hidden = false;
    $('pdiagOut').value = 'Đang kiểm tra...';
    try { $('pdiagOut').value = await diagnosePage(); } catch (e) { $('pdiagOut').value = 'Lỗi: ' + e.message; }
    $('pdiagOut').select();
  };
  $('pstop').onclick = async () => {
    postRunning = false;
    const job = await pstore.get();
    if (job && job.running) { job.running = false; await pstore.set(job); }
    $('pstart').disabled = false;
    setPStatus('Đang dừng...');
  };
  $('pexport').onclick = () => {
    if (!postLog.length) { setPStatus('Chưa có log.'); return; }
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const csv = 'post,url,ok,message,time\n' + postLog.map((l) =>
      [q(l.name), q(l.url), l.ok, q(l.msg), q(new Date(l.at).toLocaleString())].join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
    a.download = `delete-posts-log-${Date.now()}.csv`;
    a.click();
  };

  // ---------- Job runner ----------
  const queueDone = (job) => job.index >= job.queue.length;
  const batchDone = (job) => (job.runDone || 0) >= job.settings.max;
  const runLimitReached = (job) => queueDone(job) || batchDone(job);
  const postsJobRunning = () => new Promise((r) =>
    chrome.storage.local.get('bulkDeletePostsJob', (o) => r(!!(o.bulkDeletePostsJob && o.bulkDeletePostsJob.running))));

  async function finishJob(job, msg) {
    job.running = false; job.awaiting = false;
    await store.set(job);
    openPanel();
    await renderLog();
    const left = job.queue.length - job.index;
    msg = msg || (left > 0
      ? `Đã xong đợt ${job.settings.max} người. Còn ${left} người — bấm "Tiếp tục" để chạy tiếp.`
      : `✅ Hoàn tất: ${job.done} thành công / ${job.log.length} đã xử lý.`);
    setStatus(msg);
    notify(msg, true);
  }

  // Between batches: rest, then start the next batch. Returns the fresh job, or null if stopped.
  async function batchBreak(job) {
    notify(`Xong đợt ${job.round || 1}: đã xử lý ${job.runDone} người (tổng ${job.done}). Nghỉ ${job.settings.breakSec}s rồi tự chạy tiếp...`);
    await countdown(job.settings.breakSec * 1000, 'Nghỉ giữa đợt — chạy tiếp');
    job = await store.get();
    if (!job || !job.running) return null;
    job.runDone = 0; job.round = (job.round || 1) + 1;
    await store.set(job);
    return job;
  }

  // List mode, queue finished: scan the open tab again and queue everyone not handled yet.
  async function rescanAppend(job) {
    setStatus('Hết danh sách — đang quét lại để tìm người còn lại...');
    // Skip people already done or still queued; people that failed get one more try.
    const fails = new Map();
    for (const l of job.log) if (!l.ok) fails.set(l.url, (fails.get(l.url) || 0) + 1);
    const handled = new Set([
      ...job.log.filter((l) => l.ok || fails.get(l.url) >= 2).map((l) => l.url),
      ...job.queue.slice(job.index).map((q) => q.url),
    ]);
    const found = await scanInto(new Map(), () => true);
    const fresh = [...found.values()].filter((i) => !handled.has(i.url));
    const cur = await store.get();
    if (!cur || !cur.running) return null;
    cur.queue.push(...fresh.map(({ url, name, kind }) => ({ url, name, kind: kind || 'friend' })));
    for (const i of fresh) items.set(i.url, { ...i, checked: true });
    renderList();
    await store.set(cur);
    return { job: cur, added: fresh.length };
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
      if (queueDone(job)) {
        if (!job.settings.auto) { await finishJob(job); return; }
        const r = await rescanAppend(job);
        if (!r) return; // stopped
        job = r.job;
        if (!r.added) {
          if ((job.emptyRescans || 0) < 1) { // the list may be stale: reload once and look again
            job.emptyRescans = (job.emptyRescans || 0) + 1;
            await store.set(job);
            notify('Không thấy ai mới — tải lại trang để quét lần cuối...');
            await sleep(3000);
            location.reload();
            return;
          }
          await finishJob(job, `✅ Hoàn tất: đã hết để xóa. Tổng cộng ${job.done} thành công / ${job.log.length} đã xử lý.`);
          return;
        }
        job.emptyRescans = 0;
        await store.set(job);
        notify(`Quét lại thấy thêm ${r.added} người — tiếp tục xóa...`);
        continue;
      }
      if (batchDone(job)) {
        if (!job.settings.auto) { await finishJob(job); return; }
        job = await batchBreak(job);
        if (!job) return;
        continue;
      }
      const item = job.queue[job.index];
      setStatus(`(${(job.runDone || 0) + 1}/${Math.min(job.settings.max, job.queue.length - job.index + (job.runDone || 0))}) ${item.kind === 'follow' ? 'Đang bỏ theo dõi' : 'Đang xóa'} ${item.name}...`);
      let res;
      try { res = await unfriendInList(item.url, item.kind); } catch (e) { res = { ok: false, msg: e.message }; }
      job = await recordResult(item, res);
      if (!job) return;
      if (res.ok) { items.delete(item.url); renderList(); }
      renderLog();
      if (!runLimitReached(job)) {
        await countdown(rand(job.settings.dmin, job.settings.dmax) * 1000, `Đợt ${job.round || 1}: ${job.runDone}/${job.settings.max} · Người tiếp theo: ${job.queue[job.index].name}`);
      }
      job = await store.get();
    }
  }

  // Mode "profile": open each friend's page (state survives navigation via chrome.storage).
  async function goNext(job, first = false) {
    if (queueDone(job)) { await finishJob(job); return; }
    if (batchDone(job)) {
      if (!job.settings.auto) { await finishJob(job); return; }
      job = await batchBreak(job);
      if (!job) return;
      first = true;
    }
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
      if (isListPage()) { runListJob(); return; }
      job.running = false;
      await store.set(job);
      await renderLog();
      setStatus('Đã dừng vì trang không còn ở tab Bạn bè / Đang theo dõi. Mở lại tab đó rồi bấm "Tiếp tục".');
      return;
    }
    if (!job.awaiting) { await goNext(job); return; } // was mid-countdown when page reloaded
    const item = job.queue[job.index];
    setStatus(`Đang xử lý: ${item.name}...`);
    await sleep(rand(800, 1500)); // let the profile page settle (waitFor handles the rest)
    let res;
    try { res = await unfriendHere(item.kind); } catch (e) { res = { ok: false, msg: e.message }; }
    const updated = await recordResult(item, res);
    if (updated) await goNext(updated);
  }

  console.log('[Xóa bạn hàng loạt] đã sẵn sàng');
  resume();
  resumePosts();
})();
