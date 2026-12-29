// 中国联通自动签到 + 话费红包余额显示
// 基于 Todd-Zhangt 的 unicom_signin.js 修改：签到后查询红包余额一并通知。
// 余额接口：POST act.10010.com/SigninApp/convert/getTelephone -> data.telephone
// 登录态复用 unicom-capture.js 抓取存下的请求（unicom_grab_reqs_v1），不外发。
//
// QX 配置：
// [rewrite_local]（抓签到 Cookie，抓完可关）
// ^https?:\/\/activity\.10010\.com\/ url script-request-header <本脚本URL>
// [task_local]
// 30 8 * * * <本脚本URL>, tag=中国联通签到, enabled=true
// [MITM]
// hostname = activity.10010.com, act.10010.com

const NAME = '中国联通签到';
const STORE_KEY = 'unicom_cookie_v1';
const GRAB_KEY = 'unicom_grab_reqs_v1';
const SIGN_URL = 'https://activity.10010.com/sixPalaceGridTurntableLottery/signin/daySign';

// ---- 模式1：rewrite 抓包时自动保存 Cookie ----
if (typeof $request !== 'undefined' && $request) {
  var hdrs = $request.headers || {};
  var ck = '';
  Object.keys(hdrs).forEach(function (k) {
    if (k.toLowerCase() === 'cookie') ck = hdrs[k];
  });
  if (ck) {
    $prefs.setValueForKey(ck, STORE_KEY);
    $notify(NAME, 'Cookie 已保存', '下次任务运行将自动使用新 Cookie');
  }
  $done({});
} else {
  main();
}

function queryBalance() {
  // 复用抓取脚本存下的 getTelephone 请求（含真实请求头）
  var list = [];
  try { list = JSON.parse($prefs.valueForKey(GRAB_KEY) || '[]'); } catch (e) { list = []; }
  var it = null;
  for (var i = 0; i < list.length; i++) {
    if ((list[i].url || '').indexOf('/convert/getTelephone') > -1) { it = list[i]; break; }
  }
  if (!it) return Promise.resolve(null);
  return $task.fetch({
    url: it.url,
    method: it.method || 'POST',
    headers: it.headers || {},
    body: it.body || ''
  }).then(function (res) {
    var d = JSON.parse(res.body);
    if (d && d.data && d.data.telephone !== undefined) {
      var bal = parseFloat(d.data.telephone);
      var extra = '';
      if (d.data.needexpNumber) extra = '，其中 ' + d.data.needexpNumber + ' 元将到期';
      return '话费红包余额 ' + bal.toFixed(2) + ' 元' + extra;
    }
    return null;
  }).catch(function () { return null; });
}

function main() {
  var cookie = $prefs.valueForKey(STORE_KEY) || '';
  if (!cookie) {
    $notify(NAME, '请先抓包', '打开联通 App 进入积分界面触发一次请求');
    $done();
    return;
  }
  $task.fetch({
    url: SIGN_URL,
    method: 'POST',
    headers: {
      'Host': 'activity.10010.com',
      'Accept': 'application/json, text/plain, */*',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Origin': 'https://img.client.10010.com',
      'Referer': 'https://img.client.10010.com/',
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) ' +
        'AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
        'unicom{version:iphone_c@12.1000};ltst;OSVersion/26.4.2',
      'Cookie': cookie
    },
    body: 'shareCl=&shareCode='
  }).then(function (res) {
    var title = '', body = '';
    try {
      var d = JSON.parse(res.body);
      if (d.code === '0000') {
        var info = d.data || {};
        title = info.statusDesc || '签到成功';
        body = info.redSignMessage || '';
      } else {
        title = '签到失败';
        body = 'code=' + d.code + ' ' + (d.desc || '');
      }
    } catch (e) {
      title = '解析失败';
      body = res.body.slice(0, 80);
    }
    return queryBalance().then(function (bal) {
      if (bal) body = body ? body + '\n' + bal : bal;
      $notify(NAME, title, body);
      $done();
    });
  }, function (err) {
    $notify(NAME, '网络错误', err.error || '');
    $done();
  });
}
