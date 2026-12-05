import { DOOP_ATTR } from '../../shared/doopAttrs.ts'

/** Numbered artboards, each with 10 editing targets and (for the stress canvas) 90 more layers. */
export function editorBoards(stress) {
  const { name, text, drawing, locked } = DOOP_ATTR
  const rows = stress
    ? Array.from({ length: 9 }, (_, row) => {
        const labels = Array.from(
          { length: 9 },
          (_, column) => `<span ${name}="清单 ${row + 1}.${column + 1}">字号核对</span>`,
        ).join('')
        return `<div class="checklist" ${name}="清单组 ${row + 1}">${labels}</div>`
      }).join('')
    : ''
  return Array.from({ length: stress ? 20 : 2 }, (_, index) => ({
    name: `验收画板 ${String(index + 1).padStart(2, '0')}`,
    x: (index % 5) * 740,
    y: Math.floor(index / 5) * 720,
    width: 640,
    height: 560,
    html: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      * { box-sizing: border-box }
      body { margin: 0; padding: 32px; background: #f5f7f5; color: #182c24; font: 16px/1.5 "PingFang SC", sans-serif }
      #nested { padding: 16px; background: #dcf0e5 }
      #inner { position: relative }
      p { margin: 0 }
      #copy { width: 400px; font-size: 24px; font-weight: 600 }
      #other { width: 340px; margin-top: 6px }
      #locked { position: absolute; top: 0; left: 430px; padding: 6px 12px; background: #c4dbc9 }
      #from, #into { display: inline-flex; flex-direction: column; vertical-align: top;
        margin: 14px 12px 12px 0; width: 250px; min-height: 108px; padding: 8px; gap: 4px; background: #e5ebe7 }
      #from > div, #into > div { padding: 4px 8px; background: white }
      .checklist { display: flex; align-items: center; justify-content: space-between; height: 24px; border-bottom: 1px solid #d0dcd4 }
      .checklist span { font-size: 11px; color: #385449 }
    </style></head><body>
      <section id="nested" ${drawing}="group" ${name}="编辑区">
        <div id="inner" ${drawing}="group" ${name}="交接文案">
          <p id="copy" ${text}="" ${name}="交接清单">交接清单 · 第 ${index + 1} 张画板<br>检查字体、对齐位置及修改记录</p>
          <p id="other" ${name}="输入法复核">中文长文本保留换行，完成后回到交接清单。</p>
          <div id="locked" ${locked}="true" ${name}="锁定图层">已锁定</div>
        </div>
      </section>
      <section id="from" ${name}="待交接">
        <div id="alpha" ${name}="字号核对">字号核对</div>
        <div id="beta" ${name}="图标归档">图标归档</div>
      </section>
      <section id="into" ${name}="已交接"><div id="target" ${name}="已完成">已完成</div></section>
      ${rows}
    </body></html>`,
  }))
}
