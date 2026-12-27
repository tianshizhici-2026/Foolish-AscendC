'use strict';
function validateReplay(data, sources) {
  function check(ok, message) {
    if (!ok) throw new Error(message);
  }
  function fields(obj, keys) {
    for (const key of keys.split(' ')) {
      check(typeof obj?.[key] === 'string' && obj[key].trim() && obj[key].length <= 500,
        '缺失或过长的字段 ' + key);
    }
  }
  const list = (a, limit) => Array.isArray(a) && a.length <= limit;
  const row = a => list(a, 8) && a.every(Number.isFinite);
  check(data?.schema === '0.1', '需要回放协议 0.1');
  fields(data, 'op goal sample');
  check(list(data.versions, 6) && data.versions.length, '需要 1 到 6 个版本');
  const names = new Set();
  for (const v of data.versions) {
    fields(v, 'name target path scope change');
    check(!names.has(v.name) && ['A2','A5','unknown'].includes(v.target), '版本名重复或目标型号错误');
    names.add(v.name);
    check(list(v.events, 96), '每版最多 96 个事件');
    const ids = new Map(), anchors = new Set();
    let frame = 0;
    for (const e of v.events) {
      fields(e, 'id tile anchor kind unit from to title say detail basis ref');
      check(!ids.has(e.id) && !anchors.has(e.anchor), '事件 id 或 anchor 重复');
      check(Number.isInteger(e.frame) && e.frame > 0 && e.frame >= frame && e.frame <= frame+1, '教学帧顺序错误');
      check(list(e.deps,16) && e.deps.every(d => ids.get(d) < e.frame), '依赖必须来自更早的帧');
      check(list(e.before,3) && e.before.every(row) && row(e.after), '数值格式错误');
      check(['plan','read','compute','write','sync','unknown'].includes(e.kind), '未知事件类型');
      check(['source','inferred','demo','unknown'].includes(e.basis), '未知证据类型');
      if (e.basis === 'source') {
        const m = /^(.+):([1-9]\d*)-([1-9]\d*)$/.exec(e.ref);
        check(m && +m[2] <= +m[3], '源码引用格式错误');
        if (sources) {
          const file = sources.find(s => s.name === m[1] && s.version === v.name);
          check(file && +m[3] <= file.text.split('\n').length, '引用超出提交源码范围 ' + e.ref);
        }
      }
      frame = e.frame;
      ids.set(e.id,frame);
      anchors.add(e.anchor);
    }
  }
  return data;
}
if (typeof module !== 'undefined') module.exports = validateReplay;
