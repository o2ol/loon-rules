/* ============================================================================
 * 花生日记 · 抓 H5 活动 token（Loon http-response）
 *
 * 拦截 POST https://hsrjh5.huashengjia100.com/api/h5-rest/actEveryDay/enter
 *   token 在请求头里；响应体里如果带手机号，就拿来做账号标识。
 * 写进呆呆面板变量 HSRJ（一个号一条，备注记手机号 / token 尾号），
 * 配套脚本「other/花生日记.py」：变量值是裸 token 时走直填模式，不登录不碰设备。
 *
 * 覆盖规则（同 shmedia 插件）：
 *   备注里有这个手机号（完整或 131****7668 掩码都认）→ 覆盖那条的值
 *   没有手机号时按 token 后 8 位匹配备注
 *   都没命中 → 新增一条同名变量（面板同名多行注入时会用 & 合并）
 *   认不出账号（无手机号且无同名备注）→ 照常新增，备注写 token 尾号
 * ========================================================================== */

var FIELDS = ['dd_host', 'dd_app_id', 'dd_app_secret', 'notify', 'self_test'];
var ALIAS = {
  dd_host: ['dd_host', 'host', 'panel_host', 'arg1'],
  dd_app_id: ['dd_app_id', 'app_key', 'client_id', 'cid', 'panel_key', 'arg2'],
  dd_app_secret: ['dd_app_secret', 'app_secret', 'client_secret', 'secret', 'panel_secret', 'arg3'],
  notify: ['notify', 'arg4'],
  self_test: ['self_test', 'selftest', 'arg5']
};
var DEF = { dd_host: '', dd_app_id: '', dd_app_secret: '', notify: 'true', self_test: 'false' };

var ENV = 'HSRJ';
var TAG = '花生日记';

var CFG = {};
(function () {
  var arg = (typeof $argument !== 'undefined' && $argument) ? $argument : null;
  for (var i = 0; i < FIELDS.length; i++) {
    var name = FIELDS[i];
    var val;
    var keys = ALIAS[name];
    for (var j = 0; j < keys.length; j++) {
      if (!arg || arg[keys[j]] === undefined || arg[keys[j]] === null) continue;
      var s = String(arg[keys[j]]);
      if (s === '') continue;
      val = s;
      break;
    }
    CFG[name] = (val === undefined) ? (DEF[name] || '') : val;
  }
})();

var SHARED = { dd_host: 'dd_host', dd_app_id: 'dd_app_id', dd_app_secret: 'dd_app_secret' };
var LEGACY = { dd_host: 'panel_host', dd_app_id: 'panel_key', dd_app_secret: 'panel_secret' };
(function () {
  for (var k in SHARED) {
    var v = String(CFG[k] || '').trim();
    if (v) {
      try { $persistentStore.write(v, SHARED[k]); } catch (e) {}
      try { $persistentStore.write(v, LEGACY[k]); } catch (e) {}
    } else {
      var saved = '';
      try { saved = $persistentStore.read(SHARED[k]) || ''; } catch (e) {}
      if (!saved) { try { saved = $persistentStore.read(LEGACY[k]) || ''; } catch (e) {} }
      if (saved) CFG[k] = saved;
    }
  }
})();

function log(m) { console.log('[' + TAG + '] ' + m); }
function notify(t, b) {
  if (String(CFG.notify || 'true').toLowerCase() === 'false') return;
  try { $notification.post(String(t), '', String(b).slice(0, 800)); } catch (e) {}
}

function httpJson(method, url, headers, body, cb) {
  var opt = { url: url, headers: headers || {}, timeout: 5000 };
  if (body !== null && body !== undefined && method !== 'GET') {
    opt.body = JSON.stringify(body);
    opt.headers['Content-Type'] = opt.headers['Content-Type'] || 'application/json';
  }
  var fn = (method === 'GET') ? $httpClient.get : $httpClient.post;
  fn(opt, function (err, resp, data) {
    if (err) return cb(String(err));
    var j = null;
    try { j = JSON.parse(data); } catch (e) {}
    cb(null, j, resp);
  });
}

function tokenKey(h) { return 'dd_tok_' + String(h).replace(/[^a-z0-9]/gi, ''); }

function loginOnce(cb) {
  var host = String(CFG.dd_host || '').trim().replace(/\/+$/, '');
  var k = String(CFG.dd_app_id || '').trim();
  var sec = String(CFG.dd_app_secret || '').trim();
  if (!host) { log('面板地址为空（dd_host）'); return cb('未配置 dd_host'); }
  if (!k || !sec) { log('Open API 凭据为空'); return cb('未配置 dd_app_id / dd_app_secret'); }

  var kk = tokenKey(host), cached = '', ts = 0;
  try {
    cached = $persistentStore.read(kk) || '';
    ts = Number($persistentStore.read(kk + '_ts') || 0) || 0;
  } catch (e) {}
  if (cached && (Date.now() - ts) < 23 * 3600 * 1000) { log('面板凭据用缓存（23h 内）'); return cb(null, host, cached); }

  log('向面板换票 ' + host);
  httpJson('POST', host + '/api/open-api/token', { 'Content-Type': 'application/json' },
    { app_key: k, app_secret: sec }, function (err, j, resp) {
      if (err) { log('换票请求失败：' + err); return cb(err); }
      var t = (j && ((j.data && j.data.access_token) || j.access_token)) || '';
      if (!t) {
        var why = '换票失败：' + String((j && (j.error || j.message)) || ('HTTP ' + (resp && resp.status))).slice(0, 120);
        log(why);
        return cb(why);
      }
      try {
        $persistentStore.write(t, kk);
        $persistentStore.write(String(Date.now()), kk + '_ts');
      } catch (e) {}
      cb(null, host, t);
    });
}

function restHeaders(t) { return { 'Authorization': 'Bearer ' + t, 'Content-Type': 'application/json' }; }

function pickList(j) {
  if (!j) return [];
  if (Object.prototype.toString.call(j) === '[object Array]') return j;
  var c = [j.items, j.list, j.data, j.rows, (j.data && j.data.items), (j.data && j.data.list), (j.data && j.data.envs)];
  for (var i = 0; i < c.length; i++) if (Object.prototype.toString.call(c[i]) === '[object Array]') return c[i];
  return [];
}

/* 从响应体里找手机号：字段名优先，其次全文正则兜底 */
function findPhone(body) {
  if (!body) return '';
  var s = String(body);
  var m = s.match(/"(?:phone|phoneNumber|mobile|mobilePhone|tel|userPhone)"\s*:\s*"?(\d{11})"?/);
  if (m && /^1[3-9]\d{9}$/.test(m[1])) return m[1];
  var re = /(?:^|[^\d])(1[3-9]\d{9})(?!\d)/g, mm;
  while ((mm = re.exec(s)) !== null) return mm[1];
  return '';
}

function maskPhone(p) { return String(p).slice(0, 3) + '****' + String(p).slice(-4); }

/* 一个号一条 HSRJ：备注命中就覆盖，否则新增 */
function upsert(token, remark, phone, cb) {
  var tail = String(token).slice(-8);
  var dk = 'hsrj_seen_' + tail;
  var seen = 0;
  try { seen = Number($persistentStore.read(dk) || 0) || 0; } catch (e) {}
  if (seen && (Date.now() - seen) < 60000) {
    log('同一 token 60 秒内处理过 → 跳过（防并发重复）');
    return cb(null, '60 秒内已同步过，跳过');
  }
  try { $persistentStore.write(String(Date.now()), dk); } catch (e) {}

  function finish(err, info) {
    if (err) { try { $persistentStore.write('', dk); } catch (e) {} }
    cb(err, info);
  }

  function matchIn(list) {
    var hit = null, same = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || it.name !== ENV) continue;
      same.push(it);
      var r = String(it.remarks || '');
      var byPhone = phone && (r.indexOf(phone) >= 0 || r.indexOf(maskPhone(phone)) >= 0);
      var byTail = tail && r.indexOf(tail) >= 0;
      if (!hit && (byPhone || byTail)) hit = it;
    }
    return { hit: hit, same: same };
  }

  loginOnce(function (err, host, pt) {
    if (err) { log('连接面板失败：' + err); return finish(err); }
    log('面板已连通 ' + host);
    var listUrl = host + '/api/envs?names=' + encodeURIComponent(ENV) + '&all=1';

    function fetchList(cb2) {
      httpJson('GET', listUrl, restHeaders(pt), null, function (e, j) {
        if (e) return cb2(e);
        cb2(null, pickList(j));
      });
    }
    function doPut(hit, done2) {
      httpJson('PUT', host + '/api/envs/' + hit.id, restHeaders(pt), { value: token, remarks: remark },
        function (e3, j3, r3) {
          if (e3) return done2('覆盖失败：' + e3);
          if (r3 && r3.status >= 400) return done2('覆盖失败 HTTP ' + r3.status);
          done2(null, '已覆盖 ' + remark + ' 的 token（变量 #' + hit.id + '）');
        });
    }
    function doPost(done2) {
      httpJson('POST', host + '/api/envs', restHeaders(pt), { name: ENV, value: token, remarks: remark },
        function (e4, j4, r4) {
          if (e4) return done2('新增失败：' + e4);
          if (r4 && r4.status >= 400) return done2('新增失败 HTTP ' + r4.status
            + '（面板不允许同名变量时，请改成一条 HSRJ，值里用 & 分隔多个 token）');
          done2(null, '已新增 ' + remark + '（变量 ' + ENV + '）');
        });
    }

    fetchList(function (e2, list) {
      if (e2) { log('取变量失败：' + e2); return finish('查变量失败：' + e2); }
      var m = matchIn(list);
      var brief = [];
      for (var j = 0; j < m.same.length && j < 8; j++) brief.push('#' + m.same[j].id + ' ' + String(m.same[j].remarks || '（无备注）'));
      log('已有同名变量 ' + ENV + ' ' + m.same.length + ' 条' + (brief.length ? ('：' + brief.join(' ｜ ')) : ''));

      if (m.hit) {
        log('命中已有账号 → 覆盖变量 #' + m.hit.id);
        return doPut(m.hit, finish);
      }
      log('未命中 → 600ms 后复查再决定');
      setTimeout(function () {
        fetchList(function (e3, list2) {
          if (e3) { log('复查失败：' + e3); return finish('复查失败：' + e3); }
          var m2 = matchIn(list2);
          if (m2.hit) {
            log('复查发现已存在 #' + m2.hit.id + ' → 改为覆盖');
            return doPut(m2.hit, finish);
          }
          log('复查确认不存在 → 新增一条');
          doPost(finish);
        });
      }, 600);
    });
  });
}

function main() {
  var h = ($request && $request.headers) || {};
  var tok = '';
  for (var k in h) {
    if (String(k).toLowerCase() === 'token') { tok = String(h[k] || '').trim(); break; }
  }
  if (!tok) {
    log('这条请求头里没有 token，跳过（可能还没登录，先打开 App 登录）');
    return $done({});
  }
  var body = '';
  try { body = ($response && $response.body) ? String($response.body) : ''; } catch (e) {}
  var phone = findPhone(body);
  var remark = phone ? ('花生日记 ' + maskPhone(phone)) : ('花生日记 token:' + String(tok).slice(-8));
  log('抓到 token 尾号 ' + String(tok).slice(-8) + (phone ? ('，手机号 ' + maskPhone(phone)) : '，响应里无手机号'));

  upsert(tok, remark, phone, function (err, info) {
    if (err) {
      log('同步失败：' + err);
      notify('花生日记 抓取失败', String(err));
    } else {
      log('同步成功：' + info);
      notify('花生日记 token 已同步', info + '\n变量 ' + ENV + '，脚本直接可用');
    }
    /* $done 必须放在异步链路最后：提前调用会让 Loon 结束脚本，httpClient 回调永远不回来 */
    $done({});
  });
}

if (String(CFG.self_test || 'false').toLowerCase() === 'true') {
  loginOnce(function (err, host, pt) {
    var lines = [];
    if (err) {
      lines.push('❌ ' + err);
      notify('花生日记 自检', lines.join('\n'));
      return $done({});
    }
    lines.push('✅ 面板已连通 ' + host);
    httpJson('GET', host + '/api/envs?names=' + encodeURIComponent(ENV) + '&all=1', restHeaders(pt), null, function (e, j) {
      if (e) lines.push('❌ 查变量失败：' + e);
      else {
        var list = pickList(j);
        var n = 0;
        for (var i = 0; i < list.length; i++) if (list[i] && list[i].name === ENV) n++;
        lines.push(n ? ('✅ 变量 ' + ENV + ' 已有 ' + n + ' 条') : ('⚠️ 变量 ' + ENV + ' 还没有，打开活动页抓一次即可'));
      }
      notify('花生日记 自检', lines.join('\n'));
      $done({});
    });
  });
} else {
  main();
}
