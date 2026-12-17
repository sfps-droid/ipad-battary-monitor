(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const DONE_KEY = 'ipadBatt.done.v1';
  const PREF_KEY = 'ipadBatt.pref.v1';
  const REFRESH_MS = 5 * 60 * 1000;
  // 每 30 分鐘抓一次；保留排程與發布延遲空間，超過 70 分鐘才提醒「可能延遲」
  const STALE_DATA_MIN = 70;
  const APP_VERSION = '1.11.2'; // 改版時同步改 sw.js、version.json、index.html 的 ?v=
  const FLAG = {
    critical: { t: '電量危險', c: 'var(--crit)' },
    low: { t: '電量偏低', c: 'var(--low)' },
    night: { t: '半夜沒充飽', c: 'var(--night)' },
    persist: { t: '連續低電量', c: 'var(--crit)' },
    stale: { t: '沒回報', c: 'var(--stale)' },
  };
  const PROBLEM = ['critical', 'low', 'night', 'persist'];
  let data = null;
  let dataReadFailed = false;
  let done = load(DONE_KEY, {});
  const pref = Object.assign({ showTeacher: false, hideDone: false }, load(PREF_KEY, {}));

  function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無痕模式 */ } }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function color(d) {
    if (d.flags.includes('stale')) return 'var(--stale)';
    if (d.battery == null) return 'var(--stale)';
    if (d.battery < data.thresholds.critical) return 'var(--crit)';
    if (d.battery < data.thresholds.low) return 'var(--low)';
    return 'var(--ok)';
  }
  function ago(iso) {
    if (!iso) return '從未回報';
    const m = Math.max(0, (Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return '剛剛';
    if (m < 60) return `${Math.round(m)} 分鐘前`;
    if (m < 60 * 24) return `${Math.round(m / 60)} 小時前`;
    const d = Math.round(m / 1440);
    return d < 60 ? `${d} 天前` : `${Math.floor(d / 30)} 個月前`;
  }
  function when(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  }
  // 格號：名稱最後是「數字-數字」時（例：TEA-1-30）顯示 1-30，避免幾台都顯示成 30 分不出來
  const slotNo = (d) => {
    if (d.slot == null) return '—';
    const m = /(?:^|[-_])(\d+)[-_](\d+)$/.exec(d.name || '');
    return m && Number(m[2]) === d.slot ? `${Number(m[1])}-${String(d.slot).padStart(2, '0')}` : String(d.slot).padStart(2, '0');
  };
  const where = (d) => d.kind === 'other' ? d.name : `${d.cartLabel}${d.slot != null ? ` ${slotNo(d)} 號` : ''}`;
  const doneKey = (d) => `${d.id}@${d.reportedAt}`;
  const isDone = (d) => !!done[doneKey(d)];
  // 待檢查卡片：電量還夠、只是半夜沒充飽的，改用紫色（跟「半夜沒充飽」標籤同色），避免綠色被誤會成沒問題
  const todoColor = (d) => (color(d) === 'var(--ok)' && d.flags.includes('night') ? 'var(--night)' : color(d));
  const batt = (d, c = color(d)) => `<span class="batt" style="--c:${c};--p:${d.battery ?? 0}"><span>${d.battery ?? '?'}%</span></span>`;
  // 失聯＝連 Jamf 都超過門檻沒聯絡；其餘「過期」的平板有連線，只是電量清單沒交回來
  const isOffline = (d) => d.flags.includes('stale') && (!d.contactAt || Date.parse(data.generatedAt) - Date.parse(d.contactAt) > data.thresholds.staleHours * 3600e3);
  // 淡色提醒：還沒到失聯／沒回報，但已經好幾天沒回報電量（週末、連假後常見），格子只加淺色小標，不嚇人
  const softHours = () => data.thresholds.softStaleHours || 72;
  const softAgeH = (d) => (d.reportedAt ? (Date.parse(data.generatedAt) - Date.parse(d.reportedAt)) / 3600e3 : 0);
  const isSoft = (d) => !d.flags.includes('stale') && d.reportedAt && softAgeH(d) > softHours();
  const softDaysOf = (d) => Math.floor(softAgeH(d) / 24);
  const flagText = (d, f) => (f === 'stale' && isOffline(d) ? '失聯' : FLAG[f].t);
  const tags = (d) => d.flags.filter((f) => FLAG[f]).map((f) => `<span class="tag" style="--t:${FLAG[f].c}">${flagText(d, f)}</span>`).join('')
    + (isSoft(d) ? `<span class="tag tag-soft" style="--t:var(--stale)">${softDaysOf(d)} 天沒回報電量</span>` : '');

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ── 重新整理後回到原本的位置 ─────────────────────────────
  // 網頁載入時內容還是空的（資料抓到才畫出來），頁面很短，瀏覽器（尤其 iPhone Safari）會把捲動位置
  // 夾到最底端，資料畫好後就停在頁尾。改成自己記位置：資料畫好後再捲回去，沒記錄就從頂端開始。
  const SCROLL_KEY = 'ipadBatt.scrollY';
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  let scrollRestored = false;
  function restoreScrollOnce() {
    if (scrollRestored) return;
    scrollRestored = true;
    let y = 0;
    try { y = Number(sessionStorage.getItem(SCROLL_KEY)) || 0; } catch { /* 無痕模式等讀不到就算了 */ }
    window.scrollTo(0, Math.max(0, y));
    // 圖表等內容晚一點才撐開高度時，再補一次（使用者已經自己捲動就不干擾）
    setTimeout(() => { if (Math.abs(window.scrollY - y) < 2 || window.scrollY === 0) window.scrollTo(0, Math.max(0, y)); }, 300);
  }
  let scrollTimer;
  window.addEventListener('scroll', () => {
    if (!scrollRestored) return; // 還沒畫好前的假位置不要記
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => { try { sessionStorage.setItem(SCROLL_KEY, String(Math.round(window.scrollY))); } catch { /* 略過 */ } }, 150);
  }, { passive: true });

  async function fetchData() {
    const st = $('#status');
    try {
      const res = await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      data = await res.json();
      dataReadFailed = false;
      // 清掉已經不存在的打勾紀錄（平板回報新電量後，舊的勾自動失效）
      const valid = new Set(data.devices.map(doneKey));
      done = Object.fromEntries(Object.entries(done).filter(([k]) => valid.has(k)));
      save(DONE_KEY, done);
      render();
      restoreScrollOnce();
      return true;
    } catch (e) {
      dataReadFailed = true;
      st.className = 'status error';
      $('#statusText').textContent = data ? '讀取資料失敗，目前顯示上次資料，稍後會自動再試' : '讀取資料失敗，稍後會自動再試';
      return false;
    }
  }

  // 學校名稱與門檻數字來自 config.json（由 fetch_jamf.py 寫進 data.json）
  function applyConfig() {
    const sc = data.school || {}, th = data.thresholds;
    document.querySelectorAll('[data-school]').forEach((el) => { if (sc[el.dataset.school]) el.textContent = sc[el.dataset.school]; });
    if (sc.shortName) document.title = `iPad 電量監控站｜${sc.shortName}${sc.team || ''}`;
    const hm = (s) => (s ? s.replace(/^0(\d):/, '$1:') : s);
    const v = { low: th.low, critical: th.critical, lowMinus1: th.low - 1, nightFull: th.nightFull,
      staleDays: Math.round(th.staleHours / 24), softDays: Math.round((th.softStaleHours || 72) / 24), nightStart: hm(th.nightStart), nightEnd: hm(th.nightEnd) };
    document.querySelectorAll('[data-t]').forEach((el) => { if (v[el.dataset.t] != null) el.textContent = v[el.dataset.t]; });
  }

  function renderStatus() {
    if (dataReadFailed) return;
    const age = (Date.now() - Date.parse(data.generatedAt)) / 60000;
    $('#status').className = 'status ' + (age < STALE_DATA_MIN ? 'fresh' : 'old');
    $('#statusText').textContent = `資料更新於 ${when(data.generatedAt)}（${ago(data.generatedAt)}）${data.inventoryCommandAt ? `・${ago(data.inventoryCommandAt)}已請平板回報` : ''}${age >= STALE_DATA_MIN ? '・自動更新可能延遲' : ''}`;
  }

  // 待檢查清單照充電車（年段）順序排，同一車內依格號由小到大，方便一台一台依序處理；已檢查的沉到最後
  const cartRank = (d) => { const i = (data.carts || []).indexOf(d.cartLabel); return i < 0 ? 999 : i; };
  function todoItems() {
    return data.devices
      .filter((d) => (d.kind === 'student' || (pref.showTeacher && d.kind === 'teacher')))
      .filter((d) => !d.flags.includes('stale') && d.flags.some((f) => PROBLEM.includes(f)))
      .sort((a, b) => (isDone(a) - isDone(b)) || (cartRank(a) - cartRank(b)) || ((a.slot ?? 999) - (b.slot ?? 999)) || a.name.localeCompare(b.name));
  }

  function renderTiles() {
    const s = data.summary, th = data.thresholds;
    const lowAll = data.devices.filter((d) => d.battery != null && d.battery < data.thresholds.low && !d.flags.includes('stale')).length;
    const tiles = [
      { n: s.needCheck, l: '學生機要檢查', sub: '充電車上電量有狀況', c: 'var(--brand)', go: '#todo' },
      { n: data.devices.filter((d) => d.kind === 'student' && d.flags.includes('critical') && !d.flags.includes('stale')).length, l: `學生機低於 ${th.critical}%`, sub: '最優先處理', c: 'var(--crit)', go: '#todo' },
      { n: data.devices.filter((d) => d.flags.includes('night')).length, l: '半夜沒充飽', sub: `${nightRange()} 回報不到 ${th.nightFull}%`, c: 'var(--night)', go: '#todo' },
      { n: lowAll, l: `全校低於 ${th.low}%`, sub: `含老師機・共 ${s.total} 台`, c: 'var(--low)', go: '#carts' },
      { n: s.stale, l: `${staleDays()} 天以上沒回報電量`, sub: `失聯 ${data.devices.filter(isOffline).length} 台・有連線 ${s.stale - data.devices.filter(isOffline).length} 台`, c: 'var(--stale)', go: '#staleList' },
    ];
    $('#tiles').innerHTML = tiles.map((t, i) => `<button class="tile" data-go="${t.go}" style="--c:${t.c}"><div class="num">${t.n}</div><div class="lbl">${t.l}</div><small>${t.sub}</small></button>`).join('');
    $('#tiles').querySelectorAll('.tile').forEach((b) => b.addEventListener('click', () => document.querySelector(b.dataset.go).scrollIntoView({ behavior: 'smooth', block: 'start' })));
  }

  const staleDays = () => Math.round(data.thresholds.staleHours / 24);
  const nightRange = () => `${(data.thresholds.nightStart || '00:00').replace(/^0(\d):/, '$1:')}–${(data.thresholds.nightEnd || '07:30').replace(/^0(\d):/, '$1:')}`;

  function renderTodo() {
    let items = todoItems();
    const allCount = items.length;
    const checked = items.filter(isDone).length;
    $('#missionProgress').textContent = `待檢查 ${allCount - checked} 台・已標記檢查 ${checked} 台`;
    if (pref.hideDone) items = items.filter((d) => !isDone(d));
    $('#todoList').innerHTML = items.length ? items.map((d) => `
      <article class="todo ${isDone(d) ? 'done' : ''}" style="--c:${todoColor(d)}">
        <div class="mission-energy" aria-label="電量 ${d.battery == null ? '未知' : `${d.battery}%`}">
          <span class="mission-bolt" aria-hidden="true">✦</span><strong>${d.battery ?? '—'}<small>${d.battery == null ? '' : '%'}</small></strong><span>電量</span>
        </div>
        <button class="open" data-id="${d.id}" type="button">
          <div class="mission-heading"><div class="where">${esc(where(d))}</div><span class="mission-state">${isDone(d) ? '✓ 已標記檢查' : '● 待檢查'}</span></div>
          <div class="meta">${esc(d.name)}・${ago(d.reportedAt)}回報${d.trend != null && d.trend !== 0 ? `・比上次${d.trend > 0 ? '多' : '少'} ${Math.abs(d.trend)}%` : ''}</div>
          <div class="mission-bottom"><div class="tags">${tags(d)}</div><span class="mission-detail">查看詳情 →</span></div>
        </button>
        <label class="done-box"><input type="checkbox" data-done="${esc(d.id)}" aria-label="${esc(where(d))}已檢查" ${isDone(d) ? 'checked' : ''}><span>已檢查</span></label>
      </article>`).join('') : `<div class="empty">${allCount ? '已檢查的平板目前已隱藏；取消「隱藏已檢查」可再次查看。' : '目前沒有符合條件的待檢查平板，電量沒回報的平板請另行確認。'}</div>`;
  }

  function renderCarts() {
    const groups = new Map();
    for (const d of data.devices) {
      const k = d.cartLabel; if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(d);
    }
    const order = data.carts || [];  // 依 config.json 的車子順序排
    const keys = [...groups.keys()].sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99);
    $('#carts').innerHTML = keys.map((k) => {
      const list = groups.get(k).sort((a, b) => (a.slot ?? 999) - (b.slot ?? 999) || a.name.localeCompare(b.name));
      const bad = list.filter((d) => !d.flags.includes('stale') && d.flags.some((f) => PROBLEM.includes(f))).length;
      const stale = list.filter((d) => d.flags.includes('stale')).length;
      const unknown = list.filter((d) => d.battery == null && !d.flags.includes('stale')).length;
      const overdue = list.filter((d) => overdueTier(d)).length;
      const soft = list.filter(isSoft).length;
      const teachersOnly = list.every((d) => d.kind === 'teacher');
      return `<div class="cart pixel-cart ${teachersOnly ? 'teacher-cart' : ''}"><div class="cart-head pixel-cart-head"><div><span class="pixel-caption">充電車</span><h3>${esc(k)}</h3></div>
        <span class="sum">${list.length} 台${bad ? `・<b>${bad} 台要注意</b>` : (stale || unknown ? '' : '・正常')}${stale ? `・${stale} 台電量過期` : ''}${soft ? `・<span class="sum-soft">${soft} 台 ${data.thresholds.softStaleHours ? Math.round(data.thresholds.softStaleHours / 24) : 3} 天沒回報</span>` : ''}${overdue ? `・<b class="sum-overdue">${overdue} 台逾 1 個月</b>` : ''}${unknown ? `・${unknown} 台電量未知` : ''}</span></div>
        <div class="slots">${list.map((d) => {
          const old = d.flags.includes('stale');
          const unknown = d.battery == null;
          const warning = !old && d.flags.some((f) => PROBLEM.includes(f));
          const reasons = d.flags.filter((f) => PROBLEM.includes(f)).map((f) => FLAG[f].t);
          const tier = overdueTier(d);
          const soft = isSoft(d);
          const softNote = soft ? `，已 ${softDaysOf(d)} 天沒回報電量，數字是舊的` : '';
          const status = old ? `${isOffline(d) ? '失聯' : '沒回報'}${tier ? `，${tier.t}` : ''}` : unknown ? `資料不足${reasons.length ? `，${reasons.join('、')}` : ''}` : warning ? reasons.join('、') : '電量正常';
          const statusFull = status + (old ? '' : softNote);
          // 同時有多種狀態時先標出最需要留意的電量；夜間及持低原因另用角標保留。
          const severity = old ? 'old' : unknown ? 'missing' : d.flags.includes('critical') ? 'critical' : d.flags.includes('low') ? 'low' : warning ? 'review' : 'normal';
          const secondary = !old ? `${d.flags.includes('night') ? '夜' : ''}${d.flags.includes('persist') ? '續' : ''}` : '';
          const stateText = {old: tier ? tier.short : isOffline(d) ? '失聯' : '沒回報', missing: '未知', critical: '危險', low: '偏低', review: '待查', normal: soft ? `${softDaysOf(d)}天` : ''}[severity];
          const label = `${where(d)}，${d.name}，電量${unknown ? '未知' : `${d.battery}%`}，${statusFull}，${ago(d.reportedAt)}回報，點擊查看詳情`;
          // 要留意的格子下面直接放 Jamf 按鈕；正常的格子保持乾淨（點開詳情一樣能跳 Jamf）
          const url = old || unknown || warning ? jamfUrlOf(d) : '';
          return `<div class="slot-cell"><button class="slot ${tier ? tier.cls : ''} status-${severity} ${old ? 'stale' : ''} ${soft ? 'soft' : ''} ${unknown ? 'unknown' : ''} ${warning ? 'flag' : ''} ${secondary ? 'has-secondary' : ''}"
            style="--c:${color(d)};--p:${Math.max(0, Math.min(100, Number(d.battery) || 0))};--o:${d.flags.includes('night') || d.flags.includes('persist') ? 'var(--night)' : color(d)}" data-id="${esc(d.id)}" type="button" title="${esc(label)}" aria-label="${esc(label)}">
            <span class="slot-top"><span class="n">${slotNo(d)}</span><span class="slot-state" aria-hidden="true">${secondary || (old || unknown ? '?' : warning ? '!' : '·')}</span></span>
            <span class="v">${unknown ? '—' : d.battery}<small>${unknown ? '' : '%'}</small></span>
            ${stateText ? `<span class="slot-status" aria-hidden="true">${stateText}</span>` : ''}
            <span class="pixel-meter" aria-hidden="true"><span class="pixel-meter-fill"></span></span>
          </button>${url ? `<a class="slot-jamf ${tier ? tier.cls : ''}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="到 Jamf 排查這台（另開分頁）" aria-label="到 Jamf 排查 ${esc(where(d))}（另開分頁）">🔧Jamf</a>` : ''}</div>`;
        }).join('')}</div><div class="pixel-cart-foot" aria-hidden="true"><span>■ ■ ■</span><span>點選平板查看詳情 ▸</span></div></div>`;
    }).join('');
  }

  // 沒消息越久顏色越醒目：超過 30 天橘色、超過 60 天紅色（顏色之外也有文字標籤）
  const AGE_TIERS = [{ days: 60, cls: 'age-long', t: '超過 2 個月', short: '逾2月' }, { days: 30, cls: 'age-month', t: '超過 1 個月', short: '逾1月' }];
  const daysSince = (iso) => (iso ? (Date.parse(data.generatedAt) - Date.parse(iso)) / 864e5 : Infinity);
  const ageTier = (iso) => AGE_TIERS.find((x) => daysSince(iso) > x.days);
  // 失聯的看最後連線時間；有連線的看電量資料時間（跟下方兩區清單同一套）
  const overdueTier = (d) => (d.flags.includes('stale') ? ageTier(isOffline(d) ? d.contactAt : d.reportedAt) : undefined);

  // 左半邊看詳情，右半邊直接開 Jamf（兩個並排的控制項，不能把連結包在按鈕裡）
  function staleItem(d, since, timeText, title) {
    const url = jamfUrlOf(d), tier = ageTier(since);
    return `<div class="stale-item ${tier ? tier.cls : ''}"><button class="stale-open" data-id="${esc(d.id)}" type="button" title="${esc(d.name)}：查看詳情"><b>${esc(title)}<span>${d.battery ?? '?'}%</span></b><small>${timeText}</small>${tier ? `<em>⚠ ${tier.t}</em>` : ''}</button>${url
      ? `<a class="stale-jamf" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="到 Jamf 排查這台（另開分頁）" aria-label="到 Jamf 排查 ${esc(where(d))}（另開分頁）"><span aria-hidden="true">🔧</span>Jamf</a>` : ''}</div>`;
  }
  const shortNo = (d) => (d.kind === 'other' ? d.name : `${slotNo(d)} 號`);
  const contactText = (d) => (d.contactAt ? `${ago(d.contactAt)}連線` : '從未連線');

  // 超過 1 個月沒連線的另外拉到最上面，最久的排前面
  function renderPriority() {
    const list = data.devices.filter((d) => isOffline(d) && ageTier(d.contactAt))
      .sort((a, b) => (Date.parse(a.contactAt) || 0) - (Date.parse(b.contactAt) || 0));
    $('#priorityList').hidden = !list.length;
    $('#priorityList').innerHTML = list.length ? `<h3>🚨 優先聯繫：超過 1 個月沒連線<span>（${list.length} 台）</span></h3>
      <div class="stale-items">${list.map((d) => staleItem(d, d.contactAt, `最後連線 ${d.contactAt ? new Date(d.contactAt).toLocaleDateString('zh-TW') : '從未'}`, where(d))).join('')}</div>` : '';
  }

  // 跟充電車總覽一樣依車分組（照 config.json 的車子順序），車內依格號排
  function renderStaleList(el, match, word, sinceOf, timeOf, emptyText) {
    const html = cartGroups().map(([label, list]) => {
      const st = list.filter(match);
      if (!st.length) return '';
      const items = st.map((d) => staleItem(d, sinceOf(d), timeOf(d), shortNo(d))).join('');
      return `<div class="cart stale-cart"><div class="cart-head"><h3>${esc(label)}</h3>
        <span class="sum">${st.length} 台${word}・共 ${list.length} 台</span></div>
        <div class="stale-items">${items}</div></div>`;
    }).join('');
    $(el).innerHTML = html || `<div class="empty">${emptyText}</div>`;
  }

  function renderStale() {
    renderPriority();
    renderStaleList('#staleList', isOffline, '失聯', (d) => d.contactAt, contactText,
      `全部平板 ${staleDays()} 天內都有跟 Jamf 聯絡 👍`);
    renderStaleList('#idleList', (d) => d.flags.includes('stale') && !isOffline(d), '沒回報', (d) => d.reportedAt,
      (d) => (d.reportedAt ? `電量是${ago(d.reportedAt)}的` : '沒有電量紀錄'), '有連線的平板，電量都有更新 👍');
  }

  function chart(hist) {
    if (!hist || hist.length < 2) return '<p class="chart-cap">電量紀錄還不夠多，監控站會持續累積（最多 14 天）。</p>';
    const W = 560, H = 180, P = 28;
    const t0 = Date.parse(hist[0][0]), t1 = Date.parse(hist[hist.length - 1][0]);
    const x = (t) => P + ((Date.parse(t) - t0) / Math.max(1, t1 - t0)) * (W - P * 2);
    const y = (v) => H - P - (v / 100) * (H - P * 2);
    const pts = hist.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="電量變化圖">
      <line x1="${P}" x2="${W - P}" y1="${y(data.thresholds.low)}" y2="${y(data.thresholds.low)}" stroke="#e8890c" stroke-dasharray="4 4"/>
      <text x="${P}" y="${y(data.thresholds.low) - 4}" font-size="11" fill="#e8890c">${data.thresholds.low}%</text>
      <line x1="${P}" x2="${W - P}" y1="${y(0)}" y2="${y(0)}" stroke="#ddd"/>
      <line x1="${P}" x2="${W - P}" y1="${y(100)}" y2="${y(100)}" stroke="#eee"/>
      <polyline points="${pts}" fill="none" stroke="#1f6f5c" stroke-width="2.5" stroke-linejoin="round"/>
      ${hist.map(([t, v]) => `<circle cx="${x(t)}" cy="${y(v)}" r="${hist.length > 60 ? 1.8 : 3.5}" fill="#1f6f5c"><title>${when(t)}：${v}%</title></circle>`).join('')}
      <text x="${P}" y="${H - 6}" font-size="11" fill="#777">${when(hist[0][0])}</text>
      <text x="${W - P}" y="${H - 6}" font-size="11" fill="#777" text-anchor="end">${when(hist[hist.length - 1][0])}</text>
    </svg><p class="chart-cap">每個點是平板回報給 Jamf 的電量（最多 14 天；超過 2 天的紀錄每 3 小時留一筆）。</p>`;
  }

  function advice(d) {
    if (isOffline(d)) return `這台超過 ${staleDays()} 天沒跟 Jamf 聯絡，電量是舊資料。請找到平板，接上充電線開機並連上 Wi-Fi，回報後就會更新。`;
    if (d.flags.includes('stale')) return `這台最近還有跟 Jamf 聯絡，但超過 ${staleDays()} 天沒回報電量。請解鎖喚醒平板、保持連網；若仍然沒回報，到 Jamf 檢查這台。`;
    if (isSoft(d) && !d.flags.some((f) => PROBLEM.includes(f))) return `這台已經 ${softDaysOf(d)} 天沒回報電量，畫面上的電量是舊的。週末或連假放在車上沒充電、沒連網很常見，先不用緊張；若上課前還是沒回報，請喚醒平板並連上 Wi-Fi。超過 ${staleDays()} 天才會標成「失聯」。`;
    if (d.flags.includes('night')) return '這台半夜回報時電量未達門檻。若當時放在充電車上，請檢查充電線、接頭及插座，也可以換一條線試試看。';
    if (d.flags.includes('persist')) return `連續兩次回報都低於 ${data.thresholds.low}% 而且沒有明顯回升。若已放回充電車，請檢查充電線是否插好、線材是否損壞。`;
    if (d.flags.includes('critical')) return '電量非常低，下一堂課可能撐不住。如果它現在在充電車上，請確認充電線有插好（螢幕應該會出現充電閃電符號）。';
    if (d.flags.includes('low')) return '電量偏低。如果剛下課才放回車上是正常的；若放回車上好幾個小時還是偏低，就要檢查充電線。';
    if (d.battery == null) return '目前沒有電量資料，請確認平板是否已開機、連網並回報。';
    return '電量正常 👍';
  }

  // 到 Jamf 後台開這台的資產頁（網址裡的 id 就是 Jamf 行動裝置 ID）；登入由網管自己完成，這裡不放帳密
  function jamfUrlOf(d) {
    const base = /^https:\/\/[\w.-]+$/.test(data.jamfUrl || '') ? data.jamfUrl : '';
    if (!base || !/^\d+$/.test(String(d.id))) return '';
    return `${base}/mobileDevices.html?id=${encodeURIComponent(d.id)}&o=r`;
  }
  function jamfLink(d) {
    const url = jamfUrlOf(d);
    if (!url) return '';
    return `<a class="btn jamf-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">🔧 到 Jamf 排查這台（另開分頁）</a>
      <p class="jamf-note">需要網管帳號登入 Jamf 才看得到。</p>`;
  }

  function openDetail(id) {
    const d = data.devices.find((x) => x.id === id); if (!d) return;
    $('#detailBody').innerHTML = `
      <h3>${esc(where(d))}</h3>
      <div class="tags" style="margin-top:6px">${tags(d) || (d.battery == null ? '<span class="tag" style="--t:var(--stale)">電量未知</span>' : '<span class="tag" style="--t:var(--ok)">正常</span>')}</div>
      <dl>
        <dt>目前電量</dt><dd>${batt(d)}</dd>
        <dt>裝置名稱</dt><dd>${esc(d.name)}</dd>
        <dt>Jamf 使用者</dt><dd>${esc(d.user || '—')}</dd>
        <dt>機型</dt><dd>${esc(d.model)}</dd>
        <dt>電量回報時間</dt><dd>${when(d.reportedAt)}（${ago(d.reportedAt)}）</dd>
        <dt>最後連線時間</dt><dd>${when(d.contactAt)}（${ago(d.contactAt)}）</dd>
      </dl>
      <div class="advice">💡 ${advice(d)}</div>
      ${jamfLink(d)}
      ${chart(d.history)}`;
    $('#detail').showModal();
  }

  function render() {
    applyConfig(); renderStatus(); renderTiles(); renderTodo(); renderCarts(); renderStale();
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-id]');
    if (t && !e.target.closest('[data-done]')) openDetail(t.dataset.id);
  });
  document.addEventListener('change', (e) => {
    const id = e.target.dataset?.done; if (!id) return;
    const d = data.devices.find((x) => x.id === id);
    if (e.target.checked) done[doneKey(d)] = Date.now(); else delete done[doneKey(d)];
    save(DONE_KEY, done); renderTodo();
  });
  $('#detail').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#showTeacher').checked = pref.showTeacher;
  $('#hideDone').checked = pref.hideDone;
  $('#showTeacher').addEventListener('change', (e) => { pref.showTeacher = e.target.checked; save(PREF_KEY, pref); renderTodo(); });
  $('#hideDone').addEventListener('change', (e) => { pref.hideDone = e.target.checked; save(PREF_KEY, pref); renderTodo(); });
  $('#reload').addEventListener('click', () => { fetchData().then((ok) => toast(ok ? '已重新讀取資料' : '讀取失敗，請稍後再試')); });
  $('#copyList').addEventListener('click', async () => {
    const items = todoItems().filter((d) => !isDone(d));
    const text = items.length ? [`iPad 電量待檢查（${when(data.generatedAt)}）`, ...items.map((d) => `・${where(d)}：${d.battery}%（${d.flags.filter((f) => FLAG[f]).map((f) => flagText(d, f)).join('、')}）`)].join('\n') : '目前沒有需要檢查的平板';
    try { await navigator.clipboard.writeText(text); toast(`已複製 ${items.length} 台的清單，可以貼到 LINE`); } catch { toast('複製失敗，請手動選取'); }
  });

  // ── 列印巡車單 ──────────────────────────────────────────
  // 黑白印表機也看得懂：除了顏色，每格再用一個字標問題（危／低／夜／續／久）
  const MARK = { critical: '危', low: '低', night: '夜', persist: '續', stale: '久' };
  const isProblem = (d) => !d.flags.includes('stale') && d.flags.some((f) => PROBLEM.includes(f));
  const marks = (d) => (d.flags.includes('stale') ? ['stale'] : d.flags.filter((f) => MARK[f])).map((f) => MARK[f]).join('');
  const cartIndex = (label) => { const i = (data.carts || []).indexOf(label); return i < 0 ? 999 : i; };

  function cartGroups() {
    const groups = new Map();
    for (const d of data.devices) {
      if (!groups.has(d.cartLabel)) groups.set(d.cartLabel, []);
      groups.get(d.cartLabel).push(d);
    }
    return [...groups.keys()]
      .sort((a, b) => cartIndex(a) - cartIndex(b))
      .map((k) => [k, groups.get(k).sort((a, b) => (a.slot ?? 999) - (b.slot ?? 999) || a.name.localeCompare(b.name))]);
  }

  function buildPrintSheet() {
    if (!data) return;
    const th = data.thresholds;
    const school = (data.school && data.school.shortName) || '';
    const now = new Date().toLocaleString('zh-TW', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const todo = data.devices.filter((d) => d.kind === 'student' && isProblem(d))
      .sort((a, b) => cartIndex(a.cartLabel) - cartIndex(b.cartLabel) || (a.slot ?? 999) - (b.slot ?? 999));
    const legend = `<div class="ps-legend">
      <span><i class="ps-ok"></i>${th.low}% 以上</span><span><i class="ps-low"></i>${th.critical}–${th.low - 1}%</span>
      <span><i class="ps-crit"></i>低於 ${th.critical}%</span><span><i class="ps-stale"></i>${staleDays()} 天以上沒回報電量</span>
      <span class="ps-key">粗框＋□＝要檢查　危＝低於 ${th.critical}%　低＝低於 ${th.low}%　夜＝半夜沒充飽　續＝連續低電量　久＝電量很久沒回報</span></div>`;
    const rows = todo.map((d) => `<tr>
      <td class="ps-where">${esc(d.cartLabel)}<b>${slotNo(d)} 號</b></td>
      <td class="ps-num">${d.battery ?? '?'}%</td>
      <td>${d.flags.filter((f) => FLAG[f] && f !== 'stale').map((f) => FLAG[f].t).join('、')}</td>
      <td class="ps-small">${esc(d.name)}<br>${when(d.reportedAt)} 回報</td>
      <td class="ps-checks">□ 換線後會充　□ 換一格會充<br>□ 平板充電孔　□ 其他：＿＿＿＿</td></tr>`).join('');
    const carts = cartGroups().map(([label, list]) => {
      const bad = list.filter(isProblem).length;
      const stale = list.filter((d) => d.flags.includes('stale')).length;
      const cells = list.map((d) => {
        let cls;
        if (d.flags.includes('stale')) cls = 'stale';
        else if (d.flags.includes('critical')) cls = 'crit';
        else if ((d.battery ?? 0) < th.low) cls = 'low';
        else cls = 'ok';
        if (isProblem(d)) cls += ' flag';
        return `<div class="ps-slot ${cls}"><span class="n">${slotNo(d)}</span><span class="v">${d.battery ?? '?'}%</span><span class="m">${marks(d) || '&nbsp;'}</span>${isProblem(d) ? '<span class="box">□</span>' : ''}</div>`;
      }).join('');
      return `<section class="ps-cart"><h3>${esc(label)}<small>${list.length} 台${bad ? `・要檢查 ${bad} 台` : (stale ? '' : '・正常')}${stale ? `・電量過期 ${stale} 台` : ''}</small></h3><div class="ps-grid">${cells}</div></section>`;
    }).join('');
    const staleCount = data.devices.filter((d) => d.kind === 'student' && d.flags.includes('stale')).length;
    const offlineCount = data.devices.filter((d) => d.kind === 'student' && isOffline(d)).length;
    $('#printSheet').innerHTML = `
      <header class="ps-head"><h1>🔌 iPad 充電車巡車單</h1>
        <p>${esc(school)}・資料時間 ${when(data.generatedAt)}・列印時間 ${now}・學生機要檢查 ${todo.length} 台</p></header>
      ${legend}
      <h2>一、今天要去檢查的平板（${todo.length} 台）</h2>
      ${todo.length ? `<table class="ps-table"><thead><tr><th>車／號碼</th><th>電量</th><th>問題</th><th>裝置名稱／回報時間</th><th>現場檢查結果</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="ps-empty">目前沒有需要檢查的平板 🎉</p>'}
      ${staleCount ? `<p class="ps-note">另有 ${staleCount} 台學生機 ${staleDays()} 天以上沒回報電量（失聯 ${offlineCount} 台、有連線 ${staleCount - offlineCount} 台），格子圖中以「久」與虛線框標示，可以順便確認。</p>` : ''}
      <h2 class="ps-break">二、各充電車格子圖（號碼＝平板編號）</h2>
      ${legend}
      <div class="ps-carts">${carts}</div>
      <p class="ps-foot">印出後電量仍會變動，以現場平板右上角的電量為準；修好的平板當晚充飽後，網頁上的標記會自動消失。</p>`;
  }

  $('#printSheetBtn').addEventListener('click', () => {
    if (!data) { toast('資料還在讀取，請稍候再試'); return; }
    buildPrintSheet();
    window.print();
  });
  window.addEventListener('beforeprint', buildPrintSheet); // 直接按 Ctrl+P 也印巡車單

  // ── 新版本通知 ──────────────────────────────────────────
  // 用 version.json 當「閘門」：版本號真的不一樣才提示，避免假更新一直跳。
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const RELOAD_KEY = 'ipadBatt.reloadedFor';
  let swReg = null;
  let newVersion = null;
  let wantReload = false;

  function showUpdate(ver) {
    newVersion = ver;
    $('#updateVer').textContent = `v${ver}`;
    $('#updateBar').hidden = false;
  }

  async function checkVersion() {
    try {
      const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const { version } = await res.json();
      if (!version || version === APP_VERSION) {
        sessionStorage.removeItem(RELOAD_KEY);
        return;
      }
      if (swReg) swReg.update().catch(() => {}); // 順便請瀏覽器去抓新的 Service Worker
      showUpdate(version);
    } catch { /* 斷線時略過 */ }
  }

  function applyUpdate() {
    $('#updateBar').hidden = true;
    const waiting = swReg && swReg.waiting;
    // 同一個版本已經重新整理過還是舊的（網頁快取還沒過期）：改用帶版本號的網址強制拿新頁
    const already = sessionStorage.getItem(RELOAD_KEY) === newVersion;
    sessionStorage.setItem(RELOAD_KEY, newVersion || '');
    if (waiting && !already) {
      wantReload = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => location.reload(), 3000); // 保險：新 Service Worker 沒接手也照樣重新整理
    } else if (already) {
      location.replace(`${location.pathname}?v=${encodeURIComponent(newVersion)}`);
    } else {
      location.reload();
    }
  }

  $('#updateNow').addEventListener('click', applyUpdate);
  $('#updateLater').addEventListener('click', () => { $('#updateBar').hidden = true; });

  if ('serviceWorker' in navigator) {
    if (isLocal) {
      // 本機開發不用 Service Worker，避免快取擋住修改
      navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
    } else {
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (wantReload) location.reload(); });
      navigator.serviceWorker.register('sw.js').then((reg) => {
        swReg = reg;
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            // 已經有舊版在控制畫面、新版裝好在等待 → 再用 version.json 確認真的換版
            if (nw.state === 'installed' && navigator.serviceWorker.controller) checkVersion();
          });
        });
      }).catch(() => {});
    }
  }

  fetchData();
  checkVersion();
  setInterval(fetchData, REFRESH_MS);
  setInterval(checkVersion, REFRESH_MS);
  setInterval(() => data && renderStatus(), 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { fetchData(); checkVersion(); } });
})();
