// 联通签到话费红包抢兑（Quantumult X 定时任务）
// 模式：#mode=prep  场次前 2 分钟抓奖品列表并验 Cookie（失效才通知）
//       #mode=grab  整点直接兑换，10 -> 5 -> 3 兜底，抢到任意一张停
// 登录态来自 unicom-capture.js 存入 $prefs 的请求头，只在本机使用，不外发。
const REQ_KEY = 'unicom_grab_reqs_v1';
const CACHE_KEY = 'unicom_grab_cache_v1';
const DONE_KEY = 'unicom_grab_done_v1';
const AMOUNTS = [10, 5, 3];

function mode() {
  try {
    if (typeof UNICOM_MODE !== 'undefined') return UNICOM_MODE;
    const v = ($environment && $environment.variables) || {};
    return v.mode || 'grab';
  } catch (e) { return 'grab'; }
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function sessionKey(d) {
  const h = d.getHours() < 12 ? 10 : 18;
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + ' ' + h + ':00';
}
function captured() {
  let list = [];
  try { list = JSON.parse($prefs.valueForKey(REQ_KEY) || '[]'); } catch (e) {}
  return list.filter(x => (x.url || '').indexOf('/new_convert/prizeList') > -1)[0] || null;
}
function headersOf(it) {
  const h = {};
  Object.keys(it.headers || {}).forEach(k => {
    if (!/^(host|content-length|connection)$/i.test(k)) h[k] = it.headers[k];
  });
  h['Content-Type'] = 'application/x-www-form-urlencoded';
  return h;
}
async function post(it, path, body) {
  const origin = it.url.split('/SigninApp/')[0];
  const resp = await $task.fetch({
    url: origin + '/SigninApp' + path, method: 'POST',
    headers: headersOf(it), body: body, opts: { policy: 'direct' }
  });
  let j = null;
  try { j = JSON.parse(resp.body); } catch (e) {}
  return { http: resp.statusCode, j: j };
}
async function prep(it) {
  const r = await post(it, '/new_convert/prizeList', 'prizeCategory=0');
  const d = r.j && r.j.data && r.j.data.datails;
  if (!r.j || r.j.status !== '0000' || !d || !d.tabItems) {
    $notify('联通抢兑', 'Cookie 可能已过期', '打开联通 App 签到页刷新一下，抓取会自动更新登录态');
    console.log('[unicom-grab] prep bad status=' + (r.j && r.j.status));
    return null;
  }
  const cache = { t: Date.now(), tabs: d.tabItems.map(t => ({
    time: t.time, state: t.state,
    items: (t.timeLimitQuanListData || []).map(a => ({
      mp: a.market_price, pid: a.product_id, tc: a.type_code, pct: a.percentage
    }))
  })) };
  $prefs.setValueForKey(JSON.stringify(cache), CACHE_KEY);
  console.log('[unicom-grab] prep ok tabs=' + cache.tabs.map(t => t.time + '/' + t.state).join(','));
  return cache;
}
async function exchange(it, item) {
  const body = 'product_id=' + encodeURIComponent(item.pid) +
               '&typeCode=' + encodeURIComponent(item.tc || '');
  const r = await post(it, '/convert/prizeConvert', body);
  if (!r.j || r.j.status !== '0000' || !r.j.data || !r.j.data.uuid) {
    return { ok: false, stage: 'convert', status: r.j && r.j.status, msg: r.j && r.j.msg };
  }
  const uuid = r.j.data.uuid;
  for (let i = 0; i < 3; i++) {
    await sleep(2000);
    const q = await post(it, '/convert/prizeConvertResult', 'uuid=' + encodeURIComponent(uuid));
    const st = q.j && q.j.status;
    if (st === '0000') return { ok: true, status: st };
    if (st === '0032' || st === '0026') return { ok: false, risk: true, stage: 'result', status: st, msg: q.j.msg };
    if (st !== '0053') return { ok: false, stage: 'result', status: st, msg: q.j && q.j.msg };
  }
  return { ok: false, stage: 'result', status: '0053', msg: '处理中超时' };
}
(async () => {
  try {
    const it = captured();
    if (!it) {
      $notify('联通抢兑', '还没抓到登录态', '先打开联通 App 签到福利中心一次');
      $done(); return;
    }
    if (mode() === 'prep') { await prep(it); $done(); return; }
    const key = sessionKey(new Date());
    if (($prefs.valueForKey(DONE_KEY) || '').indexOf(key) === 0) {
      console.log('[unicom-grab] already done ' + key); $done(); return;
    }
    let cache = null;
    try { cache = JSON.parse($prefs.valueForKey(CACHE_KEY) || 'null'); } catch (e) {}
    if (!cache || Date.now() - cache.t > 15 * 60 * 1000) cache = await prep(it);
    if (!cache) { $done(); return; }
    const tab = cache.tabs.filter(t => t.time.indexOf(key.split(' ')[0]) === 0 &&
      t.time.indexOf(' ' + key.split(' ')[1]) > -1)[0] || cache.tabs[cache.tabs.length - 1];
    const results = [];
    for (const amt of AMOUNTS) {
      const item = (tab.items || []).filter(a => Number(a.mp) === amt)[0];
      if (!item) { results.push(amt + '元:无此档'); continue; }
      const r = await exchange(it, item);
      console.log('[unicom-grab] ' + amt + ' -> ' + JSON.stringify(r));
      if (r.ok) {
        $prefs.setValueForKey(key + ' ' + amt, DONE_KEY);
        $notify('联通抢兑成功', '抢到 ' + amt + ' 元话费充值抵扣券', '到【我的礼包】激活使用');
        $done(); return;
      }
      results.push(amt + '元:' + (r.msg || r.status || '失败'));
      if (r.risk) {
        $notify('联通抢兑', '触发风控，已停止', '打开联通 App 手动兑换一次再观察');
        $done(); return;
      }
      await sleep(300);
    }
    $notify('联通抢兑', '本场没抢到', results.join('；'));
  } catch (e) {
    console.log('[unicom-grab] error ' + (e && e.error || e));
    $notify('联通抢兑', '脚本出错', String(e && e.error || e).slice(0, 80));
  }
  $done();
})();
