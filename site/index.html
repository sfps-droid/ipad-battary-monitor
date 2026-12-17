<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>iPad 電量監控站｜石門國小資訊組</title>
<meta name="description" content="石門國小全校 iPad 電量即時監控，馬上找出可能沒插好或壞掉的充電線。">
<meta name="theme-color" content="#1f6f5c">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="icon" href="favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="manifest.webmanifest">
<!-- 社群分享卡片（LINE、Facebook）：圖片網址要寫完整網址；部署時會自動換成自己專案的網址 -->
<link rel="canonical" href="https://cagoooo.github.io/ipad-battery-monitor/">
<meta property="og:type" content="website">
<meta property="og:locale" content="zh_TW">
<meta property="og:site_name" content="iPad 電量監控站">
<meta property="og:title" content="iPad 電量監控站｜石門國小資訊組">
<meta property="og:description" content="每 30 分鐘自動從 Jamf 巡查全校 iPad 電量，找出半夜沒充飽、連續低電量，可能沒插好或壞掉的充電線。">
<meta property="og:url" content="https://cagoooo.github.io/ipad-battery-monitor/">
<meta property="og:image" content="https://cagoooo.github.io/ipad-battery-monitor/og.png?v=1.3.0">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="iPad 電量監控站：充電車格子圖標出要檢查的平板">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="iPad 電量監控站｜石門國小資訊組">
<meta name="twitter:description" content="每 30 分鐘自動從 Jamf 巡查全校 iPad 電量，找出可能沒插好或壞掉的充電線。">
<meta name="twitter:image" content="https://cagoooo.github.io/ipad-battery-monitor/og.png?v=1.3.0">
<link rel="stylesheet" href="style.css?v=1.11.2">
</head>
<body>
<header class="top">
  <div class="wrap top-inner">
    <div class="brand">
      <img src="icon.svg" alt="" width="44" height="44">
      <div>
        <h1>iPad 電量監控站</h1>
        <p><span data-school="shortName">石門國小</span><span data-school="team">資訊組</span>・自動從 Jamf 抓取全校平板電量</p>
      </div>
    </div>
    <div class="status" id="status">
      <span class="dot"></span><span id="statusText">讀取中…</span>
      <button class="btn-ghost" id="reload" type="button" title="重新讀取">↻ 重新整理</button>
      <button class="btn-ghost" id="printSheetBtn" type="button" title="印出各充電車的格子圖，帶到現場比對">🖨️ 列印巡車單</button>
    </div>
  </div>
</header>

<main class="wrap">
  <section class="tiles" id="tiles" aria-label="總覽"></section>

  <section class="panel mission-board" id="todo">
    <div class="panel-head">
      <div>
        <span class="mission-eyebrow">✨ 今日巡檢任務</span>
        <h2>🔧 今天要去檢查的平板</h2>
        <p class="hint">找到需要留意的平板，確認充電狀況後打勾。平板回報新電量時，勾選會自動取消。</p>
        <p class="mission-progress" id="missionProgress" aria-live="polite"></p>
      </div>
      <div class="controls">
        <label class="chk"><input type="checkbox" id="showTeacher"> 包含老師機</label>
        <label class="chk"><input type="checkbox" id="hideDone"> 隱藏已檢查</label>
        <button class="btn" id="copyList" type="button">📋 複製清單</button>
      </div>
    </div>
    <div id="todoList" class="todo-list"></div>
  </section>

  <section class="panel">
    <div class="panel-head">
      <div>
        <h2>🛒 充電車總覽</h2>
        <p class="hint">每張卡片是一台平板，色條長度代表回報電量；卡片顏色與文字標示狀態。角標「夜」代表半夜沒充飽、「續」代表連續低電量。資料過期或未知時優先顯示灰色（超過 1 個月轉橘色、超過 2 個月轉紅色），其餘先顯示較急的電量狀態。需要留意的格子下方有「🔧Jamf」可直接排查。點一下查看詳情。</p>
      </div>
      <div class="legend">
        <span><i class="c-ok"></i>正常</span>
        <span><i class="c-low"></i>偏低（<b data-t="critical">20</b>–<b data-t="lowMinus1">49</b>%）</span>
        <span><i class="c-crit"></i>危險（低於 <b data-t="critical">20</b>%）</span>
        <span><i class="c-review"></i>待查（半夜／連續低電量）</span>
        <span><i class="c-soft"></i><b data-t="softDays">3</b>–<b data-t="staleDays">5</b> 天沒回報（淡色提醒）</span>
        <span><i class="c-stale"></i>過期／未知</span>
        <span><i class="c-month"></i>逾 1 個月</span>
        <span><i class="c-long"></i>逾 2 個月</span>
      </div>
    </div>
    <div id="carts" class="carts"></div>
  </section>

  <section class="panel">
    <div class="panel-head">
      <div>
        <h2>📴 失聯的平板</h2>
        <p class="hint">超過 <b data-t="staleDays">3</b> 天沒跟 Jamf 聯絡，畫面上的電量是舊的。可能沒電關機、沒連網、放車的地方停電或遺失，建議找出來開機連上 Wi-Fi。時間是「最後一次連線」。<strong>橘色是超過 1 個月、紅色是超過 2 個月</strong>。按右側「🔧 Jamf」直接到後台排查（需網管登入）。</p>
      </div>
    </div>
    <div id="priorityList" class="priority" hidden></div>
    <div id="staleList" class="stale-list"></div>
  </section>

  <section class="panel">
    <div class="panel-head">
      <div>
        <h2>⏳ 有連線，但電量沒回報的平板</h2>
        <p class="hint"><b data-t="staleDays">3</b> 天內還有跟 Jamf 聯絡，所以不算失聯；只是超過 <b data-t="staleDays">3</b> 天沒交回新的電量。可以解鎖喚醒平板，若一直沒回報再到 Jamf 檢查。時間是「電量資料的時間」。按右側「🔧 Jamf」直接到後台排查（需網管登入）。</p>
      </div>
    </div>
    <div id="idleList" class="stale-list"></div>
  </section>

  <section class="panel how">
    <h2>📘 這個監控站怎麼運作？</h2>
    <ol>
      <li><strong>每 30 分鐘自動抓一次</strong>：系統自動登入 Jamf，讀取全校平板的最新電量，不用再每天手動登入查。</li>
      <li><strong>每次都請平板主動回報</strong>：每次抓資料時，系統也會請所有平板馬上回報電量；有開機、連上 Wi-Fi 的平板幾分鐘內就會回報，下一次抓資料（約 30 分鐘後）就會顯示在網頁上。關機、沒連網的平板回報不了，所以每台都會標示「多久前回報」，時間越久越不準。</li>
      <li><strong>怎樣算有問題</strong>：低於 <b data-t="low">50</b>% 要追蹤、低於 <b data-t="critical">20</b>% 是危險；學生車的平板如果半夜（<b data-t="nightStart">0:00</b>–<b data-t="nightEnd">7:30</b>）回報時還不到 <b data-t="nightFull">80</b>%，或連續兩次回報都低於 <b data-t="low">50</b>% 沒回升，很可能是充電線出問題。</li>
      <li><strong>開源分享</strong>：程式碼公開在 <a href="https://github.com/cagoooo/ipad-battery-monitor" target="_blank" rel="noopener noreferrer">GitHub</a>，其他學校可以照說明改成自己的版本。</li>
      <li><strong>不會放個人資料</strong>：這個頁面只顯示平板編號、電量與回報時間，不顯示序號、網路位址等資訊。</li>
    </ol>
  </section>
</main>

<dialog id="detail" class="detail">
  <form method="dialog"><button class="close" aria-label="關閉">✕</button></form>
  <div id="detailBody"></div>
</dialog>

<footer class="site-footer">
  <div class="wrap footer-inner">
    <div class="footer-brand">
      <img src="icon.svg" alt="" width="48" height="48">
      <div><strong>iPad 電量監控站</strong><span>早一步發現沒充到電的平板，學生上課不用等。</span></div>
    </div>
    <ul class="footer-points">
      <li><span class="fp-icon">⏱️</span><div><strong>自動更新</strong><small>每 30 分鐘從 Jamf 抓一次</small></div></li>
      <li><span class="fp-icon">🔌</span><div><strong>找出充電線問題</strong><small>半夜沒充飽、連續低電量自動標記</small></div></li>
      <li><span class="fp-icon">🔒</span><div><strong>不放個人資料</strong><small>只顯示編號、電量與回報時間</small></div></li>
    </ul>
  </div>
  <div class="wrap footer-bottom">
    <p class="site-credit">Made with <span class="site-credit__heart" aria-label="愛心">❤️</span> by
      <a href="https://cagoooo.github.io/Akai/" target="_blank" rel="noopener noreferrer" class="site-credit__author">阿凱老師</a>
      <span class="footer-school"><span class="footer-dot" aria-hidden="true">・</span><span data-school="fullName">桃園市龍潭區石門國民小學</span></span></p>
    <p class="version-tag">v1.11.2</p>
  </div>
</footer>

<div class="toast" id="toast" role="status"></div>
<div id="printSheet" class="print-sheet" aria-hidden="true"></div>
<div class="update-bar" id="updateBar" role="status" aria-live="polite" hidden>
  <span>🎉 監控站有新版本 <strong id="updateVer"></strong>，重新整理就能用到最新功能</span>
  <button type="button" class="btn-update" id="updateNow">立即更新</button>
  <button type="button" class="btn-later" id="updateLater" aria-label="稍後再說">稍後</button>
</div>
<script src="app.js?v=1.11.2"></script>
</body>
</html>
