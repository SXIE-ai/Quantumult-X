/*
#!name=微信读书·每日阅读奖励（Quantumult X 专用）
#!desc=每日检查并尝试领取微信读书阅读奖励；领奖后复查状态
#!author=TomCatXue / SXIE-ai (QX native compatibility fixes)
#!icon=https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/main/icons/weread.png

Version: 2026-12-15-qx2
仅读取QX本地 weread_auth_v2；只请求 i.weread.qq.com/login 与 /weekly/exchange。
QX原生API：$prefs、$task.fetch、$notify、console.log、$done。
请求体默认沿用旧版QX的JSON格式；USE_BASE64_BODY仅作为用户手动切换选项，默认false。
偏好：prefer_coin 1/false/card=优先体验卡，2/true/coin=优先书币；未设置仍默认书币。
任务可用URL的#参数：在脚本URL后、逗号前加 #prefer_coin=card；不依赖$argument。
示例：[task_local] 5 23 * * * https://脚本URL/wxds.js#prefer_coin=card, tag=微信读书阅读奖励, enabled=true
不要叠加相同定时任务。此脚本仅负责阅读时长/天数奖励，不是翻牌任务。
领奖POST网络结果不明时不自动重放；仅以领奖后只读查询返回awardStatus=2确认。
QX离线回归已测；实际服务端成功仍须真机核验。
*/

const AUTH_KEY = "weread_auth_v2";
const SCRIPT_VERSION = "2026-12-15-qx2";
const API = "https://i.weread.qq.com";
const PF = "weread_wx-2001-iap-2001-iphone";
// 默认保留原版在QX无$base64时的JSON请求行为；有经验证需要才改为true。
const USE_BASE64_BODY = false;
const PREFER_COIN_DEFAULT = "";

const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function sha256Uint8(bytes) {
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

    const n = bytes.length;
    const bitLen = n * 8;
    const padLen = (n % 64 < 56) ? (56 - n % 64) : (120 - n % 64);

    const padded = new Uint8Array(n + padLen + 8);
    padded.set(bytes);
    padded[n] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 4, bitLen >>> 0, false);
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296) >>> 0, false);

    const W = new Uint32Array(64);
    for (let off = 0; off < padded.length; off += 64) {
        const block = padded.subarray(off, off + 64);
        const bdv = new DataView(block.buffer, block.byteOffset, block.byteLength);
        for (let i = 0; i < 16; i++) W[i] = bdv.getUint32(i * 4, false);
        for (let i = 16; i < 64; i++) {
            const s0 = (W[i - 15] >>> 7 | W[i - 15] << 25) ^ (W[i - 15] >>> 18 | W[i - 15] << 14) ^ (W[i - 15] >>> 3);
            const s1 = (W[i - 2] >>> 17 | W[i - 2] << 15) ^ (W[i - 2] >>> 19 | W[i - 2] << 13) ^ (W[i - 2] >>> 10);
            W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
        }

        let [a, b, c, d, e, f, g, h] = H;
        for (let i = 0; i < 64; i++) {
            const S1 = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7);
            const ch = (e & f) ^ (~e & g);
            const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
            const S0 = (a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }

    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
    return out;
}

function strToBytes(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) { out.push(0xc0 | c >> 6, 0x80 | c & 0x3f); }
        else { out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 0x3f, 0x80 | c & 0x3f); }
    }
    return new Uint8Array(out);
}

function bytesToHex(bytes) {
    const hex = "0123456789abcdef";
    let s = "";
    for (let i = 0; i < bytes.length; i++) {
        s += hex[bytes[i] >> 4] + hex[bytes[i] & 0xf];
    }
    return s;
}

// ---------- base64（QX 没有内置 $base64） ----------
const B64C = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64EncodeBytes(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
        const b2 = i + 2 < bytes.length ? bytes[i + 2] : undefined;
        s += B64C[b0 >> 2];
        s += B64C[((b0 & 3) << 4) | ((b1 === undefined ? 0 : b1) >> 4)];
        s += b1 === undefined ? "=" : B64C[((b1 & 15) << 2) | ((b2 === undefined ? 0 : b2) >> 6)];
        s += b2 === undefined ? "=" : B64C[b2 & 63];
    }
    return s;
}

function b64DecodeToBytes(str) {
    const clean = String(str).replace(/[^A-Za-z0-9\+\/=]/g, "");
    const out = [];
    for (let i = 0; i < clean.length; i += 4) {
        const c0 = B64C.indexOf(clean[i]);
        const c1 = B64C.indexOf(clean[i + 1]);
        if (c0 < 0 || c1 < 0) break;
        const ch2 = clean[i + 2];
        const ch3 = clean[i + 3];
        const c2 = (ch2 === undefined || ch2 === "=") ? -1 : B64C.indexOf(ch2);
        const c3 = (ch3 === undefined || ch3 === "=") ? -1 : B64C.indexOf(ch3);
        out.push(((c0 << 2) | (c1 >> 4)) & 0xff);
        if (c2 >= 0) out.push((((c1 & 15) << 4) | (c2 >> 2)) & 0xff);
        if (c3 >= 0) out.push((((c2 & 3) << 6) | c3) & 0xff);
    }
    return new Uint8Array(out);
}

function bytesToStr(bytes) {
    let s = "";
    let i = 0;
    while (i < bytes.length) {
        const c = bytes[i++];
        if (c < 0x80) {
            s += String.fromCharCode(c);
        } else if (c >= 0xc0 && c < 0xe0) {
            s += String.fromCharCode(((c & 0x1f) << 6) | (bytes[i++] & 0x3f));
        } else if (c >= 0xe0 && c < 0xf0) {
            s += String.fromCharCode(((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
        } else {
            const cp = ((c & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
            const v = cp - 0x10000;
            s += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
        }
    }
    return s;
}

function hmacSha256(keyStr, dataStr) {
    const key = strToBytes(keyStr);
    const data = strToBytes(dataStr);

    let K = key;
    if (K.length > 64) {
        K = sha256Uint8(K);
    } else if (K.length < 64) {
        const pad = new Uint8Array(64);
        pad.set(K);
        K = pad;
    }

    const iPad = new Uint8Array(64), oPad = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
        iPad[i] = K[i] ^ 0x36;
        oPad[i] = K[i] ^ 0x5c;
    }

    const inner = new Uint8Array(64 + data.length);
    inner.set(iPad);
    inner.set(data, 64);
    const innerHash = sha256Uint8(inner);

    const outer = new Uint8Array(64 + 32);
    outer.set(oPad);
    outer.set(innerHash, 64);
    return sha256Uint8(outer);
}

function hmacSha256Hex(keyStr, dataStr) {
    return bytesToHex(hmacSha256(keyStr, dataStr));
}

const WE_READ_TABLE_HEX = "34ca55401db693c63130293532a7b811c2b516fa8bb124a4109004e908f83b8a9c8c44f9bc5c69e2a1dad2d37589f71e2d5056d77253bf22fb200f012e45876e6648f2e0cdfe67a943f49451cea54aee13268eccaa33145d0e39bbcf912b814dea99ec1a2c85c5d936744b18e1f13d9d419fb4170dd64cbedcaf972877f062ff71c1c8278f6c68a89be6591c1b1209984e3f063700ba1f0a192fc9d5d057496ffd25e4610c42cb96645fdbad60238d9a6dc3c45e3eb9926abd5b077f7695ed4fab847a80e778c7e5eb73836bfc38467d4765b352633a05d1efa3a6de9e3c02aeb27ba0f6f32ac0ac86035a540bf582d47ee3dfb0d8dd21e87c88a2795870b715";
const WE_READ_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
    WE_READ_TABLE[i] = parseInt(WE_READ_TABLE_HEX.substr(i * 2, 2), 16);
}

function subBytes(str) {
    const b = strToBytes(str);
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) {
        out[i] = WE_READ_TABLE[b[i]];
    }
    return out;
}

function simRotateBytes(arr, shift) {
    const L = arr.length;
    if (L === 0) return new Uint8Array(0);
    const dest = new Uint8Array(L);
    let curr = shift;
    for (let i = 0; i < L; i++) {
        dest[curr % L] = arr[i];
        curr++;
    }
    return dest;
}

function xorSumBytes(arr) {
    let res = 0;
    for (let i = 0; i < arr.length; i++) res ^= arr[i];
    return res;
}

function compareByteArrays(a, b) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
}

function computeLoginSignature(refreshToken, deviceId, body) {
    let random = body.random;
    let ts = body.timestamp;
    let logoToken = "5ecdcfd7f";

    const s0 = subBytes(String(ts));
    const s1 = subBytes(String(random));
    const s2 = subBytes(logoToken);
    const s3 = subBytes(deviceId);
    const s4 = strToBytes("5a6f1");
    const s5 = subBytes(refreshToken);

    const list = [s0, s1, s2, s3, s4, s5];
    list.sort(compareByteArrays);

    let totalLen = 0;
    for (let i = 0; i < list.length; i++) totalLen += list[i].length;
    const concat = new Uint8Array(totalLen);
    let off = 0;
    for (let i = 0; i < list.length; i++) {
        concat.set(list[i], off);
        off += list[i].length;
    }

    const shift1 = xorSumBytes(concat) % 11;
    const rot1 = simRotateBytes(concat, shift1);

    const hash1Hex = bytesToHex(sha256Uint8(rot1));
    const hex1Ascii = strToBytes(hash1Hex);

    const shift2 = xorSumBytes(hex1Ascii) % 11;
    const rot2 = simRotateBytes(hex1Ascii, shift2);

    return bytesToHex(sha256Uint8(rot2));
}

// QX 原生运行时；不依赖 Surge/Loon 全局，不输出请求体、令牌或原始异常。
const TITLE = "微信读书 · 阅读奖励";
let refreshAttempted = false;

function log(message) { console.log("[WeRead QX " + SCRIPT_VERSION + "] " + message); }
function notify(subtitle, message) { $notify(TITLE, subtitle, message); }
function text(value) {
    return typeof value === "string" ? value.trim() :
        (typeof value === "number" && isFinite(value) ? String(value) : "");
}
function parseObject(raw) {
    try {
        let value = JSON.parse(raw);
        return value && typeof value === "object" && !Array.isArray(value) ? value : null;
    } catch (_) { return null; }
}
function getAuth() {
    let raw = $prefs.valueForKey(AUTH_KEY);
    return raw ? parseObject(raw) : null;
}
function base64Decode(raw) {
    let value = raw.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
    if (!value || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 === 1) return "";
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bits = 0, count = 0, encoded = "";
    for (let i = 0; i < value.length; i++) {
        if (value.charAt(i) === "=") break;
        bits = (bits << 6) | alphabet.indexOf(value.charAt(i));
        count += 6;
        if (count >= 8) {
            count -= 8;
            encoded += "%" + ("0" + ((bits >> count) & 255).toString(16)).slice(-2);
        }
    }
    try { return decodeURIComponent(encoded); } catch (_) { return ""; }
}
function encode(obj) {
    const serialized = JSON.stringify(obj);
    return USE_BASE64_BODY ? b64EncodeBytes(strToBytes(serialized)) : serialized;
}
function decode(raw) {
    if (typeof raw !== "string" || !raw) return null;
    return parseObject(raw) || parseObject(bytesToStr(b64DecodeToBytes(raw)));
}
function getHeaders(auth) {
    let headers = {
        "Content-Type": "application/json", "Accept": "*/*",
        "User-Agent": auth.ua || "WeRead", "channelid": auth.channelid || "AppStore",
        "basever": auth.basever || "", "v": auth.basever || "", "vid": String(auth.vid)
    };
    if (text(auth.skey)) headers.skey = text(auth.skey);
    return headers;
}
async function post(url, body, headers) {
    let started = Date.now();
    // 仅调用本脚本的两个固定官方接口；不接受参数覆盖URL/主机。
    if (url !== API + "/login" && url !== API + "/weekly/exchange") throw new Error("UNEXPECTED_URL");
    let path = url === API + "/login" ? "/login" : "/weekly/exchange";
    try {
        const response = await $task.fetch({ url: url, method: "POST", headers: headers, body: body });
        const status = Number(response.statusCode) || 0;
        log("POST " + path + " → HTTP " + status + " · " + (Date.now() - started) + "ms");
        return { status: status, body: typeof response.body === "string" ? response.body : "" };
    } catch (_) {
        log("POST " + path + " 请求失败 · " + (Date.now() - started) + "ms（不回显原始错误）");
        // 失败不自动重发领奖POST，避免网络结果不明确时重复领取。
        throw new Error("NETWORK_FAILURE");
    }
}
function isAuthFailure(response) { return response.status === 401 || response.status === 499; }
function businessFailed(data) {
    if (!data || data.success === false) return true;
    // 只识别明确的错误字段，不臆测通用code字段的语义。
    return ["errcode", "errCode", "errorCode"].some(key => {
        if (data[key] === undefined || data[key] === null || data[key] === "") return false;
        let value = Number(data[key]);
        return !isFinite(value) || value !== 0;
    });
}
function resolvePreferCoin(raw) {
    let value = String(raw == null ? "" : raw).trim().replace(/^(select|input|switch),/i, "").trim();
    const card = value === "1" || value === "false" || value === "card";
    return { preferCoin: !card, firstType: card ? 1 : 2, secondType: card ? 2 : 1 };
}
function getPreferCoin() {
    let value = $prefs.valueForKey("prefer_coin");
    if (value === null || value === undefined || value === "") value = $prefs.valueForKey("weread_prefer_coin");
    if (value === null || value === undefined || value === "") value = PREFER_COIN_DEFAULT;
    return value;
}
function parseAndStorePrefs() {
    const source = typeof $environment !== "undefined" && $environment ? String($environment.sourcePath || "") : "";
    const index = source.indexOf("#");
    if (index < 0) return;
    let preference;
    source.slice(index + 1).split("&").forEach(pair => {
        const eq = pair.indexOf("=");
        if (eq < 1) return;
        try {
            const key = decodeURIComponent(pair.slice(0, eq));
            const value = decodeURIComponent(pair.slice(eq + 1)).trim().toLowerCase();
            if (key === "prefer_coin") preference = value;
        } catch (_) { log("忽略无法解析的任务参数。"); }
    });
    if (preference === undefined) return;
    if (["1", "2", "true", "false", "card", "coin"].indexOf(preference) < 0) {
        log("忽略无效的奖励偏好，保留已有设置。"); return;
    }
    const value = resolvePreferCoin(preference).preferCoin ? "2" : "1";
    if (!$prefs.setValueForKey(value, "prefer_coin")) throw new Error("PREF_WRITE_FAILED");
    log("奖励偏好已保存：" + (value === "1" ? "优先体验卡" : "优先书币"));
}
async function tryRefreshLogin(auth) {
    if (!text(auth.refreshToken) || !text(auth.deviceId)) {
        log("跳过自动换票：换票字段未补齐。"); return null;
    }
    const timestamp = Math.floor(Date.now() / 1000);
    const random = Math.floor(Math.random() * 999999999);
    const body = {
        random: random, deviceId: text(auth.deviceId), refCgi: "", deviceName: auth.deviceName || "iPhone",
        signature: computeLoginSignature(text(auth.refreshToken), text(auth.deviceId), { random: random, timestamp: timestamp }),
        refreshToken: text(auth.refreshToken), wxToken: 1, timestamp: timestamp,
        inBackground: 0, deviceToken: auth.deviceToken || ""
    };
    log("尝试自动换票（不输出签名与凭据）。");
    const response = await post(API + "/login", encode(body), {
        "Content-Type": "application/json", "Accept": "*/*",
        "User-Agent": auth.ua || "WeRead/10.2.1 (iPhone; iOS 26.6.1; Scale/3.00)",
        "channelid": auth.channelid || "AppStore", "basever": auth.basever || "10.2.1", "v": auth.basever || "10.2.1"
    });
    if (response.status !== 200) { log("自动换票未成功，保留原有凭据。"); return null; }
    const data = decode(response.body);
    if (businessFailed(data) || !text(data.vid) || !text(data.skey)) {
        log("换票响应缺少有效认证字段，保留原有凭据。"); return null;
    }
    if (text(data.vid) !== text(auth.vid)) throw new Error("ACCOUNT_CHANGED");
    const current = getAuth();
    if (!current || text(current.vid) !== text(auth.vid) ||
        (text(current.deviceId) && text(current.deviceId) !== text(auth.deviceId))) throw new Error("ACCOUNT_CHANGED");
    let updated = Object.assign({}, auth, current);
    // 保留原版换票成功后补齐请求元数据的行为。
    updated.basever = updated.basever || "10.2.1";
    updated.channelid = updated.channelid || "AppStore";
    updated.ua = updated.ua || "WeRead/10.2.1 (iPhone; iOS 26.6.1; Scale/3.00)";
    updated.vid = text(data.vid);
    updated.skey = text(data.skey);
    ["accessToken", "refreshToken", "openId"].forEach(key => { if (text(data[key])) updated[key] = text(data[key]); });
    // 真实翻牌Cookie优先，不将App skey擅自充当Web票据。
    if (!updated.wrSkey && text(data.accessToken)) {
        updated.wrVid = updated.vid; updated.wrSkey = text(data.accessToken);
    }
    updated.authTime = Date.now();
    if (!$prefs.setValueForKey(JSON.stringify(updated), AUTH_KEY)) throw new Error("AUTH_WRITE_FAILED");
    log("自动换票已保存，下一次请求使用新认证。");
    return updated;
}
async function exchangeWithAuth(state, body) {
    const current = getAuth();
    if (!current || text(current.vid) !== text(state.auth.vid)) throw new Error("ACCOUNT_CHANGED");
    let response = await post(API + "/weekly/exchange", encode(body), getHeaders(state.auth));
    if (isAuthFailure(response) && !refreshAttempted) {
        refreshAttempted = true;
        const refreshed = await tryRefreshLogin(state.auth);
        if (refreshed) {
            state.auth = refreshed;
            response = await post(API + "/weekly/exchange", encode(body), getHeaders(state.auth));
        }
    }
    if (isAuthFailure(response) && text(state.auth.skey)) {
        // 沿用原脚本的无skey兼容尝试，最多一次；只改当前运行副本。
        const noSkey = Object.assign({}, state.auth);
        delete noSkey.skey;
        log("认证失败，尝试一次不携带skey的兼容请求；不删除本地认证。");
        response = await post(API + "/weekly/exchange", encode(body), getHeaders(noSkey));
        if (response.status === 200) state.auth = noSkey;
    }
    return response;
}
function queryPayload() {
    return { awardLevelId: 0, unread: 1, isExchangeAward: 0, pf: PF, awardChoiceType: 0 };
}
function readAwards(response) {
    if (response.status !== 200) return null;
    const data = decode(response.body);
    if (businessFailed(data)) return null;
    if (!Array.isArray(data.readtimeAwards) && !Array.isArray(data.readdayAwards)) return null;
    let awards = [];
    [["readtimeAwards", "阅读时长"], ["readdayAwards", "阅读天数"]].forEach(group => {
        const list = Array.isArray(data[group[0]]) ? data[group[0]] : [];
        list.forEach(item => {
            if (item && typeof item === "object" && !Array.isArray(item)) awards.push(Object.assign({}, item, { _src: group[1] }));
        });
    });
    return { data: data, awards: awards };
}
function reportRequestFailure(response) {
    if (isAuthFailure(response)) {
        notify("认证请求未通过", "HTTP " + response.status + "；本地凭据已保留。请在App确认登录状态，需要时再重新捕获。");
    } else {
        notify("查询未完成", "HTTP " + response.status + "；本地凭据已保留，本次未发起领奖。");
    }
}
async function runClaim() {
    const auth = getAuth();
    if (!auth || !text(auth.vid)) {
        notify("缺少可用的本地认证", "请先启用Cookie捕获并打开微信读书；已有损坏记录不会被自动删除。"); return;
    }
    let state = { auth: auth };
    const preference = resolvePreferCoin(getPreferCoin());
    log("奖励偏好：" + (preference.preferCoin ? "优先书币" : "优先体验卡"));
    const response = await exchangeWithAuth(state, queryPayload());
    if (response.status !== 200) { reportRequestFailure(response); return; }
    const parsed = readAwards(response);
    if (!parsed) {
        notify("奖励列表无法确认", "响应格式异常或服务端返回业务错误；未发起领奖，未输出原始响应。"); return;
    }
    const readingMin = Math.floor((Number(parsed.data.readingTime) || 0) / 60);
    const readingDay = Number(parsed.data.readingDay) || 0;
    const reading = "本周阅读 " + readingMin + " 分钟 · " + readingDay + " 天";
    let attempts = [], already = 0, locked = 0, unavailable = 0;
    for (const item of parsed.awards) {
        const status = Number(item.awardStatus);
        if (status === 2) { already++; continue; }
        if (status === 0) { locked++; continue; }
        if (status !== 1 || !text(item.awardLevelId)) { unavailable++; continue; }
        const choices = Array.isArray(item.awardChoices) ? item.awardChoices.filter(x => x && typeof x === "object") : [];
        const choice = choices.find(x => Number(x.choiceType) === preference.firstType && Number(x.canChoice) === 1)
            || choices.find(x => Number(x.choiceType) === preference.secondType && Number(x.canChoice) === 1);
        if (!choice) { unavailable++; continue; }
        const label = item._src + "·" + (Number(choice.choiceType) === 1 ? "体验卡" : "书币");
        let attempt = { source: item._src, id: String(item.awardLevelId), label: label, failed: false };
        attempts.push(attempt);
        log("发起领奖：" + label + "（结果将复查，不输出凭据）。");
        try {
            const result = await exchangeWithAuth(state, {
                unread: 1, awardChoiceType: choice.choiceType, awardLevelId: item.awardLevelId,
                isExchangeAward: 1, pf: PF
            });
            if (result.status !== 200) {
                // 5xx等可能已提交，不自动重发；仅4xx明确拒绝归为失败。
                attempt.failed = result.status >= 400 && result.status < 500;
                if (isAuthFailure(result)) break;
            } else {
                const resultData = decode(result.body);
                attempt.failed = resultData ? businessFailed(resultData) : false;
            }
        } catch (error) {
            if (error.message !== "NETWORK_FAILURE") throw error;
            log("领奖请求结果不明，停止后续领取，改为查询确认。");
            break;
        }
    }
    if (!attempts.length) {
        const subtitle = unavailable ? "暂无可自动领取项" : "本次无需领取";
        notify(subtitle, reading + "\n已领取档位 " + already + " · 未达标 " + locked + " · 其他/不可选 " + unavailable);
        return;
    }
    // isExchangeAward=0的只读复查；HTTP200本身不作为到账证据。
    let verified = null;
    try { verified = readAwards(await exchangeWithAuth(state, queryPayload())); }
    catch (error) {
        if (error.message !== "NETWORK_FAILURE") throw error;
        log("领奖后复查未完成，不将不明结果报告为成功。");
    }
    let confirmed = [], failed = 0, unknown = 0;
    attempts.forEach(attempt => {
        const item = verified && verified.awards.find(x => x._src === attempt.source && String(x.awardLevelId) === attempt.id);
        if (item && Number(item.awardStatus) === 2) confirmed.push(attempt.label);
        else if (attempt.failed) failed++;
        else unknown++;
    });
    const summary = "复查已领取 " + confirmed.length + " · 失败 " + failed + " · 待确认 " + unknown;
    const subtitle = failed || unknown ? "领取结果需留意" : "领取状态已确认";
    let lines = [summary, reading];
    if (confirmed.length) lines.push(confirmed.join("、"));
    if (unknown) lines.push("待确认项不会自动重发，请以App奖励状态为准。");
    if (unavailable) lines.push("另有 " + unavailable + " 个档位当前不可自动选择。");
    notify(subtitle, lines.join("\n"));
}
async function main() {
    try {
        log("开始运行；默认优先书币，沿用原有prefer_coin设置。");
        parseAndStorePrefs();
        await runClaim();
    } catch (error) {
        const messages = {
            NETWORK_FAILURE: "网络请求未完成；未自动重发不明确的领奖请求，凭据已保留。",
            ACCOUNT_CHANGED: "运行期间检测到账号不一致或本地认证变化，已停止，避免混用凭据。",
            AUTH_WRITE_FAILED: "新凭据写入失败，已停止；请检查QX存储权限。",
            PREF_WRITE_FAILED: "奖励偏好保存失败，已停止；请检查QX存储权限。"
        };
        const message = error && messages[error.message] || "执行异常，已停止；未输出可能包含凭据的原始错误。";
        try { notify("本次运行未完成", message); } catch (_) { log("通知发送失败。"); }
    } finally {
        $done({});
    }
}
// 仅用于QX定时/手动任务，不作为重写捕获脚本运行。
if (typeof module === "undefined" || !module.exports) { main(); }
