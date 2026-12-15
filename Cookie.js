/*
 * 微信读书 Cookie 捕获 — Quantumult X 专用
 * Version: 2026-12-15.qx1
 * Based on TomCatXue / SXIE-ai weread_cookie.js.
 * 仅本地捕获，不发起网络请求、不修改请求/响应、不上传凭据。
 * 保存键仍为 weread_auth_v2，保持原字段结构；单账号（新账号覆盖旧账号）。
 * 配置见 weread_cookie.qx.conf。login 必须同时配置请求体及响应体捕获。
 * QX 的 body 重写不会对空 body 执行；普通 API 使用 request-header。
 * accessToken 仅沿用旧版作为 Web 票据的候选值，真实 H5 Cookie 优先；
 * 这不是对微信读书服务端票据等价性的保证。
 */
(function () {
    "use strict";
    var AUTH_KEY = "weread_auth_v2";
    var NOTICE_KEY = "weread_qx_capture_notice";
    var NOTICE_GAP = 10000;

    function log(message) { console.log("[WeRead QX] " + message); }
    function text(value) {
        if (typeof value === "string") return value.trim();
        if (typeof value === "number" && isFinite(value)) return String(value);
        return "";
    }
    function header(headers, name) {
        var keys = Object.keys(headers || {});
        for (var i = 0; i < keys.length; i++) {
            if (keys[i].toLowerCase() === name) return text(headers[keys[i]]);
        }
        return "";
    }
    function unescapeValue(value) {
        try { return decodeURIComponent(value); } catch (_) { return value; }
    }
    function cookies(raw) {
        var result = Object.create(null);
        raw.split(";").forEach(function (pair) {
            var index = pair.indexOf("=");
            if (index < 1) return;
            var key = unescapeValue(pair.slice(0, index).trim());
            var value = unescapeValue(pair.slice(index + 1).trim());
            if (key === "wr_vid" || key === "wr_skey") result[key] = value;
        });
        return result;
    }
    // 不依赖 Node Buffer / $base64 / atob；QX 原生 JS 即可运行。
    function base64Decode(raw) {
        var value = raw.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
        if (!value || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 === 1) return "";
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var bits = 0, count = 0, encoded = "";
        for (var i = 0; i < value.length; i++) {
            if (value.charAt(i) === "=") break;
            bits = (bits << 6) | alphabet.indexOf(value.charAt(i));
            count += 6;
            if (count >= 8) {
                count -= 8;
                var byte = (bits >> count) & 255;
                encoded += "%" + ("0" + byte.toString(16)).slice(-2);
            }
        }
        try { return decodeURIComponent(encoded); } catch (_) { return ""; }
    }
    function objectJSON(raw) {
        try {
            var value = JSON.parse(raw);
            return value && typeof value === "object" && !Array.isArray(value) ? value : null;
        } catch (_) { return null; }
    }
    function decodeBody(body) {
        if (typeof body !== "string" || !body) return null;
        return objectJSON(body) || objectJSON(base64Decode(body));
    }
    function readAuth() {
        var raw = $prefs.valueForKey(AUTH_KEY);
        if (!raw) return {};
        var value = objectJSON(raw);
        if (!value) {
            // 不自动覆盖损坏的记录，避免静默丢失现有凭据。
            throw new Error("INVALID_LOCAL_AUTH");
        }
        return value;
    }
    function apply(target, patch) {
        Object.keys(patch).forEach(function (key) {
            var value = text(patch[key]);
            if (value && key !== "__proto__" && key !== "constructor" && key !== "prototype") target[key] = value;
        });
    }
    function account(auth, vid) {
        if (!vid) return auth;
        var oldVid = text(auth.vid) || text(auth.wrVid);
        if (oldVid && oldVid !== vid) {
            log("检测到账号切换，旧账号凭据不与新账号混用。");
            return {};
        }
        // 已有不一致的旧记录：清除另一账号的 Web 票据。
        if (auth.wrVid && text(auth.wrVid) !== vid) {
            delete auth.wrVid;
            delete auth.wrSkey;
            delete auth.flipUa;
            delete auth.flipTime;
        }
        return auth;
    }
    function status(auth) {
        var app = Boolean(auth.vid && auth.skey);
        var refresh = Boolean(auth.refreshToken && auth.deviceId);
        var web = Boolean(auth.wrVid && auth.wrSkey);
        return "App凭据：" + (app ? "已记录" : "待补齐") +
            "\n换票字段：" + (refresh ? "已记录" : "待补齐") +
            "\nWeb票据：" + (web ? "已记录（有效性待任务验证）" : "待补齐") +
            "\n存储键：" + AUTH_KEY;
    }
    function save(auth, before, source, stamp) {
        if (JSON.stringify(auth) === before) return;
        auth[stamp] = Date.now();
        if (!$prefs.setValueForKey(JSON.stringify(auth), AUTH_KEY)) {
            log("本地写入失败，未报告捕获成功。");
            return;
        }
        log(source + "凭据已保存（不输出凭据内容）。");
        var now = Date.now();
        var last = Number($prefs.valueForKey(NOTICE_KEY) || 0);
        if (last > 0 && now >= last && now - last < NOTICE_GAP) return;
        var complete = Boolean(auth.vid && auth.skey && auth.refreshToken && auth.deviceId && auth.wrVid && auth.wrSkey);
        $notify("微信读书 · 凭据捕获", complete ? "所需字段已记录，待任务验证" : "已保存部分凭据，可继续补齐", status(auth));
        $prefs.setValueForKey(String(now), NOTICE_KEY);
    }

    try {
        if (typeof $request === "undefined" || !$request || typeof $request.url !== "string") return;
        var req = $request;
        // 严格核对主机名，避免子串误匹配其他站点或 URL 参数。
        var match = /^https:\/\/(i\.weread\.qq\.com|weread\.qq\.com)(?::443)?(\/[^?#]*)?(?:[?#]|$)/i.exec(req.url);
        if (!match) return;
        var host = match[1].toLowerCase();
        var path = match[2] || "/";
        var isResponse = typeof $response !== "undefined" && $response;
        var isLogin = host === "i.weread.qq.com" && /^\/login\/?$/.test(path);
        // 响应脚本只读取 login 响应，不误把响应头当请求凭据。
        if (isResponse && !isLogin) return;
        var headers = req.headers || {};
        var auth = readAuth();
        var before = JSON.stringify(auth);
        var ua = header(headers, "user-agent");
        var deviceId = header(headers, "deviceid");
        if (!deviceId) {
            var query = /[?&]device_?id=([^&#]+)/i.exec(req.url);
            if (query) deviceId = unescapeValue(query[1]);
        }
        if (isLogin) {
            var requestData = decodeBody(req.body);
            if (isResponse) {
                var code = Number($response.statusCode);
                if (!(code >= 200 && code < 300)) return;
                var responseData = decodeBody($response.body);
                if (!responseData || !text(responseData.vid) || !text(responseData.skey)) return;
                var loginVid = text(responseData.vid);
                auth = account(auth, loginVid);
                // 响应阶段若能读取本次请求体，才补入同次请求的换票字段。
                if (requestData) apply(auth, {
                    deviceId: requestData.deviceId, refreshToken: requestData.refreshToken,
                    deviceName: requestData.deviceName
                });
                apply(auth, {
                    vid: loginVid, skey: responseData.skey,
                    accessToken: responseData.accessToken, refreshToken: responseData.refreshToken,
                    openId: responseData.openId, deviceId: deviceId, ua: ua,
                    basever: header(headers, "basever"), channelid: header(headers, "channelid")
                });
                // 有实际 H5 Cookie 时不以候选 accessToken 覆盖；缺失也不清空旧值。
                if ((!auth.wrSkey || !auth.flipTime) && text(responseData.accessToken)) {
                    auth.wrVid = loginVid;
                    auth.wrSkey = text(responseData.accessToken);
                }
            } else {
                auth = account(auth, header(headers, "vid"));
                apply(auth, {
                    vid: header(headers, "vid"), skey: header(headers, "skey"),
                    deviceId: deviceId, ua: ua,
                    basever: header(headers, "basever"), channelid: header(headers, "channelid")
                });
                if (requestData) apply(auth, {
                    deviceId: requestData.deviceId, refreshToken: requestData.refreshToken,
                    deviceName: requestData.deviceName
                });
            }
            save(auth, before, "登录接口", "authTime");
            return;
        }
        if (host === "weread.qq.com" && /^\/flip-card-game(?:\/|$)/.test(path)) {
            var web = cookies(header(headers, "cookie"));
            if (!web.wr_vid || !web.wr_skey) return;
            auth = account(auth, web.wr_vid);
            apply(auth, { vid: web.wr_vid, wrVid: web.wr_vid, wrSkey: web.wr_skey, flipUa: ua });
            save(auth, before, "翻牌页面", "flipTime");
            return;
        }
        if (host !== "i.weread.qq.com") return;
        var vid = header(headers, "vid");
        var skey = header(headers, "skey");
        if (!vid || !skey) return;
        auth = account(auth, vid);
        apply(auth, {
            vid: vid, skey: skey, deviceId: deviceId, ua: ua,
            basever: header(headers, "basever"), channelid: header(headers, "channelid")
        });
        var free = /^\/(?:free\/library\/list|checkfreequalify)\/?$/.test(path);
        save(auth, before, free ? "免费图书馆" : "App接口", free ? "freeTime" : "authTime");
    } catch (_) {
        // 错误对象/原始 body 可能携带认证信息，固定文案而不回显。
        log("捕获未完成：请检查本地记录与配置；原始请求继续放行，未输出敏感数据。");
    } finally {
        // 无论无匹配、解析失败、存储异常，都只调用一次；不修改网络内容。
        $done({});
    }
})();
