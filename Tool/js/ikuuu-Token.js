/**
 * iKuuu Cookie 抓取（Loon / Quantumult X 双平台）
 *
 * 作者：Yjwj205 / Minis
 * 主页：https://github.com/Yjwj205
 * 仓库：https://github.com/Yjwj205/loon-modules
 *
 * 作用：已登录状态下打开 ikuuu.org 时，把请求头里的 Cookie 存进本地存储，
 *      供 ikuuu.js 定时签到使用。
 *
 * ---- Quantumult X 配置 ----
 * [rewrite_local]
 * ^https?:\/\/(ikuuu\.(?:org|top|pw))\/ url script-request-header https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/ikuuu-Token.js
 *
 * [mitm]
 * hostname = ikuuu.org, ikuuu.top, ikuuu.pw
 *
 * ---- Loon 配置 ----
 * [Script]
 * http-request ^https?:\/\/ikuuu\.org\/ script-path=ikuuu-Token.js
 * [Mitm]
 * hostname = ikuuu.org
 *
 * ---- 参数 ----
 *   notify   抓取成功后是否发通知，默认 true
 *   capture  是否抓取，传 false / 0 / off / no 可全局关闭
 *
 * 运行时开关：ikuuu_capture_switch（on / off）
 *   在 QX 里可通过脚本或编辑器写入存储来临时关闭，无需改配置。
 *
 * 注意：
 *   - 只有登录后才会出现的会话 Cookie（auth / uid+key / session 等）才会保存，
 *     游客 Cookie（如 __cf_bm）不会覆盖已保存的值；
 *   - 需要开启 MitM 且已安装并信任 CA 证书，否则脚本不会执行；
 *   - 脚本只读 Cookie、不修改请求，最后 $done({}) 原样放行。
 */
(function () {
  "use strict";

  var COOKIE_KEY = "ikuuu_org_cookie";
  // 登录后才会出现的会话 Cookie：v2board 用 auth，兼容 uid+key / session / remember
  var LOGIN_COOKIE = /(?:^|;\s*)(?:auth|uid|key|session|remember_[^=;]*)=[^;]/i;

  /* ---------- 统一日志（与 ikuuu.js 保持一致的分级格式） ---------- */

  var LOG_ICON = { ok: "🟢", fail: "🔴", retry: "🟡", info: "🔵", debug: "⚪" };

  function pad2n(n) { return n < 10 ? "0" + n : String(n); }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2n(d.getMonth() + 1) + "-" + pad2n(d.getDate()) +
      " " + pad2n(d.getHours()) + ":" + pad2n(d.getMinutes()) + ":" + pad2n(d.getSeconds());
  }

  function log(level, tag, msg, data) {
    var line = "[" + stamp() + "] " + (LOG_ICON[level] || "⚪") + " [" + tag + "] " + msg;
    if (data !== undefined && data !== null) {
      try {
        line += " " + JSON.stringify(data);
      } catch (e) {
        line += " " + String(data);
      }
    }
    console.log(line);
  }

  /** Cookie 脱敏：所有值替换为 ***，日志里绝不出现明文凭证 */
  function maskCookie(str) {
    return String(str || "").split(";").map(function (part) {
      var p = part.trim();
      if (!p) return "";
      var idx = p.indexOf("=");
      return idx > 0 ? p.slice(0, idx) + "=***" : p;
    }).filter(Boolean).join("; ");
  }

  /* ---------- 平台适配层 ---------- */

  // Quantumult X：$environment.params（JSON 字符串），兼容 Loon 的 $argument
  var args = {};
  try {
    if (typeof $environment !== "undefined" && $environment && $environment.params) {
      args = (typeof $environment.params === "string")
        ? JSON.parse($environment.params) : $environment.params;
    } else if (typeof $argument !== "undefined" && $argument && typeof $argument === "object") {
      args = $argument;
    }
  } catch (e) {
    log("debug", "参数", "解析失败（用默认值）", { error: String(e) });
  }

  // Quantumult X 用 $prefs，Loon 用 $persistentStore
  function storeRead(key) {
    try {
      if (typeof $prefs !== "undefined" && $prefs && $prefs.valueForKey) {
        return $prefs.valueForKey(key);
      }
      if (typeof $persistentStore !== "undefined" && $persistentStore) {
        return $persistentStore.read(key);
      }
    } catch (e) {
      log("fail", "存储", "读取失败", { error: String(e) });
    }
    return "";
  }

  function storeWrite(value, key) {
    try {
      if (typeof $prefs !== "undefined" && $prefs && $prefs.setValueForKey) {
        return $prefs.setValueForKey(value, key);
      }
      if (typeof $persistentStore !== "undefined" && $persistentStore) {
        return $persistentStore.write(value, key);
      }
    } catch (e) {
      log("fail", "存储", "写入失败", { error: String(e) });
    }
    return false;
  }

  // Quantumult X 用 $notify，Loon 用 $notification.post
  function pushNotify(title, subtitle, body) {
    try {
      if (typeof $notify === "function") {
        $notify(title, subtitle, body);
      } else if (typeof $notification !== "undefined" && $notification && $notification.post) {
        $notification.post(title, subtitle, body);
      }
    } catch (e) {
      log("fail", "通知", "发送失败", { error: String(e) });
    }
  }

  /** 放行请求：QX 与 Loon 都支持 $done({})，无参或空对象表示原样放行 */
  function pass() {
    try {
      if (typeof $done === "function") $done({});
    } catch (e) {}
  }

  var notifyEnabled = args.notify !== false;

  /* ---------- 抓取开关 ---------- */

  var CAPTURE_KEY = "ikuuu_capture_switch";

  function moduleCaptureEnabled() {
    var v = args.capture;
    if (typeof v === "string") {
      v = v.trim().toLowerCase();
      return !(v === "false" || v === "0" || v === "off" || v === "no");
    }
    return v !== false;
  }

  function captureEnabled() {
    var runtime = String(storeRead(CAPTURE_KEY) || "").trim().toLowerCase();
    if (runtime === "on" || runtime === "true" || runtime === "1") return true;
    if (runtime === "off" || runtime === "false" || runtime === "0") return false;
    return moduleCaptureEnabled();
  }

  if (!captureEnabled()) {
    log("info", "MAIN", "抓取开关已关闭（模块参数或运行时开关），跳过");
    return pass();
  }

  function notify(subtitle, content) {
    if (!notifyEnabled) return;
    pushNotify("iKuuu Cookie 抓取", subtitle, content);
  }

  /** Cookie 里的 expire_in（Unix 秒）→ "7 天" 这种可读值；抓取发生在登录后不久，就是站点给的真实 TTL */
  function expireLeft(cookie) {
    var m = String(cookie || "").match(/expire_in=(\d{9,})/);
    if (!m) return "";
    var left = Number(m[1]) * 1000 - Date.now();
    if (!isFinite(left)) return "";
    if (left <= 0) return "已过期";
    if (left >= 86400000) return (Math.round(left / 86400000 * 10) / 10) + " 天";
    if (left >= 3600000) return Math.round(left / 3600000) + " 小时";
    return Math.max(1, Math.round(left / 60000)) + " 分钟";
  }

  /** 从请求头里取 Cookie（大小写不敏感） */
  function findCookie(headers) {
    if (!headers) return "";
    for (var key in headers) {
      if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
      if (key && key.toLowerCase() === "cookie" && headers[key]) {
        return String(headers[key]);
      }
    }
    return "";
  }

  /* ---------- 主流程 ---------- */

  var url = "";
  var cookie = "";
  try {
    if (typeof $request !== "undefined" && $request) {
      url = String($request.url || "");
      cookie = findCookie($request.headers).trim();
    }
  } catch (e) {
    log("fail", "MAIN", "读取请求头失败", { error: String(e) });
  }

  log("debug", "MAIN", "捕获请求", {
    url: url.replace(/([?&](?:token|key|pass|password)=)[^&]*/gi, "$1***"),
    cookie: cookie ? maskCookie(cookie) : "(无)"
  });

  if (!cookie) {
    log("info", "MAIN", "本次请求没有 Cookie，跳过");
    return pass();
  }

  if (!LOGIN_COOKIE.test(cookie)) {
    log("info", "MAIN", "当前是未登录状态，忽略本次 Cookie");
    return pass();
  }

  var existing = String(storeRead(COOKIE_KEY) || "");

  if (existing === cookie) {
    log("debug", "MAIN", "Cookie 没有变化，跳过写入");
    return pass();
  }

  var saved = storeWrite(cookie, COOKIE_KEY);
  var left = expireLeft(cookie);

  if (saved) {
    log("ok", "MAIN", "已保存登录 Cookie", {
      size: cookie.length + "B",
      expireLeft: left || "未知",
      fields: maskCookie(cookie)
    });
    notify("已获取登录 Cookie",
      (left ? "剩余有效：" + left + "\n" : "") +
      "签到脚本会使用这份 Cookie，无需再手动填写。");
  } else {
    log("fail", "MAIN", "写入本地存储失败");
    notify("Cookie 保存失败", "写入本地存储失败，请检查 Quantumult X 的存储权限后重试。");
  }

  pass();
})();
