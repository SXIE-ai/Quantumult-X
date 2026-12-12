/**
 * 高德地图 · 会员成长值签到
 *
 * 抓取:打开高德地图 App →「我的」,进一次成长值页面,抓两条请求
 * 签到:cron 查签到日历 + 领取成长值,通知带连签天数
 *
 * 说明:本版本已移除「打车福利中心每日签到领里程」及其依赖(里程余额、
 *       RSA/XXTEA/MD5 加密、打车页 Cookie 抓取钩子),只保留会员成长值签到。
 *
 * @Author: MaYIHEI <https://github.com/MaYIHEI/paperclip>
 * @Channel: Telegram 频道 https://t.me/mayihei
 * @Fork: SXIE-ai(已裁剪打车部分)
 * @Updated: 2026-12-12
 *
 * ===== Loon =====
 * [MITM]
 * hostname = m5.amap.com, m5-zb.amap.com
 * [Script]
 * request if ${url} ~= /^https:\/\/m5(-zb)?\.amap\.com\/ws\/(user\/mileage\/signin\/calendar|member\/growth-value\/auto\/receive)/i then script("https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js") with tag="高德地图 Cookie", img_url="https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/amap.png", requires_body=true
 * cron "10 9 * * *" then script("https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js") with tag="高德地图签到", img_url="https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/amap.png"
 *
 * ===== Surge =====
 * [MITM]
 * hostname = %APPEND% m5.amap.com, m5-zb.amap.com
 * [Script]
 * 高德地图 Cookie = type=http-request,pattern=^https:\/\/m5(-zb)?\.amap\.com\/ws\/(user\/mileage\/signin\/calendar|member\/growth-value\/auto\/receive),requires-body=true,max-size=0,script-path=https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js,img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/amap.png
 * 高德地图签到 = type=cron,cronexp=10 9 * * *,timeout=60,script-path=https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js,img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/amap.png
 *
 * ===== Quantumult X =====
 * [MITM]
 * hostname = m5.amap.com, m5-zb.amap.com
 * [rewrite_local]
 * ^https:\/\/m5(-zb)?\.amap\.com\/ws\/(user\/mileage\/signin\/calendar|member\/growth-value\/auto\/receive) url script-request-body https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js
 * [task_local]
 * 10 9 * * * https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js, tag=高德地图签到, img-url=https://raw.githubusercontent.com/MaYIHEI/pin/refs/heads/main/app/amap.png, enabled=true
 *
 * ===== Stash =====
 * cron:
 *   script:
 *     - name: 高德地图签到
 *       cron: '10 9 * * *'
 *       timeout: 60
 * http:
 *   mitm:
 *     - "m5.amap.com"
 *     - "m5-zb.amap.com"
 *   script:
 *     - match: ^https:\/\/m5(-zb)?\.amap\.com\/ws\/(user\/mileage\/signin\/calendar|member\/growth-value\/auto\/receive)
 *       name: 高德地图 Cookie
 *       type: request
 *       require-body: true
 * script-providers:
 *   高德地图签到:
 *     url: https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/js/GaoDe.js
 *     interval: 86400
 */

const $ = new Env("高德地图");

// 签到合集开启「统一通知」时不单独弹通知,结果由签到汇总统一发送
$.merge = typeof $argument === "string" ? /(^|&)merge=true(&|$)/.test($argument) : typeof $argument === "object" && !!$argument && $argument.merge === true; // Surge 传字符串,Loon 传对象
// 签到明细:签到时把要弹的通知原文存进 amap_detail(一次运行弹多条就拼在一起),签到战报点开时显示;抓请求时不存;再跑只得到「今日已签」时战报仍显示上次的明细
{
    const post = $.msg.bind($), sent = [], run = Date.now(), capture = typeof $request !== "undefined" && !/^http:\/\/1\.1\.1\.1\/checkin\//.test($request.url);
    $.msg = (t = "", s = "", b = "", ...o) => {
        if (!capture) {
            sent.push([s, b].filter(Boolean).join("\n"));
            const get = (k) => { try { return JSON.parse($.getdata(k) || "null"); } catch (e) { return null; } };
            const old = get("amap_detail"), st = get("amap_status");
            // 上一次运行的明细留作 prev:再跑一次只得到「今日已签」、状态保留了上次的奖励时,战报显示 prev
            const prev = old && old.r !== run ? (st && st.t >= (old.r || 0) ? { t: old.t, r: old.r, text: old.text } : old.prev) : old && old.prev;
            $.setdata(JSON.stringify({ t: Date.now(), r: run, text: sent.join("\n\n").slice(0, 4000), prev }), "amap_detail");
        }
        return $.merge ? console.log([t, s, b].filter((x) => typeof x === "string" && x).join("\n")) : post(t, s, b, ...o);
    };
}

// 补签入口:请求 http://1.1.1.1/checkin/amap 时现跑一次签到,跑完把本脚本的签到状态作为响应返回
const CHECKIN_RUN = typeof $request !== "undefined" && /^http:\/\/1\.1\.1\.1\/checkin\//.test($request.url);
if (CHECKIN_RUN) { const end = $.done.bind($); $.done = () => end({ response: { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" }, body: $.getdata("amap_status") || "{}" } }); }

const SCRIPT_VERSION = "2026-12-12.r1"; // 改一次 +1,确认拉到最新版
$.log(`[INFO] 脚本版本 ${SCRIPT_VERSION}`);

const KEY_REPLAY = "amap_replay"; // JSON:{ calendar, growth },每项是 App 发过的一条请求 { url, headers, body, t },签到时原样重发
const CLEAR_KEY = "amap_clear";
const DEBUG_KEY = "amap_debug";
const STATUS_KEY = "amap_status";

// 签到日历(连签天数)和成长值领取这两个接口的请求自己构造不出来,存下 App 发过的那条,签到时原样重发;每次进页面都会刷新
const REPLAYS = { calendar: /\/user\/mileage\/signin\/calendar/, growth: /\/member\/growth-value\/auto\/receive/ };
const REPLAY_NAME = { calendar: "成长值签到", growth: "成长值签到" };
function saveReplay() {
    const name = Object.keys(REPLAYS).find((k) => REPLAYS[k].test($request.url));
    $.log(`[INFO] 抓取钩子触发 ${name} ${$request.url.split("?")[0]}`);
    if (!name) return;
    const headers = {};
    for (const k in $request.headers || {}) if (!/^(content-length|host|connection|accept-encoding)$/i.test(k)) headers[k] = $request.headers[k];
    const all = parseJSON($.getdata(KEY_REPLAY)) || {};
    const first = !Object.keys(all).some((k) => REPLAY_NAME[k] === REPLAY_NAME[name]);
    all[name] = { url: $request.url, method: $request.method || "POST", headers, body: $request.body || "", t: Date.now() };
    $.setdata(JSON.stringify(all), KEY_REPLAY);
    if (first) $.msg($.name, `✅ 高德地图 Cookie 获取成功`, `ℹ️ 已抓到${REPLAY_NAME[name]}`);
}

// ─── 签到 ────────────────────────────────────────────────────────────────────
async function main() {
    const rp = parseJSON($.getdata(KEY_REPLAY)) || {};
    if (!rp.calendar && !rp.growth) {
        saveStatus("none", "未抓取请求");
        $.msg($.name, "🚫 缺少抓取", "ℹ️ 抓取:开启重写规则,打开高德地图 App →「我的」,进一次成长值页面");
        return;
    }

    // 先查签到日历(连签天数),再领取成长值
    const cal = rp.calendar && (await replay("calendar", rp.calendar));
    const got = rp.growth && (await replay("growth", rp.growth));
    if (isAuthFail(cal) || isAuthFail(got)) {
        saveStatus("cookie", "登录已失效");
        $.msg($.name, "🚫 Cookie 已失效", `❌ 登录:${(cal && cal.message) || (got && got.message) || "已失效"}\nℹ️ 重新抓取:打开高德地图 App →「我的」,进一次成长值页面`);
        return;
    }

    const cd = cal && String(cal.code) === "1" && cal.data;
    const gv = got && String(got.code) === "1" && got.data ? got.data.growth_value || 0 : null;
    if (!cd && gv === null) {
        const why = (cal && (cal.message || `code=${cal.code}`)) || (got && (got.message || `code=${got.code}`)) || "无响应";
        saveStatus("fail", `成长值签到失败:${why}`);
        $.msg($.name, "❌ 成长值签到失败", `❌ ${why}\nℹ️ 请求可能已过期,打开一次 App 进「我的」重新抓取`);
        return;
    }

    const lines = [], parts = [], undone = [];
    const bits = [];
    if (cd) bits.push(cd.today_signed ? `已签 连签 ${cd.continuity_days} 天` : "今天还没签上");
    if (gv !== null) bits.push(gv ? `领取 +${gv}` : "没有可领的");
    lines.push(`${cd && !cd.today_signed ? "⚠️" : "✅"} 成长值签到:${bits.join(" · ")}`);
    if (gv) parts.push(`成长值 +${gv}`);
    else if (cd && cd.today_signed) parts.push("今日已签");
    if (cd && !cd.today_signed) undone.push("成长值签到");
    if (!rp.calendar || !rp.growth) {
        lines.push("ℹ️ 成长值签到:只抓到一半,打开 App 进「我的」把日历和领取都过一遍");
        undone.push("成长值签到(要补抓)");
    }

    if (undone.length) parts.push(`没完成:${undone.join("、")}`);
    saveStatus("ok", parts.join(" · ") || "已完成");
    $.msg($.name, undone.length ? "⚠️ 部分没完成" : gv ? "✅ 签到成功" : "✨ 今日已签到", lines.join("\n"));
}

// 原样重发存下的 App 请求
function replay(name, r) {
    return new Promise((resolve) => {
        $[r.method === "GET" ? "get" : "post"]({ url: r.url, headers: r.headers, body: r.body }, (err, resp, res) => {
            if (err) {
                $.log(`[ERROR] 重放 ${name} ${err}`);
                return resolve(null);
            }
            debug(`重放 ${name} → ${String(res).slice(0, 500)}`);
            const j = parseJSON(res);
            if (!j || String(j.code) !== "1") $.log(`[ERROR] 重放 ${name}: ${String(res).slice(0, 300)}`);
            resolve(j);
        });
    });
}

// 登录失效时返回 code 14「Not login.」
function isAuthFail(r) {
    return r && String(r.code) === "14";
}

// ─── 工具函数 ─────────────────────────────────────────────────────────────────
// 记录本次结果,供「签到汇总」:ok 正常 / cookie 需重新抓取 / fail 其他失败 / none 未使用
function saveStatus(s, msg) {
    msg = String(msg).slice(0, 100);
    const rec = { s, msg };
    // 同一天已有带奖励的成功记录时,再次运行得到的「今日已签」不覆盖它的奖励文字,只合并本次的其他字段
    let keep = null;
    if (s === "ok" && /^今日已/.test(msg)) {
        const old = parseJSON($.getdata(STATUS_KEY));
        if (old && old.s === "ok" && !/^今日已/.test(old.msg) && day(old.t) === day(Date.now())) keep = old;
    }
    checkinReport(STATUS_KEY, keep ? keepReward(keep, rec) : rec, { name: "高德地图", author: "MaYIHEI", run: "http://1.1.1.1/checkin/amap", open: "https://apps.apple.com/app/id461703208" });
}
// 保留当天带奖励的旧记录(状态、奖励文字、时间),合并本次的其他字段;本次没有的沿用旧值
function keepReward(old, rec) {
    const out = { s: old.s, msg: old.msg, t: old.t, asset: old.asset, exp: old.exp };
    for (const k in rec) if (rec[k] !== undefined && k !== "s" && k !== "msg") out[k] = rec[k];
    return out;
}
// 北京时间 YYYY-MM-DD
function day(t) {
    return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function parseJSON(s) {
    try { return JSON.parse(s); } catch (e) { return null; }
}
// 调试日志:BoxJS 设 amap_debug=true 才打印接口原始响应
function debug(content) {
    if (($.getdata(DEBUG_KEY) || "false") !== "true") return;
    $.log(`[DEBUG] ${content}`);
}
// 签到状态协议 v1:写本次结果,并把自己登记进公共索引 checkin_registry(Loon/Surge/QX/Stash 通用,不依赖 Env)
function checkinReport(key, rec, info) {
    const read = (k) => (typeof $prefs !== "undefined" ? $prefs.valueForKey(k) : $persistentStore.read(k));
    const write = (v, k) => (typeof $prefs !== "undefined" ? $prefs.setValueForKey(v, k) : $persistentStore.write(v, k));
    const registry = () => { try { return JSON.parse(read("checkin_registry") || "{}") || {}; } catch (e) { return {}; } };
    write(JSON.stringify(Object.assign({ v: 1, t: Date.now(), name: info.name, author: info.author }, rec)), key);
    const reg = registry();
    if (JSON.stringify(reg[key]) === JSON.stringify(info)) return;
    reg[key] = info;
    write(JSON.stringify(reg), "checkin_registry");
    if (!registry()[key]) console.log(`[checkin] ${key} 登记没写上,下次运行再补`);
}

// ─── 入口 ────────────────────────────────────────────────────────────────────
if (typeof $request !== "undefined" && !CHECKIN_RUN) {
    saveReplay();
    $.done({});
} else {
    (async () => {
        if (JSON.parse($.getdata(CLEAR_KEY) || "false")) {
            $.setdata("", KEY_REPLAY);
            $.setdata("false", CLEAR_KEY);
            $.msg($.name, "", "✅ 已清除抓取的请求,请重新抓取");
            return;
        }
        try {
            await main();
        } catch (e) {
            saveStatus("fail", String(e).slice(0, 40));
            $.msg($.name, "❌ 运行异常", `❌ ${String(e).slice(0, 200)}`);
        }
    })().finally(() => $.done());
}

// ─── Env（轻量版，兼容 Loon / Surge / QX / Stash）────────────────────────────
function Env(s) {
    this.name = s;
    this.isSurge = () => typeof $httpClient !== 'undefined';
    this.isQuanX = () => typeof $task !== 'undefined';
    this.isLoon = () => typeof $loon !== 'undefined';
    this.log = (...a) => console.log(a.join('\n'));
    this.msg = (t = this.name, s = '', b = '') => {
        if (this.isSurge() || this.isLoon()) $notification.post(t, s, b);
        else if (this.isQuanX()) $notify(t, s, b);
        console.log(['', '====📣' + t + '====', s, b].filter(Boolean).join('\n'));
    };
    this.getdata = (k) => {
        if (this.isSurge() || this.isLoon()) return $persistentStore.read(k);
        if (this.isQuanX()) return $prefs.valueForKey(k);
        return null;
    };
    this.setdata = (v, k) => {
        if (this.isSurge() || this.isLoon()) return $persistentStore.write(v, k);
        if (this.isQuanX()) return $prefs.setValueForKey(v, k);
        return false;
    };
    this.get = (req, cb) => this.send(req, 'GET', cb);
    this.post = (req, cb) => this.send(req, 'POST', cb);
    this.send = (req, method, cb) => {
        if (this.isSurge() || this.isLoon()) {
            const fn = method === 'POST' ? $httpClient.post : $httpClient.get;
            fn(req, (err, resp, data) => {
                if (resp) { resp.body = data; resp.statusCode = resp.status || resp.statusCode; }
                cb(err, resp, data);
            });
        } else if (this.isQuanX()) {
            req.method = method;
            $task.fetch(req).then(
                (r) => { r.status = r.statusCode; cb(null, r, r.body); },
                (e) => cb(e.error || e, null, null)
            );
        }
    };
    this.done = (v = {}) => { if (typeof $done !== 'undefined') $done(v); };
}
