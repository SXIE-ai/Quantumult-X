/*
#!name=微信读书·Cookie捕获
#!desc=捕获微信读书 App 与网页端凭据（vid/skey/refreshToken/deviceId/wr_vid/wr_skey），配合 wxds.js 实现每日自动领奖
#!author=TomCatXue (adapted for Quantumult X)
#!icon=https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/main/icons/weread.png
*/

const AUTH_KEY = "weread_auth_v2";
const $ = new Env("WeRead · Cookie捕获");

function getHeader(headers, name) {
    let target = String(name).toLowerCase();
    for (let k in (headers || {})) {
        if (String(k).toLowerCase() === target) return headers[k];
    }
    return "";
}

function getStoredAuth() {
    let raw = $persistentStore.read(AUTH_KEY);
    if (!raw) return {};
    try { return JSON.parse(raw); } catch (e) { return {}; }
}

function saveAuthAndNotify(auth, tag, title, defaultSub, detailLines) {
    $persistentStore.write(JSON.stringify(auth), AUTH_KEY);

    if (!isFullWeReadAuth(auth)) {
        $log("[WeRead] 凭据尚未抓全，已本地保存，等待补齐...");
        return;
    }
    saveAndSyncFullAuth(auth, tag, title, defaultSub, detailLines);
}

function isFullWeReadAuth(auth) {
    return Boolean(auth && auth.refreshToken && auth.deviceId && auth.wrVid && auth.wrSkey);
}

function saveAndSyncFullAuth(auth, tag, title, defaultSub, detailLines) {
    $persistentStore.write(JSON.stringify(auth), AUTH_KEY);

    const payload = Object.assign({}, auth || {});
    const preferCoin = String($persistentStore.read("prefer_coin") || "2").trim();
    if (preferCoin) payload.prefer_coin = preferCoin;

    const hasApp = Boolean(auth.refreshToken && auth.deviceId);
    const hasWeb = Boolean(auth.wrVid && auth.wrSkey);
    let integrity = "";
    if (hasApp && hasWeb) integrity = "满血凭据 (已激活脱机换票与全功能任务)";
    else if (hasApp) integrity = "App基础凭据 (建议打开「翻牌」页面补齐Web票据)";
    else if (hasWeb) integrity = "Web基础凭据 (建议打开App「我」页面激活脱机换票)";
    else integrity = "部分就绪";

    let sub = defaultSub;
    let lines = [].concat(detailLines || []);
    lines.push("• 凭据状态: " + integrity);
    sub = "🎉 微信读书凭据已捕获";
    lines.push("• 存储键: " + AUTH_KEY);
    notifyOnce(tag, title, sub, lines.join("\n"));
    $log("[WeRead] " + sub);
}

// 10 秒去重：同一页面并发请求只提示一次
const NOTIFY_GAP_MS = 10 * 1000;
function notifyOnce(tag, title, sub, body) {
    let key = "weread_notify_" + tag;
    let last = Number($persistentStore.read(key) || 0);
    if (Date.now() - last < NOTIFY_GAP_MS) return false;
    $persistentStore.write(String(Date.now()), key);
    $notification.post(title, sub, body);
    return true;
}

function decodeBody(str) {
    if (!str) return null;
    try { return JSON.parse(str); } catch (e) { }
    try {
        if (typeof $base64 !== "undefined") return JSON.parse($base64.decode(str));
        if (typeof Buffer !== "undefined") return JSON.parse(Buffer.from(str, "base64").toString("utf-8"));
    } catch (e) { }
    return null;
}

function parseCookieStr(cookieStr) {
    let c = {};
    if (!cookieStr) return c;
    cookieStr.split(";").forEach(pair => {
        let eq = pair.indexOf("=");
        if (eq > 0) {
            let k = decodeURIComponent(pair.slice(0, eq).trim());
            let v = decodeURIComponent(pair.slice(eq + 1).trim());
            c[k] = v;
        }
    });
    return c;
}

(function main() {
    let url = "";
    if (typeof $request !== "undefined" && $request.url) url = $request.url;
    else if (typeof $response !== "undefined" && $response.url) url = $response.url;

    // 仅处理微信读书域名
    if (!url || url.indexOf("weread.qq.com") === -1) { $done({}); return; }

    let headers = (typeof $request !== "undefined" && $request.headers) ? $request.headers : ((typeof $response !== "undefined" && $response.headers) ? $response.headers : {});
    let existing = getStoredAuth();
    let updated = false;

    // ============================================================
    // 1. 翻牌游戏页面 -> 捕获 wr_vid, wr_skey
    // ============================================================
    if (url.indexOf("://weread.qq.com/flip-card-game") !== -1) {
        let cookie = getHeader(headers, "cookie") || "";
        if (cookie) {
            let c = parseCookieStr(cookie);
            if (c.wr_vid && c.wr_skey) {
                let changed = (existing.wrVid !== c.wr_vid || existing.wrSkey !== c.wr_skey);
                if (changed) {
                    existing.wrVid = c.wr_vid;
                    existing.wrSkey = c.wr_skey;
                    if (!existing.vid) existing.vid = c.wr_vid;
                    existing.flipUa = headers["user-agent"] || headers["User-Agent"] || existing.flipUa || "";
                    existing.flipTime = Date.now();
                    saveAuthAndNotify(existing, "flip", "微信读书 · 翻牌游戏", "✅ 翻牌 Cookie 获取成功", [
                        "• wr_vid: " + c.wr_vid,
                        "• wr_skey: " + c.wr_skey.slice(0, 8) + "..."
                    ]);
                } else {
                    notifyOnce("flip", "微信读书 · 翻牌游戏", "✅ 翻牌 Cookie 有效 (未变化)",
                        "• wr_vid: " + c.wr_vid + "\n• wr_skey: " + c.wr_skey.slice(0, 8) + "...");
                }
            }
        }
        $done({}); return;
    }

    // ============================================================
    // 2. App 登录接口 -> 核心：捕获 refreshToken + deviceId + vid + skey + accessToken
    // ============================================================
    if (url.indexOf("/login") !== -1) {
        // 请求阶段：提取 deviceId、refreshToken
        if (typeof $request !== "undefined" && $request.body) {
            let reqData = decodeBody($request.body);
            if (reqData) {
                if (reqData.deviceId && existing.deviceId !== reqData.deviceId) {
                    existing.deviceId = reqData.deviceId; updated = true;
                }
                if (reqData.refreshToken && existing.refreshToken !== reqData.refreshToken) {
                    existing.refreshToken = reqData.refreshToken; updated = true;
                }
                if (reqData.deviceName) existing.deviceName = reqData.deviceName;
            }
        }

        // 响应阶段：提取 vid、skey、accessToken、refreshToken、openId
        if (typeof $response !== "undefined" && $response.body) {
            let respData = decodeBody($response.body);
            if (respData && respData.vid && respData.skey) {
                existing.vid = String(respData.vid);
                existing.skey = respData.skey;
                existing.accessToken = respData.accessToken;
                // 关键：accessToken 即为 H5 翻牌的 wr_skey
                existing.wrSkey = respData.accessToken;
                existing.wrVid = String(respData.vid);
                if (respData.refreshToken) existing.refreshToken = respData.refreshToken;
                if (respData.openId) existing.openId = respData.openId;
                existing.authTime = Date.now();
                updated = true;
            }
        }

        if (updated) {
            let hasToken = Boolean(existing.refreshToken && existing.deviceId);
            let sub = hasToken ? "✅ 登录凭证获取成功 (已激活脱机换票)" : "✅ 登录凭证已记录";
            let lines = [
                "• 账号 vid: " + (existing.vid || "已记录"),
                "• 换票凭证: " + (hasToken ? "已激活 (含 refreshToken)" : "待补全")
            ];
            saveAuthAndNotify(existing, "login", "微信读书 · App端", sub, lines);
        }
        $done({}); return;
    }

    // ============================================================
    // 3. 免费图书馆 / 领书资格 -> 捕获 vid/skey/basever/channelid/UA
    // ============================================================
    if (url.indexOf("/free/library/list") !== -1 || url.indexOf("/checkfreequalify") !== -1) {
        let vid = getHeader(headers, "vid");
        let skey = getHeader(headers, "skey");
        let basever = "", channelid = "", ua = "";
        for (let k in headers) {
            let lk = k.toLowerCase();
            if (lk === "basever") basever = headers[k];
            if (lk === "channelid") channelid = headers[k];
            if (lk === "user-agent") ua = headers[k];
        }
        let changed = (vid && existing.vid !== String(vid)) || (skey && existing.skey !== skey)
            || (basever && existing.basever !== basever) || (channelid && existing.channelid !== channelid)
            || (ua && existing.ua !== ua);
        if (changed) {
            if (vid) existing.vid = String(vid);
            if (skey) existing.skey = skey;
            if (basever) existing.basever = basever;
            if (channelid) existing.channelid = channelid;
            if (ua) existing.ua = ua;
            existing.freeTime = Date.now();
            saveAuthAndNotify(existing, "free", "微信读书 · 免费图书馆", "✅ 凭据已更新", [
                "• vid: " + (vid || existing.vid || "已记录"),
                "• skey: " + (skey ? skey.slice(0, 8) + "..." : "已记录")
            ]);
        } else if (vid || skey) {
            notifyOnce("free", "微信读书 · 免费图书馆", "✅ 凭据有效 (未变化)",
                "• vid: " + (vid || existing.vid || "已记录") + "\n• skey: " + (skey ? skey.slice(0, 8) + "..." : "已记录"));
        }
        $done({}); return;
    }

    // ============================================================
    // 4. 常规 App API (user/profile, pay/balance, mobileSync 等) -> 捕获 vid/skey/deviceId/UA
    // ============================================================
    let vid = getHeader(headers, "vid");
    let skey = getHeader(headers, "skey");

    if (vid && skey) {
        let basever = "", channelid = "", ua = "", deviceId = "";
        for (let k in headers) {
            let lk = k.toLowerCase();
            if (lk === "basever") basever = headers[k];
            if (lk === "channelid") channelid = headers[k];
            if (lk === "user-agent") ua = headers[k];
            if (lk === "deviceid") deviceId = headers[k];
        }

        // 尝试从 URL 参数捕获 device_id
        if (!deviceId) {
            let m = url.match(/[?&]device_?id=([a-zA-Z0-9_-]+)/i);
            if (m) deviceId = m[1];
        }

        let changed = (existing.vid !== String(vid) || existing.skey !== skey
            || (basever && existing.basever !== basever) || (channelid && existing.channelid !== channelid)
            || (ua && existing.ua !== ua) || (deviceId && existing.deviceId !== deviceId));

        if (changed) {
            existing.vid = String(vid);
            existing.skey = skey;
            if (basever) existing.basever = basever;
            if (channelid) existing.channelid = channelid;
            if (ua) existing.ua = ua;
            if (deviceId) existing.deviceId = deviceId;
            existing.authTime = Date.now();
            saveAuthAndNotify(existing, "app", "微信读书 · App端", "✅ App 凭据已更新", [
                "• vid: " + vid,
                "• skey: " + skey.slice(0, 4) + "****"
            ]);
        } else {
            notifyOnce("app", "微信读书 · App端", "✅ App 凭据有效 (未变化)",
                "• vid: " + vid + "\n• skey: " + skey.slice(0, 4) + "****");
        }
    } else if (url.indexOf("i.weread.qq.com") !== -1) {
        $log("[WeRead] 本次请求未携带 vid/skey，未更新凭据: " + url.split("?")[0]);
    }

    $done({});
})();

function Env(name) {
    this.name = name;
    this.getdata = function (k) { return $persistentStore.read(k); };
    this.setdata = function (v, k) { return $persistentStore.write(v, k); };
    this.msg = function (t, s, b) { $notification.post(t, s, b); };
    this.log = function (msg) { console.log(msg); };
}