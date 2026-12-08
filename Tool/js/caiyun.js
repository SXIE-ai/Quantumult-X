// 2024-09-05 11:06:15 (兼容改写版)
const url = $request.url || "";
let obj = null;

try {
  obj = JSON.parse($response.body || "{}");
} catch (e) {
  $done({});
}

if (url.indexOf("/api.caiyunapp.com/v1/activity") !== -1) {
  if (url.indexOf("&type_id=A03&") !== -1) {
    // 底栏控制项目 主页图标 天气助手 彩云ai
    if (obj && obj.interval) {
      obj.interval = 2592000; // 30天===2592000秒
    }
    if (obj && Array.isArray(obj.activities) && obj.activities.length > 0) {
      for (let i = 0; i < obj.activities.length; i++) {
        const item = obj.activities[i];
        if (item && item.name && item.type && item.feature) {
          item.feature = false;
        }
      }
    }
  } else {
    // 其他请求
    obj = { status: "ok", activities: [{ items: [] }] };
  }
} else if (url.indexOf("/wrapper.cyapi.cn/v1/activity") !== -1) {
  // 彩云推广
  if (url.indexOf("&type_id=A03&") !== -1) {
    // 天气助手 彩云ai
    if (obj && obj.interval) {
      obj.interval = 2592000; // 30天===2592000秒
    }
    if (obj && Array.isArray(obj.activities) && obj.activities.length > 0) {
      obj.activities = [];
    }
  } else {
    // 其他请求
    obj = { status: "ok", activities: [{ items: [] }] };
  }
}

$done({ body: JSON.stringify(obj) });
