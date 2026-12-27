'use strict';
function makeLesson() {
  const x = [3,-5,2,1, 7,-2,-4,8, 6,-8];
  const y = [2,3,-2,5, -1,4,1,2, 3,5];
  function version(n, name, target, path, change) {
    const events = [];
    const split = n === 1, reg = n === 4;
    const scope = '教学伪流程，单核，10 对数分成 4、4、2。忽略对齐和真实向量宽度。' +
      (n === 3 ? '两套输入与输出缓冲交替使用，同列仅表示可重叠的示意。' : '按依赖串行讲解。');
    for (let k=0; k<3; k++) {
      const a = x.slice(4*k,4*k+4), b = y.slice(4*k,4*k+4);
      const s = a.map((v,i)=>v+b[i]), z = s.map(v=>Math.max(v,0));
      const slot = n === 3 ? ' · 缓冲 '+(k%2?'B':'A') : '';
      const ub = 'UB'+slot, place = reg ? 'Reg' : ub;
      let frame = [0,k*3,k*4,k*2,k*6][n];
      let prev = '';
      function step(key, kind, unit, from, to, before, after, title, say, detail, extra=[]) {
        const id = key+k;
        events.push({id, frame:++frame, tile:'第 '+(k+1)+' 块', anchor:key+'['+4*k+']',
          kind,unit,from,to,before,after,deps:prev?[prev,...extra]:extra,
          title,say,detail,basis:'demo',ref:'手写教学模型 · 无实测'});
        prev = id;
      }
      step('in','read','搬入','GM',ub,[a,b],[],'拿来两排数',
        '从大仓库里拿出 '+a.length+' 对数，摆在工作台上。'+(k===2?'最后只剩两对。':''),
        '两组输入从 GM 搬到 UB。此处合并展示两次逻辑读取。'+slot,
        n===3 && k===2 ? ['out0'] : []);
      if (reg) step('load','read','Load',ub,place,[a,b],[],'把数字放到手边',
        '把两排数放到小算盘上，只有摆了数字的格子才参加计算。',
        '示意 UB 到向量寄存器的加载。当前展示 '+a.length+' 个有效位置，其余通道不参与。');
      step('add','compute','Vector',place,place,[a,b],s,'上下两个数相加',
        '每一列单独加。第一列的 '+a[0]+' 加上 '+b[0]+' 得到 '+s[0]+'。',
        '逐元素 Add。'+(reg?'中间和保留在寄存器中。':'中间和留在 UB。'));
      if (split) {
        step('spill','write','搬出',ub,'GM',[s],s,'把半成品送回去',
          '加法小组做完了。它把答案送回大仓库，让下一组来取。','第一个 Kernel 将中间张量写回 GM。');
        frame = 9+3*k;
        step('reload','read','搬入','GM',ub,[s],s,'再取一次半成品',
          '第二组去仓库取回刚才的答案。','第二个 Kernel 读取中间张量。示意前一核函数全部完成后再启动。', ['spill0','spill1','spill2'].filter(id=>id!==prev));
      }
      step('relu','compute','Vector',place,place,[s],z,'负数变成 0',
        '小于 0 的格子都换成 0，其他的照抄。比如 '+s.find(v=>v<0)+' 就变成了 0。',
        'ReLU 逐元素取 max(0, x)。'+(split?'读取先前写回的中间结果。':'直接使用片上中间结果。'));
      if (reg) step('store','write','Store',place,ub,[z],z,'把答案放回工作台',
        '小算盘上的答案已经算好，放回工作台。','示意把有效通道从寄存器存回 UB。');
      step('out','write','搬出',ub,'GM',[z],z,'送回最后的答案',
        '把这一块的答案放回原来的位置。'+(k===2?'三块都交齐了！':''),
        '输出写回 GM 的第 '+(4*k+1)+' 到 '+(4*k+z.length)+' 个位置。');
    }
    events.sort((a,b)=>a.frame-b.frame);
    return {name,target,path,scope,change,events};
  }
  return {schema:'0.1',op:'Add + ReLU',goal:'两排数上下相加，负数换成 0。',
    sample:'共 10 对数。每次拿 4 对，最后还剩 2 对。',
    versions:[
      version(1,'V1 分开算','A2','Vector','加完先送回仓库，下一组再取。10 个中间数各写一次、读一次。'),
      version(2,'V2 合在一起','A2','Vector 融合','同一块接着算，省去 10 次元素写入和 10 次元素读取。中间结果需要留在片上。'),
      version(3,'V3 轮流用','A2','Vector 双缓冲','一张桌子忙着算，另一张能接新数据。多占一套缓冲，能否提速取决于实际等待时间。'),
      version(4,'V4 看寄存器','A5','Reg SIMD','换一个观察角度。两步计算用寄存器传递中间和，无须显式写回 UB 再读出。此处未画双缓冲，不能据此比较芯片快慢。')
    ]};
}
