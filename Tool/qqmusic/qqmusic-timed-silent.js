// QQ音乐定时金币 · 静默包装
// 原脚本支持 merge 静默开关(只写日志不弹通知),但 QX 任务传不了参数,
// 这里先把开关打开,再加载原脚本运行。金币照常领,通知不弹。
// 原脚本走 jsDelivr CDN(raw.githubusercontent 会 429 限流),失败再试 raw。
// 恢复原样:任务行改回原脚本地址即可。
var $argument = { merge: true };
var SOURCES = [
  "https://cdn.jsdelivr.net/gh/MaYIHEI/paperclip@main/app/qqmusic/qqmusic.js",
  "https://raw.githubusercontent.com/SXIE-ai/Quantumult-X/main/Tool/qqmusic/qqmusic.js"
];
function load(i) {
  if (i >= SOURCES.length) {
    console.log("静默包装:原脚本两个来源都加载失败");
    $notify("QQ音乐", "定时金币静默包装加载失败", "原脚本来源不可用,详情见日志");
    $done();
    return;
  }
  $task.fetch({ url: SOURCES[i] }).then(function (r) {
    if (r.statusCode === 200 && r.body && r.body.indexOf("QQ音乐") !== -1) {
      eval(r.body);
    } else {
      console.log("静默包装:来源 " + i + " 返回 " + r.statusCode + ",换下一个");
      load(i + 1);
    }
  }).catch(function (e) {
    console.log("静默包装:来源 " + i + " 请求失败 " + e + ",换下一个");
    load(i + 1);
  });
}
load(0);
