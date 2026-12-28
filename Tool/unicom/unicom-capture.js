// 联通签到福利中心抢兑 - 请求抓取（只存 QX 本地 $prefs，不外发）
// 配合 unicom-grab.snippet 使用：打开签到/福利中心页面时自动记录 act.10010.com 请求，
// 供后续抢兑脚本在本机复用登录态。通知只显示接口路径，不含参数与令牌。
const KEY = 'unicom_grab_reqs_v1';
try {
  const url = $request.url || '';
  const path = url.split('?')[0];
  let list = [];
  try { list = JSON.parse($prefs.valueForKey(KEY) || '[]'); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  const item = {
    t: Date.now(),
    method: $request.method || 'GET',
    url: url,
    headers: $request.headers || {},
    body: typeof $request.body === 'string' ? $request.body.slice(0, 20000) : ''
  };
  const idx = list.findIndex(x => x && x.method === item.method && (x.url || '').split('?')[0] === path);
  const isNew = idx < 0;
  if (isNew) list.push(item); else list[idx] = item;
  while (list.length > 60) list.shift();
  $prefs.setValueForKey(JSON.stringify(list), KEY);
  console.log('[unicom-capture] ' + item.method + ' ' + path + ' total=' + list.length);
  if (isNew) $notify('联通抢兑抓取', '新增接口（共 ' + list.length + ' 个）', item.method + ' ' + path.replace(/^https?:\/\/[^/]+/, ''));
} catch (e) {
  console.log('[unicom-capture] error: ' + e);
}
$done({});
