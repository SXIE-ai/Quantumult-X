// QQ音乐定时金币 · 静默包装
// 原脚本支持 merge 静默开关(只写日志不弹通知),但 QX 任务传不了参数,
// 这里先把开关打开,再加载原脚本运行。金币照常领,通知不弹。
// 恢复原样:任务行改回原脚本地址即可。
var $argument = { merge: true };
$task.fetch({ url: "https://raw.githubusercontent.com/MaYIHEI/paperclip/refs/heads/main/app/qqmusic/qqmusic.js" }).then(function (r) {
  eval(r.body);
}).catch(function (e) {
  console.log("静默包装加载原脚本失败: " + e);
  $notify("QQ音乐", "定时金币静默包装加载失败", String(e));
  $done();
});
