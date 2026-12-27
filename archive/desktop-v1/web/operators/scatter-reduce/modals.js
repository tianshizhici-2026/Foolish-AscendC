import {gridText,parseGrid,C,N,R,num} from './inputs.js';
import {esc,icon,button} from '../../ui/shared.js';
import {shell} from '../../ui/modals.js';
export function editor(input,s) {
  const area=(name,rows,cols,type,grid)=>`<label class="editor-cell">${name} <small>${rows} × ${cols} · ${type}</small>
    <textarea name="${name}" rows="${rows}" maxlength="360" autocomplete="off" spellcheck="false" required>${esc(grid)}</textarea></label>`;
  const compact=(s.page==='compare'||!s.original)&&s.compact;
  return shell('编辑输入',`<form id="editor">
    <p>当前展示输入的第 0–3 列。行宽超过 4 时，以这 4 列为周期向右重复，末尾截断。归约只在同列进行。</p>
    <div class="editor-matrices">
      ${area('src',N,C,'FP32',gridText(input.src))}
      ${area('index',N,compact?1:C,'INT64',gridText(input.index,compact))}
      ${area('self',R,C,'FP32',gridText(input.self))}
    </div>
    <p>每项用空格或换行分隔。值可填 −99 至 99 的整数、NaN、±Inf、±0。index 范围 0–3。${compact?'当前为一维索引，每行仅填写一个目标行号。':''}</p>
    <p id="form-error" role="alert"></p>
    <div class="end-row"><button type="button" data-action="dismiss" class="bordered">取消</button>
    <button class="primary">应用并推演 ${icon('arrow',16)}</button></div>
  </form>`);
}
export function edited(form,compact) {
  const f=new FormData(form),out={};
  for(const name of ['src','index','self']) {
    try { out[name]=parseGrid(f.get(name),name==='self'?R:N,name==='index',name==='index'&&compact); }
    catch(err) { form.elements[name].focus(); throw new Error(name+' · '+err.message); }
  }
  return out;
}
export function help() {
  return shell('使用指南',`<div class="manual">
    <h3>选择一条数据路径</h3>
    <p>点击 out 的任意格，反查所有命中的输入。点击 src 或 index 则追踪一个输入实际写向哪个输出，并跳到相应步骤。矩阵行、列和偏移都从 0 起算。箭头显示贡献关系，不代表物理数据拷贝。</p>
    <h3>读图与播放</h3>
    <p>蓝色与青色分别表示 Core 0 和 Core 1。核卡片上方的数列是该核对目标的全部匹配值，下方为当前步骤的累加值。输出矩阵始终显示最终结果，可切换到 self 或命中数。灰色虚线表示未命中。</p>
    <p>点击阶段名称可跳到阶段开头。<kbd>←</kbd> <kbd>→</kbd> 单步移动，<kbd>空格</kbd> 播放或暂停。两核的记录分组展示，图中顺序不代表核间调度。SyncAll 是实际源码中的逻辑屏障。</p>
    <h3>切换版本和分支</h3>
    <p>原始版固定二维索引。选择 Atomic、Owner、Row Owner 会选择能触发该分支的列数和索引维度。保留当前输入的前 4 列，超过的部分循环重复，只有所有通道目标一致才能使用一维索引。手动改变参数会自动重新执行 Host 策略。</p>
    <h3>推演范围</h3>
    <p>执行视图固定 8 个输入行、4 个输出行、FP32、2 个可用 AIV、192 KiB UB、非原地写回。Host 选路页可独立试算其他形状和类型。所有数据在浏览器内计算，未执行 NPU Kernel。发布页仅展示与步骤有关的源码片段。</p>
    <p>复制链接会保存当前输入、选中坐标和步骤，包括自定义数值。请仅向有权查看这些数值的人分享链接。</p></div>`);
}
export function rowWarning() {
  return shell('此输入无法压成一维索引',`<p>当前 index 的同一行包含多个不同的目标行号。Row Owner 只接受整行共享目标的输入。</p>
    <div class="end-row"><button class="bordered" data-action="dismiss">保留当前输入</button>
      <button class="primary" data-action="swap-example">切换到整行广播样例</button></div>`);
}
