// 草稿打开集成检查：只用合成 .txt 文件，不运行任何指令。
export const summary = '绘图仪指令文件：打开含错误或仅含注释的 .txt 时，保留原有提示，并另行显示“作为草稿打开”按钮。只有用户点击（需要时再确认替换）后才放入编辑框，不会自动运行；编辑、切换示例、重新选择或关闭对话框后该按钮失效。空文件、控制字符、过大文件和非 .txt 文件仍按原规则拒绝。';

export async function draftCheck({ run, check, wait, view, shot }) {
  const W = 'window.__draftCheck';
  const BAD = '# 海边的小风车\n颜色 #58c9af\n重复 8\n  前进 80\n  右转 45\n';
  const pick = (t) => run(`${W}.pick(${JSON.stringify(t)})`);
  await view(390, 844);
  await run(`(() => {
    const w = window.__draftCheck = { ran: 0, conf: window.confirm };
    const box = document.querySelector('.plotter-files');
    w.ed = document.querySelector('#desk textarea');
    w.inp = box.querySelector('input[type=file]');
    w.st = box.querySelector('[role=status]');
    w.btn = [...box.querySelectorAll('button')].find(b => b.textContent === '作为草稿打开');
    w.shown = () => !!w.btn && !w.btn.hidden && w.btn.getClientRects().length > 0;
    w.pick = async (t, n = '指令.txt') => {
      const d = new DataTransfer();
      if (t !== null) d.items.add(new File([t], n, { type: 'text/plain' }));
      w.inp.files = d.files;
      w.inp.dispatchEvent(new Event('change'));
      for (let i = 0; i < 100 && w.st.textContent === '正在读取……'; i++) await new Promise(r => setTimeout(r, 20));
      await new Promise(r => setTimeout(r, 0));
      return w.st.textContent;
    };
    w.E = w.ed.value;
    return true;
  })()`);
  await pick(BAD);
  await run(`(d => (d.scrollTop = d.scrollHeight, true))(document.getElementById('desk'))`);
  await shot('offer');
  await check('错误文件保留原提示', `${W}.st.textContent.includes('无法打开')`);
  await check('显示草稿按钮', `${W}.shown()`);
  await check('未自动替换', `${W}.ed.value === ${W}.E`);
  await check('取消文件选择不变', `${W}.pick(null).then(() => ${W}.shown())`);
  await run(`(window.confirm = () => false, true)`);
  await check('确认取消不替换', `(${W}.btn.click(), ${W}.ed.value === ${W}.E && ${W}.st.textContent.includes('已取消'))`);
  await pick(BAD);
  await run(`(window.confirm = () => true, true)`);
  await check('接受后原样放入', `(${W}.btn.click(), ${W}.ed.value)`, BAD);
  await check('显示语法错误', `!!document.querySelector('.plotter-status.is-error')`);
  await check('未执行文件内容', `${W}.ran`, 0);
  await check('接受后按钮消失', `${W}.shown()`, false);
  await shot('draft');
  await pick('window.__draftCheck.ran = 1');
  await check('文本不能执行脚本', `(${W}.btn.click(), ${W}.ran)`, 0);
  await pick('坏2 (((');
  await check('编辑清除提议', `(${W}.ed.value += ' ', ${W}.ed.dispatchEvent(new Event('input', { bubbles: true })), ${W}.shown())`, false);
  await pick('坏3 (((');
  await check('静默变化不替换', `(${W}.ed.value += '!', ${W}.btn.click(), ${W}.ed.value.endsWith('!') && ${W}.st.textContent.includes('已变化'))`);
  await pick('坏4 (((');
  await check('切换示例清除提议', `(document.querySelectorAll('.plotter-tabs button')[1].click(), ${W}.shown())`, false);
  await pick('# 只有注释\n');
  await check('注释文件提供草稿', `/没有|无法打开/.test(${W}.st.textContent) && ${W}.shown()`);
  await pick('  \n\t');
  await check('空文件仍拒绝', `${W}.st.textContent === '文件中没有指令。' && !${W}.shown()`);
  await pick('a\u0001b');
  await check('控制字符仍拒绝', `${W}.st.textContent.includes('控制字符') && !${W}.shown()`);
  await run(`${W}.pick(${W}.E)`);
  await check('有效文件正常打开', `${W}.ed.value === ${W}.E && ${W}.st.textContent.startsWith('已打开指令文件') && !${W}.shown()`);
  await run(`(window.confirm = ${W}.conf, true)`);
}
