/**
 * iKuuu 自动签到（Loon / Quantumult X 双平台）
 *
 * 作者：Yjwj205 / Minis
 * 主页：https://github.com/Yjwj205
 * 仓库：https://github.com/Yjwj205/loon-modules
 *
 * 运行环境说明
 *   Loon：插件 [Script] 行 + [Argument] 传参，$httpClient / $persistentStore / $notification
 *   Quantumult X：[task_local] 定时任务，参数写在 task 行末尾 argument={...}
 *     - 存储：$prefs.valueForKey / setValueForKey
 *     - 通知：$notify(title, subtitle, body)
 *     - 请求：$task.fetch（不支持 timeout / insecure / node，requestNode 在 QX 下失效）
 *     - 参数：$environment.params（JSON 字符串）
 *   脚本内部已做运行时分支，同一份文件两边都能直接用。
 *
 * Quantumult X 任务行示例：
 *   0 30 8 * * * https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/ikuuu.js, tag=iKuuu签到, enabled=true, argument={"parallel":true,"notify":true}
 *
 * 参数（插件 [Argument] / QX argument 传入的对象）：
 *   cookie       可选，手动填写的 Cookie；留空则用 ikuuu-cookie.js 自动抓取的值
 *   notify       可选，是否发系统通知，默认 true
 *   requestNode  可选，节点名 / 策略组名 / DIRECT；留空跟随规则（仅 Loon 有效）
 *   parallel     可选，true 时先读完流量页再签到（页面必然早于签到落库生成，
 *                「页面读数 + 签到赠送」的加法才有依据）；默认签到后再读，报官网口径
 *   expireInfo   可选，通知里是否显示 CK 剩余天数，默认 true
 *
 * 域名容灾：ikuuu.org → ikuuu.top → ikuuu.pw 依次尝试，第一个成功即停。
 *   注意三个域名共用同一份 Cookie，Cookie 失效时会一起失效（fatal 直接终止，不再空转）。
 *
 * 日志分级（QX / Loon 日志面板直接可读）：
 *   🟢 ok      成功        🔴 fail    失败
 *   🟡 retry   重试/告警    🔵 info    流程
 *   ⚪ debug   请求响应细节（含脱敏请求头、状态码、body 头部 300 字）
 *   Cookie 在日志里一律脱敏为 `key=***`，不会明文输出。
 *
 * 流程：POST {域名}/user/checkin → 解析 {ret, msg} → 再 GET /user 读剩余流量
 * 先读模式：先 GET /user 拿到页面读数 → 再 POST 签到 → 剩余流量 = 页面读数 + 签到赠送（≈）
 * 日志里分段打点（签到返回 / 流量页 / 解码 / 总耗时），方便判断耗时花在哪一段。
 * 通知内容只保留：服务器 msg + 剩余流量（不加时间、不报今日已用）
 * 请求失败（含偶发证书错误）自动重试，最多 3 次。
 * Cookie 里带 expire_in（Unix 秒），剩余 ≤ 2 天时单独提醒一次（每张票每天最多一次）。
 */
(function () {
  "use strict";

  var HOST = "https://ikuuu.org";
  // 双域名容灾：按顺序尝试，第一个成功即停（共用同一份 Cookie，Cookie 失效时一起失效）
  var DOMAINS = [HOST, "https://ikuuu.top", "https://ikuuu.pw"];
  var COOKIE_KEY = "ikuuu_org_cookie";
  var EXPIRE_WARN_KEY = "ikuuu_expire_warn";
  var EXPIRE_WARN_DAYS = 2;
  var MAX_ATTEMPTS = 3;
  // 版本 + 总耗时：Loon 日志只给一行结果，这个用来量「签到」和「读流量」各占多少
  var VERSION = "2026-12-09 详细日志版";
  var T0 = Date.now();
  var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) " +
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

  /* ---------- 统一日志（emoji 分级，QX 日志面板可直接看） ---------- */

  var LOG_ICON = { ok: "🟢", fail: "🔴", retry: "🟡", info: "🔵", debug: "⚪" };

  function pad2n(n) { return n < 10 ? "0" + n : String(n); }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2n(d.getMonth() + 1) + "-" + pad2n(d.getDate()) +
      " " + pad2n(d.getHours()) + ":" + pad2n(d.getMinutes()) + ":" + pad2n(d.getSeconds());
  }

  /**
   * 统一定长日志：`[时间] 🟢 [TAG] 消息 {数据}`
   * 数据对象会被安全序列化（避免循环引用导致整个日志报错）。
   */
  function log(level, tag, msg, data) {
    var icon = LOG_ICON[level] || "⚪";
    var line = "[" + stamp() + "] " + icon + " [" + tag + "] " + msg;
    if (data !== undefined && data !== null) {
      try {
        line += " " + JSON.stringify(data);
      } catch (e) {
        line += " " + String(data);
      }
    }
    console.log(line);
  }

  /** Cookie 脱敏：只保留键名，值一律 *** */
  function maskCookie(str) {
    return String(str || "").split(";").map(function (part) {
      var p = part.trim();
      if (!p) return "";
      var idx = p.indexOf("=");
      return idx > 0 ? p.slice(0, idx) + "=***" : p;
    }).filter(Boolean).join("; ");
  }

  /** 请求头脱敏后用于日志 */
  function maskHeaders(h) {
    var out = {};
    for (var k in h) {
      if (!Object.prototype.hasOwnProperty.call(h, k)) continue;
      out[k] = (k.toLowerCase() === "cookie") ? maskCookie(h[k]) : h[k];
    }
    return out;
  }

  // Quantumult X：定时任务参数走 $environment.params（JSON 字符串），兼容 Loon 的 $argument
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
  var manualCookie = (args.cookie === null || args.cookie === undefined)
    ? "" : String(args.cookie);
  var notifyEnabled = args.notify !== false;
  var expireInfo = args.expireInfo !== false;
  var requestNode = (args.requestNode === null || args.requestNode === undefined)
    ? "" : String(args.requestNode).trim();
  // 先读流量再签到：流量页读到了才发签到，这样页面一定早于签到落库，
  // 用签到返回的赠送量做加法才站得住（旧版两个请求并行，页面可能已经含了赠送）
  var parallel = args.parallel === true ||
    String(args.parallel === null || args.parallel === undefined ? "" : args.parallel) === "true";

  // 允许直接粘贴 "Cookie: xxx" 或换行粘贴
  manualCookie = manualCookie
    .replace(/^\s*cookie\s*:\s*/i, "")
    .replace(/[\r\n]+/g, " ")
    .trim();

  // Quantumult X 用 $prefs 代替 Loon 的 $persistentStore
  var store = {
    read: function (key) {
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
    },
    write: function (value, key) {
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
  };

  // Quantumult X 用 $notify（Loon 是 $notification.post）
  function notify(title, subtitle, body) {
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

  var savedCookie = "";
  try {
    savedCookie = String(store.read(COOKIE_KEY) || "").trim();
  } catch (e) {
    log("fail", "Cookie", "读取本地存储失败", { error: String(e) });
  }

  var cookie = manualCookie || savedCookie;

  /* ---------- Cookie 剩余有效期（站点在 Cookie 里带 expire_in，Unix 秒） ---------- */

  function parseExpireTs(cookieStr) {
    var m = String(cookieStr || "").match(/(?:^|;\s*)expire_in=([\d.]+)/);
    if (!m) return 0;
    var ts = Math.floor(parseFloat(m[1]));
    if (ts > 1e12) ts = Math.floor(ts / 1000); // 万一站点改成毫秒
    return ts > 0 ? ts : 0;
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function formatTs(ts) {
    var d = new Date(ts * 1000);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function todayStamp() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  /**
   * 剩余 ≤ 2 天时单独提醒一次（每张票每天最多提醒一次，重新登录换了 expire_in 会重新计）。
   * 已过期不在这里提醒：签到请求会失败，由「Cookie 已失效」通知兜底。
   */
  function checkCookieExpire() {
    var ts = parseExpireTs(cookie);
    if (!ts) return;
    var leftMs = ts * 1000 - Date.now();
    if (leftMs <= 0) {
      log("fail", "Cookie", "已过期：" + formatTs(ts));
      return;
    }
    var days = Math.ceil(leftMs / 86400000);
    // 每次都记一行：想知道站点给的 Cookie 到底几天，看这里（expire_in 是登录时写死的）
    log("info", "Cookie", "到期 " + formatTs(ts) + "（剩 " + days + " 天）");
    if (days > EXPIRE_WARN_DAYS) return;

    var stamp = todayStamp() + "|" + ts;
    var last = "";
    try {
      last = String(store.read(EXPIRE_WARN_KEY) || "");
    } catch (e) {}
    if (last === stamp) {
      log("debug", "Cookie", "今天已提醒过即将过期");
      return;
    }
    if (!notifyEnabled) {
      log("retry", "Cookie", "即将过期（" + formatTs(ts) + "），通知已关闭");
      return;
    }

    try {
      store.write(stamp, EXPIRE_WARN_KEY);
    } catch (e) {}
    try {
      notify("iKuuu Cookie 即将过期", "还剩约 " + days + " 天",
        "到期时间：" + formatTs(ts) + "\n" +
        "请在 Safari 打开 https://ikuuu.org 重新登录一次；" +
        "抓取 Cookie 开着会自动覆盖旧值，关着的话把新 Cookie 填到插件参数里。");
    } catch (e) {
      log("fail", "通知", "过期提醒发送失败", { error: String(e) });
    }
    log("retry", "Cookie", "已发出即将过期提醒：" + formatTs(ts));
  }

  /**
   * 请求参数。
   * Quantumult X 的 $task.fetch 不支持 timeout / insecure / node：
   * 证书默认不校验、超时走全局设置、无法指定出口节点（requestNode 在 QX 下自动失效）。
   * 保留 Loon 分支，同一份文件两边都能跑。
   */
  function requestOptions(url, headers, method, body) {
    if (typeof $task !== "undefined" && $task && $task.fetch) {
      var opt = { url: url, headers: headers || {} };
      if (method) opt.method = method;
      if (body !== undefined && body !== null) opt.body = body;
      return opt;
    }
    var options = {
      url: url,
      timeout: 15000,
      insecure: true,
      headers: headers
    };
    if (requestNode) options.node = requestNode;
    return options;
  }

  /**
   * 统一请求出口，回调签名保持 Loon 的 (error, response, data)。
   * Quantumult X：$task.fetch 返回 Promise（成功体在 resp.body），这里包回回调形式；
   * Loon：直接用 $httpClient.get / post。
   */

  /* ---------- Cookie 滚动续期（2026-12-31 加） ----------
   * 每次请求后检查响应 Set-Cookie：服务器若下发新的会话 Cookie
   * （expire_in 更晚），合并进本地存储，下次签到自动用新票。
   * 服务器不下发则什么都不做，仍靠抓取重写 + 过期提醒兜底。 */
  function harvestSetCookie(response) {
    try {
      var headers = (response && response.headers) || {};
      var raw = "";
      for (var k in headers) {
        if (k.toLowerCase() === "set-cookie") { raw = headers[k]; break; }
      }
      if (!raw) return;
      var text = Array.isArray(raw) ? raw.join("\n") : String(raw);
      var skip = { expires:1, path:1, domain:1, "max-age":1, samesite:1, secure:1, httponly:1 };
      var pairs = {};
      var re = /(?:^|[\n,]\s*)([A-Za-z0-9_\-]+)=([^;,\n]*)/g;
      var m;
      while ((m = re.exec(text)) !== null) {
        var name = m[1];
        if (skip[name.toLowerCase()]) continue;
        pairs[name] = m[2];
      }
      if (!pairs.expire_in && !pairs.key && !pairs.uid) return;
      var oldExpire = parseExpireTs(cookie);
      var newExpire = pairs.expire_in ? Math.floor(parseFloat(pairs.expire_in)) : 0;
      if (newExpire && oldExpire && newExpire <= oldExpire) return;
      var jar = {};
      String(cookie || "").split(";").forEach(function (part) {
        var i = part.indexOf("=");
        if (i > 0) jar[part.slice(0, i).trim()] = part.slice(i + 1).trim();
      });
      for (var name2 in pairs) jar[name2] = pairs[name2];
      var merged = Object.keys(jar).map(function (n) { return n + "=" + jar[n]; }).join("; ");
      if (merged === cookie) return;
      cookie = merged;
      store.write(merged, COOKIE_KEY);
      log("ok", "Cookie", "已滚动续期" + (newExpire ? "，新到期 " + formatTs(newExpire) : ""));
    } catch (e) {
      log("debug", "Cookie", "滚动续期检查失败", { error: String(e) });
    }
  }

  function httpRequest(method, url, headers, body, callback) {
    var started = Date.now();
    var tag = method + " " + String(url).replace(/^https?:\/\//, "");
    log("info", tag, "开始请求", { headers: maskHeaders(headers || {}) });

    if (typeof $task !== "undefined" && $task && $task.fetch) {
      var opt = requestOptions(url, headers, method, body);
      $task.fetch(opt).then(function (resp) {
        var elapsed = Date.now() - started;
        var text = (resp && resp.body !== undefined) ? String(resp.body) : "";
        log("debug", tag, "收到响应 (" + elapsed + "ms)", {
          status: (resp && (resp.statusCode || resp.status)) || 0,
          size: text.length,
          bodyHead: text.slice(0, 300)
        });
        harvestSetCookie(resp || {});
        callback(null, resp || {}, text);
      }, function (err) {
        var msg = (err && (err.error || err.message)) ? (err.error || err.message) : String(err);
        log("fail", tag, "请求异常 (" + (Date.now() - started) + "ms)", { error: msg });
        callback(msg, null, null);
      });
      return;
    }
    var loose = requestOptions(url, headers);
    var done = function (error, response, data) {
      var elapsed = Date.now() - started;
      if (error) {
        log("fail", tag, "请求异常 (" + elapsed + "ms)", { error: String(error) });
      } else {
        var text = String(data === null || data === undefined ? "" : data);
        log("debug", tag, "收到响应 (" + elapsed + "ms)", {
          status: (response && response.status) || 0,
          size: text.length,
          bodyHead: text.slice(0, 300)
        });
      }
      harvestSetCookie(response || {});
      callback(error, response, data);
    };
    if (method === "POST") {
      $httpClient.post(loose, done);
    } else {
      $httpClient.get(loose, done);
    }
  }

  /**
   * 通知里显示 CK 剩余天数（插件里「CK 剩余天数」开关控制）。
   * 没有 expire_in 或开关关闭时返回空串。
   */
  function expireText() {
    if (!expireInfo) return "";
    var ts = parseExpireTs(cookie);
    if (!ts) return "";
    var leftMs = ts * 1000 - Date.now();
    if (leftMs <= 0) return "CK：已过期（" + formatTs(ts) + "）";
    return "CK 剩余：" + Math.ceil(leftMs / 86400000) + " 天（" + formatTs(ts) + " 到期）";
  }

  /**
   * 通知标题：把结果直接写进标题，避免「iKuuu 签到 / 签到成功」这种复读感。
   * 返回 { title, titleShort }，titleShort 用于不让标题过长的情况。
   */
  function buildTitle(subtitle) {
    var s = String(subtitle || "");
    if (/签到成功/.test(s)) return "✅ iKuuu 签到成功";
    if (/今日已签到/.test(s)) return "🔁 iKuuu 今日已签到";
    if (/Cookie 已失效|未登录/.test(s)) return "🔑 iKuuu Cookie 失效";
    if (/过期/.test(s)) return "⏳ iKuuu Cookie 过期";
    if (/失败|异常|TLS/.test(s)) return "❌ iKuuu " + s;
    if (/没有 Cookie/.test(s)) return "🚫 iKuuu 未配置 Cookie";
    return "iKuuu " + s;
  }

  /** 字节数 → 通知副标题里的紧凑写法（2.5 GB / 512 MB） */
  function shortSize(bytes) {
    if (bytes === null || bytes === undefined || !isFinite(bytes) || bytes <= 0) return "";
    if (bytes >= SIZE_MULT.TB) return (Math.round(bytes / SIZE_MULT.TB * 10) / 10) + " TB";
    if (bytes >= SIZE_MULT.GB) {
      var gb = bytes / SIZE_MULT.GB;
      return (gb >= 100 ? Math.round(gb) : Math.round(gb * 10) / 10) + " GB";
    }
    var mb = bytes / SIZE_MULT.MB;
    return (mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10) + " MB";
  }

  /**
   * 副标题：只放关键数字，形如「+2.5 GB · 剩余 55.46 GB」。
   * 没有赠送量时只显示剩余；两者都没有时返回空串（系统会自动折叠副标题）。
   */
  function buildSummary(bonusBytes, restBytes) {
    var parts = [];
    if (bonusBytes > 0) parts.push("+" + shortSize(bonusBytes));
    if (restBytes > 0) parts.push("剩余 " + shortSize(restBytes));
    return parts.join(" · ");
  }

  function finish(subtitle, content, summary) {
    var text = String(content);
    var info = expireText();
    if (info) text += "\n" + info;
    if (notifyEnabled) {
      try {
        notify(buildTitle(subtitle), summary ? String(summary) : "", text);
      } catch (e) {
        log("fail", "通知", "发送失败", { error: String(e) });
      }
    }
    log("info", "RESULT", subtitle + " | " + text.replace(/\n/g, " / "));
    log("info", "RESULT", "总耗时 " + (Date.now() - T0) + "ms" +
      (parallel ? "（先读流量模式）" : "（先签到模式）"));
    // Quantumult X 的定时任务脚本无需 $done()，有则调用不影响
    try {
      if (typeof $done === "function") $done();
    } catch (e) {}
  }

  /* ---------- Base64 / UTF-8（站点页面被 base64 包在 var originBody 里） ---------- */

  var B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  // 字符码 → base64 值（-1 = 非法）。比每个字符都 B64_CHARS.indexOf() 快得多：
  // 用户页整页 base64 包在 originBody 里，按字符线性找值曾是几十毫秒。
  var B64_TABLE = (function () {
    var t = [];
    for (var i = 0; i < 256; i++) t[i] = -1;
    for (var j = 0; j < 64; j++) t[B64_CHARS.charCodeAt(j)] = j;
    return t;
  })();

  /**
   * UTF-8 解码。HTML 里 ASCII 占大头，连续 ASCII 用 String.fromCharCode.apply
   * 整段拼（一次 2048 个），比逐字符 += 快一个数量级；中文等多字节再单独处理。
   */
  function utf8Decode(bytes) {
    var out = "";
    var run = [];
    var CHUNK = 2048;
    var i = 0;
    var n = bytes.length;
    while (i < n) {
      var b = bytes[i];
      if (b < 0x80) {
        run.push(b);
        i++;
        if (run.length >= CHUNK) {
          out += String.fromCharCode.apply(null, run);
          run.length = 0;
        }
        continue;
      }
      if (run.length) {
        out += String.fromCharCode.apply(null, run);
        run.length = 0;
      }
      if (b < 0xC0) {
        i++; // 孤立的续字节，跳过
      } else if (b < 0xE0) {
        out += String.fromCharCode(((b & 0x1F) << 6) | (bytes[i + 1] & 0x3F));
        i += 2;
      } else if (b < 0xF0) {
        out += String.fromCharCode(((b & 0x0F) << 12) |
          ((bytes[i + 1] & 0x3F) << 6) | (bytes[i + 2] & 0x3F));
        i += 3;
      } else {
        var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3F) << 12) |
          ((bytes[i + 2] & 0x3F) << 6) | (bytes[i + 3] & 0x3F);
        cp -= 0x10000;
        out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
        i += 4;
      }
    }
    if (run.length) out += String.fromCharCode.apply(null, run);
    return out;
  }

  /** base64 → 字节。4 个字符一组写 Uint8Array，比逐字符 push 进普通数组快约 40% */
  function base64ToBytes(str) {
    var s = String(str);
    var n = s.length;
    var out = new Uint8Array((n >> 2) * 3 + 3);
    var k = 0;
    for (var i = 0; i + 3 < n; i += 4) {
      var v0 = B64_TABLE[s.charCodeAt(i) & 0xFF];
      var v1 = B64_TABLE[s.charCodeAt(i + 1) & 0xFF];
      var v2 = B64_TABLE[s.charCodeAt(i + 2) & 0xFF];
      var v3 = B64_TABLE[s.charCodeAt(i + 3) & 0xFF];
      if (v0 < 0) break;
      out[k++] = (v0 << 2) | (v1 >> 4);
      if (v2 < 0) break;
      out[k++] = ((v1 & 15) << 4) | (v2 >> 2);
      if (v3 < 0) break;
      out[k++] = ((v2 & 3) << 6) | v3;
    }
    return out.subarray(0, k);
  }

  /** 整页 base64 → 字符串（兜底路径才用，整页解码要几十毫秒） */
  function base64Decode(str) {
    return utf8Decode(base64ToBytes(str));
  }

  /** 字符串 → UTF-8 字节（只用来在页面里搜中文标签） */
  function utf8Bytes(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      } else if (c >= 0xD800 && c < 0xDC00) {
        var cp = 0x10000 + ((c - 0xD800) << 10) + (s.charCodeAt(++i) - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F),
          0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      } else {
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      }
    }
    return out;
  }

  function indexOfBytes(bytes, pat, from) {
    var n = bytes.length;
    var m = pat.length;
    if (!m) return -1;
    var first = pat[0];
    for (var i = from || 0; i <= n - m; i++) {
      if (bytes[i] !== first) continue;
      var j = 1;
      while (j < m && bytes[i + j] === pat[j]) j++;
      if (j === m) return i;
    }
    return -1;
  }

  function extractHtml(data) {
    var text = String(data || "");
    var m = text.match(/var\s+originBody\s*=\s*["']([^"']+)["']/);
    if (!m) return text;
    try {
      return base64Decode(m[1]);
    } catch (e) {
      return text;
    }
  }

  function pick(html, label) {
    var re = new RegExp(
      label + "[\\s\\S]{0,400}?<span[^>]*class=\"[^\"]*counter[^\"]*\"[^>]*>" +
      "\\s*([\\d.]+)\\s*<\\/span>\\s*([KMGTP]?B)", "i");
    var m = html.match(re);
    if (m) return m[1] + " " + m[2].toUpperCase();
    // 兜底：去掉标签后直接找「剩余流量：1.5 GB」这类文本
    var plain = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
    var m2 = plain.match(new RegExp(label + "\\s*[:：]?\\s*([\\d.]+)\\s*([KMGTP]?B)", "i"));
    return m2 ? m2[1] + " " + m2[2].toUpperCase() : null;
  }

  /**
   * 从页面里取「剩余流量」的值。
   * 用户页正文是 base64 包在 var originBody 里的，整页解码要几十毫秒；
   * 这里只把 base64 解成字节，在字节里定位标签的 UTF-8，再只解码标签附近一小段。
   * 找不到标签（或附近没有数字）时退回整页解码，行为与原来一致。
   */
  function extractTraffic(data, label) {
    var text = String(data || "");
    var m = text.match(/var\s+originBody\s*=\s*["']([^"']+)["']/);
    if (!m) return pick(text, label);

    try {
      var bytes = base64ToBytes(m[1]);
      var pat = utf8Bytes(label);
      var counter = [99, 111, 117, 110, 116, 101, 114]; // "counter"
      var at = -1;
      var tries = 0;
      while ((at = indexOfBytes(bytes, pat, at + 1)) >= 0) {
        // 标签后面 500 字节内没有 counter 的，不是流量卡片（菜单、说明文字），直接跳过
        var probe = bytes.subarray(at, Math.min(bytes.length, at + 500));
        if (indexOfBytes(probe, counter, 0) < 0) continue;
        if (++tries > 8) break;
        var from = Math.max(0, at - 200);
        var to = Math.min(bytes.length, at + 1200);
        var hit = pick(utf8Decode(bytes.subarray(from, to)), label);
        if (hit) return hit;
      }
    } catch (e) {
      log("debug", "流量页", "字节定位失败，退回整页解码", { error: String(e) });
    }
    return pick(extractHtml(data), label);
  }

  /* ---------- 容量换算（并行模式要用签到赠送量做加法） ---------- */

  var SIZE_MULT = {
    B: 1,
    KB: 1024,
    MB: 1024 * 1024,
    GB: 1024 * 1024 * 1024,
    TB: 1024 * 1024 * 1024 * 1024,
    PB: 1024 * 1024 * 1024 * 1024 * 1024
  };

  /** "12.34 GB" / "1767 MB流量" → 字节数；解析不出来返回 null */
  function sizeToBytes(text) {
    var m = String(text || "").match(/([\d,]+(?:\.\d+)?)\s*([KMGTP]?B|[KMGTP])(?![A-Za-z])/i);
    if (!m) return null;
    var n = parseFloat(m[1].replace(/,/g, ""));
    if (!isFinite(n) || n < 0) return null;
    var unit = m[2].toUpperCase();
    if (unit.length === 1) unit += "B"; // 兼容 "500M" / "1.5G"
    var mult = SIZE_MULT[unit];
    return mult ? n * mult : null;
  }

  /** 字节数 → 通知里的显示值（≥1 GB 保留两位小数，与页面口径一致） */
  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || !isFinite(bytes)) return "";
    if (bytes >= SIZE_MULT.GB) return (Math.round(bytes / SIZE_MULT.GB * 100) / 100).toFixed(2) + " GB";
    if (bytes >= SIZE_MULT.MB) {
      var mb = bytes / SIZE_MULT.MB;
      return (mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10) + " MB";
    }
    if (bytes >= SIZE_MULT.KB) {
      var kb = bytes / SIZE_MULT.KB;
      return (kb >= 100 ? Math.round(kb) : Math.round(kb * 10) / 10) + " KB";
    }
    return Math.round(bytes) + " B";
  }

  /** "232.95 GB" → "232.95GB"：加数行里去掉单位前的空格，紧凑一点 */
  function compactSize(text) {
    return String(text || "").replace(/\s+/g, "");
  }

  /**
   * 从签到响应里取当天赠送的流量。
   * 站点实际返回形如 {"ret":1,"msg":"你获得了 1767 MB流量"}；
   * 消息里没有「流量」二字（比如「获得 1 次抽奖机会」）时一律不认，避免误加。
   */
  function parseBonus(msg) {
    var s = String(msg || "");
    if (!s || !/流量/.test(s)) return null;
    var m = s.match(/(?:获得|獲得|赠送|贈送)\s*了?\s*([\d,]+(?:\.\d+)?)\s*([KMGTP]?B|[KMGTP])(?![A-Za-z])/i);
    // 兜底只认「数字+单位」后面紧跟「流量」的写法（"1767 MB流量"），
    // 避免把消息里别的容量（比如今日已用）当赠送量
    if (!m) m = s.match(/([\d,]+(?:\.\d+)?)\s*([KMGTP]?B|[KMGTP])(?=\s*流量)/i);
    if (!m) return null;
    var bytes = sizeToBytes(m[0]);
    if (bytes === null) return null;
    var unit = m[2].toUpperCase();
    if (unit.length === 1) unit += "B";
    return { bytes: bytes, text: m[1].replace(/,/g, "") + " " + unit };
  }

  /* ---------- 流量播报（失败不影响签到结果） ---------- */

  function fetchTraffic(callback, attempt, base) {
    attempt = attempt || 1;
    var host = base || HOST;
    var started = Date.now();
    httpRequest("GET", host + "/user", {
      "Cookie": cookie,
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Referer": host + "/user"
    }, null, function (error, response, data) {
      if (error && attempt < 2) {
        log("retry", "流量页", "第 " + attempt + " 次失败，1s 后重试", { error: String(error) });
        return setTimeout(function () {
          fetchTraffic(callback, attempt + 1, host);
        }, 1000);
      }
      if (error || !data) {
        log("fail", "流量页", "读取失败", { t: (Date.now() - T0) + "ms", error: String(error || "空响应") });
        return callback(null);
      }
      var result = null;
      try {
        var t = Date.now();
        var rest = extractTraffic(data, "剩余流量");
        var decodeMs = Date.now() - t;
        if (rest) {
          result = { line: "剩余流量：" + rest, value: rest, bytes: sizeToBytes(rest) };
          log("ok", "流量页", "读到剩余流量：" + rest, {
            total: (Date.now() - T0) + "ms",
            request: (t - started) + "ms",
            decode: decodeMs + "ms",
            size: String(data).length + "B"
          });
        } else {
          log("retry", "流量页", "页面未找到「剩余流量」（可能被踢到登录页）", {
            size: String(data).length + "B",
            bodyHead: String(data).slice(0, 200)
          });
        }
      } catch (e) {
        log("fail", "流量页", "解析失败", { error: String(e) });
      }
      callback(result);
    });
  }

  /* ---------- 主流程 ---------- */

  /**
   * 解析签到响应，返回 { subtitle, body, checked, fail }：
   *   checked=true 表示这一次真的签到成功（可能有流量赠送）
   *   fail=true    表示请求/响应异常，按原逻辑不再去读流量
   */
  function handleCheckin(error, response, data, attempts) {
    if (error) {
      var errText = String(error);
      if (/certificate|SSL|TLS/i.test(errText)) {
        return {
          fail: true,
          subtitle: "TLS 校验失败",
          body: [
            "签到请求连续 " + attempts + " 次没通过证书校验（insecure=true 已开启）。",
            "① 在插件「请求节点」里指定一个节点/策略组，排除线路或节点证书问题；",
            "② 检查 Loon 的 MITM 证书是否安装并在系统里信任；",
            "③ 不需要自动抓 Cookie 的话，删掉插件源码里的 [Mitm] 段、改用手动 Cookie。",
            "",
            errText.slice(0, 160)
          ].join("\n")
        };
      }
      return {
        fail: true,
        subtitle: "请求失败",
        body: "签到接口请求出错（已试 " + attempts + " 次）：" + errText
      };
    }

    var status = (response && response.status) ? response.status : 0;
    var text = String(data === null || data === undefined ? "" : data).trim();
    var json = null;
    try {
      json = JSON.parse(text);
    } catch (e) {}

    if (!json || typeof json !== "object") {
      if (status === 302 || /<html|<script/i.test(text)) {
        return {
          fail: true,
          subtitle: "Cookie 已失效",
          body: "服务器返回的是登录页，请在 Safari 重新登录 ikuuu.org（插件会自动更新 Cookie）。"
        };
      }
      return {
        fail: true,
        subtitle: "签到失败",
        body: "返回内容无法解析（HTTP " + status + "）：" + text.slice(0, 120)
      };
    }

    var ret = Number(json.ret);
    var msg = String(json.msg || "").trim() || "服务器没有返回说明";
    var already = /已经?签到|重复签到|签到过了|明天再来/.test(msg);
    var subtitle;
    if (ret === 1) {
      subtitle = "签到成功";
    } else if (already) {
      subtitle = "今日已签到";
    } else if (/未登录|登录.*(?:失效|过期)|请重新登录|请先登录/.test(msg)) {
      subtitle = "Cookie 已失效";
    } else {
      subtitle = "签到失败";
    }

    // 赠送量优先用响应里的 traffic 字段（部分面板直接给 "1.73 GB"），
    // 没有就回到消息里解析（站点实际返回：「你获得了 1767 MB流量」）
    var bonus = null;
    var trafficField = json.traffic || json.trafficInfo;
    if (trafficField) {
      var fieldBytes = sizeToBytes(String(trafficField));
      if (fieldBytes !== null) bonus = { bytes: fieldBytes, text: String(trafficField).trim() };
    }
    if (!bonus) bonus = parseBonus(msg);

    return { subtitle: subtitle, body: msg, checked: ret === 1, bonus: bonus };
  }

  function attemptCheckin(attempt, callback, base) {
    var host = base || HOST;
    httpRequest("POST", host + "/user/checkin", {
      "Cookie": cookie,
      "User-Agent": UA,
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "Referer": host + "/user",
      "Origin": host,
      "X-Requested-With": "XMLHttpRequest"
    }, "", function (error, response, data) {
      if (error && attempt < MAX_ATTEMPTS) {
        log("retry", "签到", "第 " + attempt + " 次请求失败，1.5s 后重试", { error: String(error) });
        return setTimeout(function () {
          attemptCheckin(attempt + 1, callback, host);
        }, 1500);
      }
      log("info", "签到", "第 " + attempt + " 次请求返回", { t: (Date.now() - T0) + "ms" });
      callback(handleCheckin(error, response, data, attempt));
    });
  }

  if (!cookie) {
    log("fail", "MAIN", "没有 Cookie，任务中止");
    return finish("没有 Cookie", [
      "还没拿到登录 Cookie。",
      "① 把插件的「抓取 Cookie」开关打开，再在 Safari 打开 https://ikuuu.org 登录一次；",
      "② 或在插件设置的 Cookie 里手动粘贴。"
    ].join("\n"));
  }

  log("info", "MAIN", "=== iKuuu 签到任务启动 ===", {
    version: VERSION,
    domains: DOMAINS,
    mode: parallel ? "先读流量再签到" : "先签到再读流量",
    cookie: maskCookie(cookie)
  });

  checkCookieExpire();

  /* ---------- 单域名完整流程 ---------- */

  /**
   * 在指定域名上跑一遍完整流程，通过 done(结果) 回调返回：
   *   { ok: true }            签到完成（含「今日已签到」）
   *   { ok: false, fatal: true } Cookie 失效，所有域名共用 Cookie，直接终止
   *   { ok: false }           网络/解析失败，可切换下一个域名
   */
  function runOnDomain(base, done) {
    var domainTag = base.replace(/^https?:\/\//, "");
    log("info", "MAIN", "尝试域名 " + domainTag);

    var afterCheckin = function (r) {
      log("info", "签到", "结果：" + r.subtitle, { checked: !!r.checked, fail: !!r.fail });
      if (r.fail) {
        var fatal = /Cookie 已失效/.test(r.subtitle);
        if (!parallel) return done({ ok: false, fatal: fatal, result: r });
        // 先读模式下的失败也走收尾
        return done({ ok: false, fatal: fatal, result: r, traffic: currentTraffic });
      }
      if (!parallel) {
        return fetchTraffic(function (traffic) {
          done({ ok: true, result: r, traffic: traffic });
        }, 1, base);
      }
      done({ ok: true, result: r, traffic: currentTraffic });
    };

    var currentTraffic = null;

    if (!parallel) {
      // 默认串行：签到落库之后才读流量，数字是签到后的准确值
      return attemptCheckin(1, afterCheckin, base);
    }

    // 先读流量页，拿到结果再签到：保证页面在签到落库之前生成，加法才成立
    fetchTraffic(function (traffic) {
      currentTraffic = traffic;
      if (traffic) {
        log("ok", "流量页", "签到前读数 " + traffic.value);
      } else {
        log("retry", "流量页", "没读到，照常签到（本次不报剩余流量）");
      }
      attemptCheckin(1, afterCheckin, base);
    }, 1, base);
  }

  /* ---------- 多域名调度 ---------- */

  function runDomainAt(index) {
    if (index >= DOMAINS.length) {
      log("fail", "MAIN", "=== 所有域名均失败 (总耗时 " + (Date.now() - T0) + "ms) ===");
      return finish("所有域名失败", "已依次尝试：" + DOMAINS.join("、") +
        "\n请检查网络，或确认 Cookie 是否还有效。");
    }

    var base = DOMAINS[index];
    var domainTag = base.replace(/^https?:\/\//, "");

    runOnDomain(base, function (out) {
      if (out.ok) {
        var r = out.result;
        var traffic = out.traffic;
        var body = r.body;
        var bonus = r.checked ? r.bonus : null;
        var line = "";

        var bonusBytes = 0;
        var restBytes = 0;

        if (parallel) {
          if (traffic && bonus) {
            var total = traffic.bytes + bonus.bytes;
            body += (body ? "\n" : "") + "页面·签到 " + compactSize(traffic.value) +
              "||" + compactSize(bonus.text);
            line = "剩余流量：≈ " + formatBytes(total);
            bonusBytes = bonus.bytes || 0;
            restBytes = traffic.bytes || 0; // 副标题用页面读数与「+赠送」并列
            log("ok", "流量", "页面=" + traffic.value + " 签到=" + bonus.text +
              " 合计=" + formatBytes(total) + "（页面早于签到，加法成立）");
          } else if (traffic) {
            line = (r.checked && !r.fail) ? "剩余流量：" + traffic.value + "（签到前）" : traffic.line;
            restBytes = traffic.bytes || 0;
          } else if (bonus) {
            line = "签到赠送：" + bonus.text;
            bonusBytes = bonus.bytes || 0;
          }
        } else {
          if (traffic) {
            line = traffic.line;
            restBytes = traffic.bytes || 0;
            log("ok", "流量", "签到后读数 " + traffic.value);
          }
          if (bonus) bonusBytes = bonus.bytes || 0;
        }

        if (line) body += (body ? "\n" : "") + line;
        body += (body ? "\n" : "") + "域名：" + domainTag;
        log("ok", "MAIN", "=== 任务完成 (总耗时 " + (Date.now() - T0) + "ms) ===");
        return finish(r.subtitle, body, buildSummary(bonusBytes, restBytes));
      }

      if (out.fatal) {
        log("fail", "MAIN", "Cookie 失效（各域名共用同一份 Cookie），终止全部尝试");
        return finish(out.result.subtitle, out.result.body);
      }

      // 网络类失败 → 换下一个域名（先读/先签到两种模式都要继续尝试）
      log("retry", "MAIN", domainTag + " 失败，切换到下一个域名");
      return runDomainAt(index + 1);
    });
  }

  runDomainAt(0);
})();
