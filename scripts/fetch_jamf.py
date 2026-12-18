"""從 Jamf Pro 抓全校 iPad 電量，算出需要追蹤的平板，輸出成監控後台用的 data.json。

只用 Python 標準函式庫（GitHub Actions 不必安裝套件）。
帳密只從環境變數讀取：
  JAMF_URL               例：https://xxxx.jamfcloud.com
  JAMF_USER / JAMF_PASSWORD              學校現有的 Jamf 管理帳號與密碼
  JAMF_CLIENT_ID / JAMF_CLIENT_SECRET    （相容既有設定，選填）若兩種憑證都設定，程式優先使用用戶端
  GCHAT_WEBHOOK          （選填）Google Chat 聊天室的 Webhook 網址，有新問題時推播
  JAMF_SEND_UPDATE_INVENTORY=1           （選填）請所有平板立刻回報最新電量
  JAMF_UPDATE_INTERVAL_MIN=30            （選填）上面的指令多久送一次，預設 30 分鐘

學校名稱、分車規則、判斷門檻都在專案根目錄的 config.json，其他學校只要改那個檔。

輸出的 data.json 只放「裝置名稱、電量、回報時間、機型」，不放序號、IP、UDID 等資訊。
"""
from __future__ import annotations

import argparse
import base64
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

UTC = dt.timezone.utc
HISTORY_MAX = 240          # 每台紀錄的保險上限
HISTORY_FULL_HOURS = 48    # 最近這段時間的紀錄全部保留（判斷規則只看這段）
HISTORY_BUCKET_HOURS = 3   # 更舊的紀錄每幾小時留一筆
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_config(path=None):
    """讀 config.json（學校名稱、分車、門檻），並設定下面會用到的全域值。"""
    global CFG, TPE, LOW, CRITICAL, NIGHT_FULL, STALE_HOURS, SOFT_STALE_HOURS, HISTORY_DAYS, NIGHT_START, NIGHT_END, CARTS, OTHER
    global USE_MIN_DROP, IDLE_DAYS, USAGE_DAYS
    CFG = json.load(open(path or os.path.join(ROOT, "config.json"), encoding="utf-8"))
    th = CFG.get("thresholds", {})
    LOW = th.get("low", 50)                  # 低於這個百分比 → 需要追蹤
    CRITICAL = th.get("critical", 20)        # 低於這個百分比 → 危險
    NIGHT_FULL = th.get("nightFull", 80)     # 半夜還在充電車裡，電量應該要超過這個值
    SOFT_STALE_HOURS = th.get("softStaleHours", 72)   # 超過這麼久沒回報電量 → 畫面淡色提醒（還沒到失聯）
    STALE_HOURS = th.get("staleHours", 120)   # 超過這麼久沒回報（5 天，撐得過週末與連假）→ 失聯
    USE_MIN_DROP = th.get("useMinDrop", 5)    # 單段連續耗電達這個百分比以上 → 判定有拿出來使用
    IDLE_DAYS = th.get("idleDays", 14)        # 超過這麼多天沒使用 → 判定為長期閒置
    HISTORY_DAYS = CFG.get("historyDays", 14)
    USAGE_DAYS = CFG.get("usageDays", 30)     # 保留最近幾天的使用日期紀錄（用於統計使用天數）
    TPE = dt.timezone(dt.timedelta(hours=CFG.get("utcOffsetHours", 8)))  # 學校所在時區
    hm = lambda s: tuple(int(x) for x in s.split(":"))
    NIGHT_START = hm(CFG.get("night", {}).get("start", "00:00"))
    NIGHT_END = hm(CFG.get("night", {}).get("end", "07:30"))
    # 依 Jamf 使用者名稱（或裝置名稱）裡的代號分車
    CARTS = [(c["prefix"].upper(), c["label"], c.get("kind", "student")) for c in CFG.get("carts", [])]
    OTHER = CFG.get("otherLabel", "其他")
    return CFG


def log(*a):
    print(*a, file=sys.stderr, flush=True)


class Jamf:
    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.token = None
        self.kind = None

    def _req(self, method, path, headers=None, data=None, timeout=60, raw=False):
        r = urllib.request.Request(self.base + path, method=method, headers=headers or {}, data=data)
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            body = resp.read()
            if raw:
                return body
            return json.loads(body) if body else None

    def login(self, use_client=True):
        cid, secret = os.environ.get("JAMF_CLIENT_ID"), os.environ.get("JAMF_CLIENT_SECRET")
        if use_client and cid and secret:
            data = urllib.parse.urlencode({"client_id": cid, "client_secret": secret,
                                           "grant_type": "client_credentials"}).encode()
            res = self._req("POST", "/api/oauth/token",
                            {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}, data)
            self.token, self.kind = res["access_token"], "oauth"
            log("以 API 用戶端登入 Jamf")
        else:
            user, pw = os.environ["JAMF_USER"], os.environ["JAMF_PASSWORD"]
            basic = base64.b64encode(f"{user}:{pw}".encode()).decode()
            res = self._req("POST", "/api/v1/auth/token", {"Authorization": "Basic " + basic, "Accept": "application/json"})
            self.token, self.kind = res["token"], "basic"
            log("以帳號密碼登入 Jamf")

    def login_and_fetch(self):
        """先用 API 用戶端；登入或讀取失敗、而且還有帳號密碼時，自動改用帳號密碼（切換期間不中斷）。"""
        try:
            self.login()
            return self.mobile_devices()
        except urllib.error.HTTPError as e:
            tried_client = os.environ.get("JAMF_CLIENT_ID") and os.environ.get("JAMF_CLIENT_SECRET")
            if not tried_client or self.kind == "basic" or not (os.environ.get("JAMF_USER") and os.environ.get("JAMF_PASSWORD")):
                raise
            log("API 用戶端無法讀取平板資料：HTTP", e.code, "，改用帳號密碼")
            self.token = None
            self.login(use_client=False)
            return self.mobile_devices()

    def get(self, path):
        return self._req("GET", path, {"Authorization": "Bearer " + self.token, "Accept": "application/json"})

    def post(self, path, raw=False):
        return self._req("POST", path, {"Authorization": "Bearer " + self.token, "Accept": "application/json"}, b"", raw=raw)

    def logout(self):
        try:
            if self.token and self.kind == "basic":  # OAuth 權杖會自己過期，不必登出
                self.post("/api/v1/auth/invalidate-token")
        except Exception:
            pass

    def mobile_devices(self):
        out, page = [], 0
        while True:
            d = self.get(f"/api/v2/mobile-devices/detail?section=GENERAL&section=HARDWARE"
                         f"&section=USER_AND_LOCATION&page={page}&page-size=200&sort=displayName%3Aasc")
            out += d["results"]
            if len(out) >= d["totalCount"] or not d["results"]:
                return out
            page += 1


def parse_time(s):
    if not s:
        return None
    try:
        value = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except (ValueError, TypeError, AttributeError):
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def iso(t):
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ") if t else None


def classify(username: str, name: str):
    for key in (username, name):
        key = (key or "").strip().upper()
        for prefix, label, kind in CARTS:
            # 比對結尾的「組別＋格號」（例：sfps-S-A01、sfps-T-A30、A01、A-01），
            # 避免中間的 -S-（學生）或 -T-（教師）被誤判成 S 組或 T 組
            m = re.search(rf"(^|[-_]){re.escape(prefix)}[-_]?(\d+)\s*$", key)
            if m:
                return prefix, label, kind, int(m.group(2))
    return "OTHER", OTHER, "other", None


def is_night(t: dt.datetime):
    hm = t.astimezone(TPE).timetuple()[3:5]
    if NIGHT_START <= NIGHT_END:
        return NIGHT_START <= hm < NIGHT_END
    return hm >= NIGHT_START or hm < NIGHT_END  # 例如 22:00～06:00 跨過午夜


def night_date(t: dt.datetime):
    """這筆回報屬於哪一晚：跨午夜的時段（例如 22:00～06:00）算到隔天。"""
    local = t.astimezone(TPE)
    if NIGHT_START > NIGHT_END and local.timetuple()[3:5] >= NIGHT_START:
        local += dt.timedelta(days=1)
    return local.strftime("%Y-%m-%d")


def charged_since(hist, since_iso, rise=2):
    """從某次回報之後，電量有沒有比途中最低點高出 rise% 以上（代表有接上充電）。"""
    t0 = parse_time(since_iso)
    low = None
    for t, b in hist:
        if parse_time(t) < t0:
            continue
        if low is not None and b >= low + rise:
            return True
        low = b if low is None else min(low, b)
    return False


def thin_history(hist):
    """hist 已依時間排序。每 30 分鐘一筆全留的話幾天就爆量，所以舊紀錄抽樣，才能留滿 14 天。"""
    if not hist:
        return []
    full_from = parse_time(hist[-1][0]) - dt.timedelta(hours=HISTORY_FULL_HOURS)
    old, recent = {}, []
    for p in hist:
        t = parse_time(p[0])
        if t >= full_from:
            recent.append(p)
        else:
            old[int(t.timestamp() // (HISTORY_BUCKET_HOURS * 3600))] = p  # 同一時段只留最後一筆
    return (list(old.values()) + recent)[-HISTORY_MAX:]


def detect_usage_sessions(hist, min_drop=5, max_gap_hours=4.0, flat_timeout_hours=1.5):
    """從電量歷史推算有效使用區段（單段連續耗電 >= min_drop%）。

    避開充電車 100%↔99% 涓流波動，也不把關機數天後的自然掉電算成連續使用。
    """
    pts = []
    for p in hist:
        t = parse_time(p[0])
        if t is not None and p[1] is not None:
            pts.append((t, p[1]))
    if len(pts) < 2:
        return []

    sessions = []
    cur = None

    def flush():
        nonlocal cur
        if cur and (cur["start_bat"] - cur["min_bat"]) >= min_drop:
            mins = max(1, int(round((cur["active_end"] - cur["start"]).total_seconds() / 60)))
            sessions.append({
                "start": cur["start"],
                "end": cur["active_end"],
                "drop": cur["start_bat"] - cur["min_bat"],
                "minutes": mins,
            })
        cur = None

    for (t1, b1), (t2, b2) in zip(pts, pts[1:]):
        gap_h = (t2 - t1).total_seconds() / 3600
        if gap_h <= 0 or gap_h > max_gap_hours:
            flush()
            continue
        if b2 < b1:
            if cur is None:
                cur = {"start": t1, "active_end": t2, "start_bat": b1, "min_bat": b2}
            else:
                cur["active_end"] = t2
                cur["min_bat"] = min(cur["min_bat"], b2)
        elif cur is not None:
            if b2 >= cur["min_bat"] + 2:
                flush()  # 電量回升（開始充電），結束此段使用
            elif (t2 - cur["active_end"]).total_seconds() > flat_timeout_hours * 3600:
                flush()  # 持平太久，視為已停用
    flush()
    return sessions


def overlap_minutes(start: dt.datetime, end: dt.datetime, win_start: dt.datetime, win_end: dt.datetime) -> int:
    """計算區間 [start, end] 與 [win_start, win_end] 的重疊分鐘數。"""
    s, e = max(start, win_start), min(end, win_end)
    return max(0, int(round((e - s).total_seconds() / 60))) if e > s else 0


def compute_usage(hist, prev_dev, now, is_stale, contact):
    """由電量歷史與上一輪累計紀錄，推算最後使用時間、閒置天數、使用時長與使用天數。"""
    sessions = detect_usage_sessions(hist, min_drop=USE_MIN_DROP)

    local_now = now.astimezone(TPE)
    today_date = local_now.date()
    today_start = dt.datetime.combine(today_date, dt.time(0, 0), tzinfo=TPE).astimezone(UTC)
    seven_days_ago = now - dt.timedelta(days=7)
    usage_cutoff_date = today_date - dt.timedelta(days=USAGE_DAYS - 1)
    week_cutoff_date = today_date - dt.timedelta(days=6)

    # 合併上一輪保留的使用日期（最多保留 USAGE_DAYS 天），確保超過 historyDays 仍可統計月使用天數
    used_dates = set()
    for ds in prev_dev.get("usedDates") or []:
        try:
            d = dt.date.fromisoformat(ds)
            if usage_cutoff_date <= d <= today_date:
                used_dates.add(ds)
        except (ValueError, TypeError):
            pass

    today_min = 0
    recent_7d_min = 0
    latest_session_end = None
    for s in sessions:
        if latest_session_end is None or s["end"] > latest_session_end:
            latest_session_end = s["end"]
        d_start = s["start"].astimezone(TPE).date()
        d_end = s["end"].astimezone(TPE).date()
        for d in (d_start, d_end):
            if usage_cutoff_date <= d <= today_date:
                used_dates.add(d.isoformat())
        today_min += overlap_minutes(s["start"], s["end"], today_start, now)
        recent_7d_min += overlap_minutes(s["start"], s["end"], seven_days_ago, now)

    prev_last_used = parse_time(prev_dev.get("lastUsedAt"))
    candidates = [t for t in (prev_last_used, latest_session_end) if t is not None]
    last_used = max(candidates) if candidates else None

    tracking_since = parse_time(prev_dev.get("usageTrackingSince"))
    if tracking_since is None:
        tracking_since = parse_time(hist[0][0]) if hist else now

    idle_days = None
    if last_used is not None:
        idle_days = max(0, (today_date - last_used.astimezone(TPE).date()).days)

    tracked_days = max(0, (today_date - tracking_since.astimezone(TPE).date()).days)
    contact_idle_days = max(0, (today_date - contact.astimezone(TPE).date()).days) if contact else None

    if idle_days is not None:
        if idle_days < IDLE_DAYS:
            idle_status = "active"
        else:
            idle_status = "idle_offline" if is_stale else "idle_charging"
    else:
        if is_stale and (contact_idle_days is None or contact_idle_days >= IDLE_DAYS):
            idle_status = "idle_offline"
        elif tracked_days >= IDLE_DAYS:
            idle_status = "idle_offline" if is_stale else "idle_charging"
        else:
            idle_status = "unknown"

    sorted_dates = sorted(used_dates)
    used_days_7d = sum(1 for ds in sorted_dates if dt.date.fromisoformat(ds) >= week_cutoff_date)
    return {
        "lastUsedAt": iso(last_used),
        "idleDays": idle_days,
        "idleStatus": idle_status,
        "todayUsageMin": today_min,
        "recentUsageMin7d": recent_7d_min,
        "usedDays7d": used_days_7d,
        "usedDays30d": len(sorted_dates),
        "usedDates": sorted_dates,
        "usageTrackingSince": iso(tracking_since),
    }


def build(devs, prev, now):
    prev_by_id = {str(d["id"]): d for d in prev.get("devices", [])}
    cutoff = now - dt.timedelta(days=HISTORY_DAYS)
    out = []
    for x in devs:
        g, h, ul = x.get("general") or {}, x.get("hardware") or {}, x.get("userAndLocation") or {}
        did = str(x.get("mobileDeviceId"))
        name = g.get("displayName") or ""
        user = ul.get("username") or ""
        cart, cart_label, kind, slot = classify(user, name)
        bat = h.get("batteryLevel")
        rep = parse_time(g.get("lastInventoryUpdateDate"))
        contact = parse_time(g.get("lastContactDate"))

        prev_dev = prev_by_id.get(did, {})
        hist = [list(p) for p in prev_dev.get("history", [])]
        if rep and bat is not None and all(p[0] != iso(rep) for p in hist):
            hist.append([iso(rep), bat])
        # 依時間排好：Jamf 偶爾會把「回報時間」倒回比較舊的一筆，不排序的話最新一筆會算錯
        uniq = {p[0]: p for p in hist if parse_time(p[0]) and parse_time(p[0]) >= cutoff}  # 同一時間只留一筆
        hist = thin_history(sorted(uniq.values(), key=lambda p: parse_time(p[0])))

        flags = []
        night_of = None  # 「半夜沒充飽」是哪一晚（台灣日期），每晚各提醒一次
        age_h = (now - rep).total_seconds() / 3600 if rep else None
        if bat is not None:
            if bat < CRITICAL:
                flags.append("critical")
            elif bat < LOW:
                flags.append("low")
        if age_h is None or age_h > STALE_HOURS:
            flags.append("stale")
        if kind == "student":
            # 半夜（預設 00:00–07:30）回報時電量還不到 80% → 很可能整晚沒充到電
            recent_night = [p for p in hist if is_night(parse_time(p[0]))
                            and (now - parse_time(p[0])).total_seconds() < 20 * 3600]
            # 但之後若已回升到 80% 以上，或半夜之後電量開始往上升（線重新插好、有在充），就不必再追
            if recent_night and recent_night[-1][1] < NIGHT_FULL and hist[-1][1] < NIGHT_FULL \
                    and not charged_since(hist, recent_night[-1][0]):
                flags.append("night")
                night_of = night_date(parse_time(recent_night[-1][0]))
            # 跟「至少 2 小時前」的那次回報比：兩次都低於 50%，而且沒有回升
            # （回報間隔不固定，所以找「至少 2 小時前」的那一筆來比，不只比相鄰兩次）
            if len(hist) >= 2:
                t2, b2 = parse_time(hist[-1][0]), hist[-1][1]
                older = [p for p in hist[:-1] if (t2 - parse_time(p[0])).total_seconds() >= 2 * 3600]
                if older:
                    b1 = older[-1][1]
                    if b1 < LOW and b2 < LOW and b2 <= b1 + 2:
                        flags.append("persist")
        trend = None
        if len(hist) >= 2 and rep and hist[-1][0] == iso(rep):
            trend = hist[-1][1] - hist[-2][1]

        usage = compute_usage(hist, prev_dev, now, "stale" in flags, contact)
        out.append({
            "id": did, "name": name, "user": user, "cart": cart, "cartLabel": cart_label,
            "kind": kind, "slot": slot, "model": h.get("model") or "", "battery": bat,
            "reportedAt": iso(rep), "contactAt": iso(contact), "trend": trend,
            "flags": flags, "nightOf": night_of, "history": hist,
            **usage,
        })
    return out


def summarize(devices):
    s = {"total": len(devices)}
    for f in ("critical", "low", "night", "persist", "stale"):
        s[f] = sum(1 for d in devices if f in d["flags"])
    s["needCheck"] = sum(1 for d in devices if d["kind"] == "student" and "stale" not in d["flags"] and
                         any(f in d["flags"] for f in ("critical", "low", "night", "persist")))
    s["activeToday"] = sum(1 for d in devices if d.get("todayUsageMin", 0) > 0)
    s["active7d"] = sum(1 for d in devices if d.get("usedDays7d", 0) > 0)
    s["idleCharging"] = sum(1 for d in devices if d.get("idleStatus") == "idle_charging")
    s["idleOffline"] = sum(1 for d in devices if d.get("idleStatus") == "idle_offline")
    return s


ALERT_FLAGS = ("critical", "night", "persist")


def alert_tags(d):
    """這台現在要通知的標記；「半夜沒充飽」帶上是哪一晚，例如 night@2026-11-27。"""
    tags = {f for f in d["flags"] if f in ALERT_FLAGS and f != "night"}
    if "night" in d["flags"]:
        tags.add("night@" + (d.get("nightOf") or ""))
    return tags


def notify(devices, prev, now):
    """同一台平板出現「新的」問題標記才推播。

    alerted 記的是每台「已經通知過的標記」，例如 {"123": "critical,night@2026-11-27"}。
    平板每小時回報一次也不會重複通知；某個標記解除後又出現，才會再通知。
    「半夜沒充飽」每晚各算一次：前一晚通知過、隔天半夜還是沒充飽，會再提醒一次。
    """
    hook = os.environ.get("GCHAT_WEBHOOK")
    by_id = {d["id"]: d for d in devices}
    known = {}
    for k, v in prev.get("alerted", {}).items():
        d = by_id.get(k)
        if not d:
            continue
        cur = alert_tags(d)
        if re.match(r"\d{4}-", str(v)):
            # 舊格式（記回報時間）：當作現在的標記都通知過了，避免改版後一次重推；
            # 「連續低電量」是這版才修好的判斷，第一次出現仍要通知
            known[k] = cur - {"persist"}
        else:
            old = set(filter(None, str(v).split(",")))
            if "night" in old:  # 沒有日期的舊寫法：當作這一晚已經通知過
                old = (old - {"night"}) | {t for t in cur if t.startswith("night@")}
            known[k] = old & cur  # 已解除的標記拿掉，之後再出現會再通知
    fresh = []
    for d in devices:
        if (d["kind"] == "student" and d["reportedAt"] and "stale" not in d["flags"]
                and alert_tags(d) - known.get(d["id"], set())):
            fresh.append(d)
    if hook and fresh:
        reason = {"critical": "電量危險", "night": "半夜沒充飽", "persist": "連續低電量"}
        batch = sorted(fresh, key=lambda d: (d["cart"], d["slot"] or 0))[:30]
        lines = [f"🔋 *平板電量警示*（{now.astimezone(TPE):%m/%d %H:%M}）本次列出 {len(batch)} 台需要檢查的平板："]
        for d in batch:
            tags = "、".join(reason[f] for f in d["flags"] if f in reason)
            lines.append(f"• {d['cartLabel']} {d['slot'] or ''} 號（{d['name']}）{d['battery']}%｜{tags}")
        site = os.environ.get("SITE_URL")
        if site:
            lines.append(f"👉 監控後台：{site}")
        try:
            req = urllib.request.Request(hook, method="POST", data=json.dumps({"text": chr(10).join(lines)}).encode(),
                                         headers={"Content-Type": "application/json; charset=UTF-8"})
            urllib.request.urlopen(req, timeout=20).read()
            for d in batch:  # 只記實際列出的平板；其餘留待下一輪推播
                known[d["id"]] = known.get(d["id"], set()) | alert_tags(d)
            log(f"已推播 {len(batch)} 台，另有 {len(fresh) - len(batch)} 台待下次推播")
        except Exception as e:  # 推播失敗不影響後台更新
            log("推播失敗：", type(e).__name__)
    # 只保留還有問題標記的平板，避免紀錄無限長大
    return {k: ",".join(sorted(v)) for k, v in known.items() if v}


def load_previous(path):
    """讀取並檢查上一輪資料；損壞或缺失時停止，避免以空資料覆蓋歷史。"""
    with open(path, encoding="utf-8") as f:
        prev = json.load(f)
    if not isinstance(prev, dict) or not parse_time(prev.get("generatedAt")):
        raise ValueError("上一輪資料缺少有效的產生時間")
    devices, alerted = prev.get("devices"), prev.get("alerted")
    if not isinstance(devices, list) or not isinstance(alerted, dict):
        raise ValueError("上一輪資料缺少裝置清單或通知狀態")
    if any(not isinstance(d, dict) or "id" not in d or not isinstance(d.get("history"), list) for d in devices):
        raise ValueError("上一輪裝置紀錄格式不正確")
    return prev


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prev", default="prev.json")
    ap.add_argument("--out", default="site/data.json")
    ap.add_argument("--config", default=None, help="預設是專案根目錄的 config.json")
    a = ap.parse_args()
    load_config(a.config)
    try:
        prev = load_previous(a.prev)
    except (OSError, ValueError, TypeError) as e:
        raise SystemExit(f"無法使用上一輪資料，為保護紀錄已停止更新：{e}") from e
    now = dt.datetime.now(UTC)
    jamf = Jamf(os.environ["JAMF_URL"])
    try:
        devs = jamf.login_and_fetch()
        last_cmd = parse_time(prev.get("inventoryCommandAt"))
        interval = float(os.environ.get("JAMF_UPDATE_INTERVAL_MIN") or 30)
        if os.environ.get("JAMF_SEND_UPDATE_INVENTORY") == "1":
            # 「請平板回報」照設定的間隔送（預設 30 分鐘；排程每 30 分鐘跑一次，所以每次都會送）；
            # 留 5 分鐘緩衝，避免排程時間些微提早造成整整跳過一輪
            if last_cmd is None or (now - last_cmd).total_seconds() >= (interval - 5) * 60:
                ids = ",".join(str(d["mobileDeviceId"]) for d in devs if (d.get("general") or {}).get("managed"))
                try:
                    jamf.post(f"/JSSResource/mobiledevicecommands/command/UpdateInventory/id/{ids}", raw=True)
                    last_cmd = now
                    log(f"已請 {ids.count(',') + 1} 台平板回報最新電量")
                except urllib.error.HTTPError as e:
                    log("送出更新電量指令失敗：", e.code)
                except Exception as e:
                    log("送出更新電量指令失敗：", type(e).__name__)
            else:
                log(f"距上次請平板回報不到 {interval:.0f} 分鐘，這次略過")
    finally:
        jamf.logout()

    devices = build(devs, prev, now)
    data = {
        "generatedAt": iso(now),
        "school": CFG.get("school", {}),
        "thresholds": {"low": LOW, "critical": CRITICAL, "nightFull": NIGHT_FULL, "staleHours": STALE_HOURS, "softStaleHours": SOFT_STALE_HOURS,
                       "useMinDrop": USE_MIN_DROP, "idleDays": IDLE_DAYS,
                       "nightStart": "%02d:%02d" % NIGHT_START, "nightEnd": "%02d:%02d" % NIGHT_END},
        "carts": [label for _, label, _ in CARTS] + [OTHER],
        # 詳情窗「到 Jamf 排查」按鈕用：只放主機網址（登入仍需網管自己輸入帳密），不放任何帳密
        "jamfUrl": (CFG.get("jamfConsoleUrl") or os.environ.get("JAMF_URL") or "").rstrip("/"),
        "summary": summarize(devices),
        "devices": devices,
        "alerted": notify(devices, prev, now),
        "inventoryCommandAt": iso(last_cmd),
    }
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    log("完成：", json.dumps(data["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
