/* rNest LFR Sim — lightweight code editor (textarea + highlighted overlay, no dependencies) */
(function (LFR) {
  'use strict';

  const KW = new Set('if else for while do return break continue switch case default function const let var new typeof instanceof in of true false null undefined this class struct enum static volatile sizeof goto try catch finally throw yield'.split(' '));
  const TYPES = new Set('void bool boolean char byte int short long float double word size_t String unsigned signed uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t auto'.split(' '));
  const API = new Set('analogRead digitalRead digitalWrite analogWrite pinMode millis micros delay delayMicroseconds Serial print motor readSensors SENSOR_COUNT constrain map abs min max sq sqrt pow random HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN A0 A1 A2 A3 A4 A5 A6 A7 Math'.split(' '));
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const RE = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[\s\S])*`?)|(^[ \t]*#[a-z]+)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFuUlL]*\b)|([A-Za-z_$][\w$]*)/gm;
  const CALL = /\s*\(/y;

  function highlight(src) {
    let out = '', last = 0, m;
    RE.lastIndex = 0;
    while ((m = RE.exec(src))) {
      out += esc(src.slice(last, m.index));
      const t = m[0];
      let cls = null;
      if (m[1]) cls = 'c';
      else if (m[2]) cls = 's';
      else if (m[3]) cls = 'p';
      else if (m[4]) cls = 'n';
      else if (KW.has(t)) cls = 'k';
      else if (TYPES.has(t)) cls = 't';
      else if (API.has(t)) cls = 'a';
      else { CALL.lastIndex = RE.lastIndex; if (CALL.test(src)) cls = 'f'; }
      out += cls ? `<span class="t-${cls}">${esc(t)}</span>` : esc(t);
      last = RE.lastIndex;
      if (!t.length) RE.lastIndex++;
    }
    return out + esc(src.slice(last));
  }

  class CodeEditor {
    constructor(host, opts = {}) {
      this.opts = opts;
      host.classList.add('ed');
      host.innerHTML =
        '<div class="ed-gutter"><div class="ed-lines"></div></div>' +
        '<div class="ed-body"><div class="ed-layer"><div class="ed-mark" hidden></div><pre class="ed-hl" aria-hidden="true"></pre></div>' +
        '<textarea class="ed-input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="Code editor"></textarea></div>';
      this.ta = host.querySelector('.ed-input');
      this.hl = host.querySelector('.ed-hl');
      this.layer = host.querySelector('.ed-layer');
      this.lines = host.querySelector('.ed-lines');
      this.mark = host.querySelector('.ed-mark');
      this.errLine = 0; this.curLine = 1; this.lineCount = 0;

      this.ta.addEventListener('input', () => { this.render(); this.opts.onChange && this.opts.onChange(this.ta.value); });
      this.ta.addEventListener('scroll', () => this.sync());
      ['keyup', 'click', 'select', 'focus'].forEach((ev) => this.ta.addEventListener(ev, () => this.cursor()));
      this.ta.addEventListener('keydown', (e) => this.key(e));
    }

    get value() { return this.ta.value; }
    set value(v) { this.ta.value = v; this.ta.scrollTop = 0; this.ta.scrollLeft = 0; this.clearError(); this.render(); this.cursor(); }

    render() {
      const v = this.ta.value;
      this.hl.innerHTML = highlight(v) + '\n';
      const n = v.split('\n').length;
      if (n !== this.lineCount) {
        let h = '';
        for (let i = 1; i <= n; i++) h += `<div>${i}</div>`;
        this.lines.innerHTML = h;
        this.lineCount = n;
        this.paintLines();
      }
      this.sync();
    }

    paintLines() {
      const kids = this.lines.children;
      for (let i = 0; i < kids.length; i++) {
        kids[i].className = (i + 1 === this.errLine ? 'err' : '') + (i + 1 === this.curLine ? ' cur' : '');
      }
    }

    sync() {
      const x = this.ta.scrollLeft, y = this.ta.scrollTop;
      this.layer.style.transform = `translate(${-x}px, ${-y}px)`;
      this.lines.style.transform = `translateY(${-y}px)`;
    }

    cursor() {
      const pos = this.ta.selectionStart, before = this.ta.value.slice(0, pos);
      const line = before.split('\n').length, col = pos - before.lastIndexOf('\n');
      if (line !== this.curLine) { this.curLine = line; this.paintLines(); }
      this.opts.onCursor && this.opts.onCursor(line, col);
    }

    markError(line) {
      this.errLine = line;
      this.mark.hidden = false;
      this.mark.style.top = `${12 + (line - 1) * 20}px`;
      this.paintLines();
      const top = (line - 1) * 20;
      if (top < this.ta.scrollTop || top > this.ta.scrollTop + this.ta.clientHeight - 40) this.ta.scrollTop = Math.max(0, top - 80);
    }

    clearError() { this.errLine = 0; this.mark.hidden = true; this.paintLines(); }

    insert(text) {
      this.ta.focus();
      if (!document.execCommand || !document.execCommand('insertText', false, text)) {
        this.ta.setRangeText(text, this.ta.selectionStart, this.ta.selectionEnd, 'end');
        this.ta.dispatchEvent(new Event('input'));
      }
    }

    // replace whole lines [a, b) with transformed text, keeping selection on those lines
    editLines(fn) {
      const ta = this.ta, v = ta.value;
      const a = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
      let b = v.indexOf('\n', Math.max(ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && v[ta.selectionEnd - 1] === '\n' ? 1 : 0), ta.selectionStart));
      if (b < 0) b = v.length;
      const out = fn(v.slice(a, b).split('\n')).join('\n');
      ta.setSelectionRange(a, b);
      this.insert(out);
      ta.setSelectionRange(a, a + out.length);
    }

    key(e) {
      const ta = this.ta;
      if (e.key === 'Tab') {
        e.preventDefault();
        const multi = ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n');
        if (e.shiftKey) this.editLines((ls) => ls.map((l) => l.replace(/^ {1,2}/, '')));
        else if (multi) this.editLines((ls) => ls.map((l) => '  ' + l));
        else this.insert('  ');
        return;
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const v = ta.value, pos = ta.selectionStart;
        const lineStart = v.lastIndexOf('\n', pos - 1) + 1;
        const indent = (v.slice(lineStart, pos).match(/^[ \t]*/) || [''])[0];
        const prev = v.slice(lineStart, pos).trimEnd();
        const next = v[ta.selectionEnd];
        if (prev.endsWith('{') && next === '}') {
          this.insert('\n' + indent + '  \n' + indent);
          const c = ta.selectionStart - indent.length - 1;
          ta.setSelectionRange(c, c);
        } else {
          this.insert('\n' + indent + (prev.endsWith('{') ? '  ' : ''));
        }
        return;
      }
      if (e.key === '}' ) {
        const v = ta.value, pos = ta.selectionStart;
        const lineStart = v.lastIndexOf('\n', pos - 1) + 1;
        const head = v.slice(lineStart, pos);
        if (/^[ \t]+$/.test(head) && head.length >= 2) {
          e.preventDefault();
          ta.setSelectionRange(pos - 2, pos);
          this.insert('}');
        }
        return;
      }
      if (e.key === '/' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.editLines((ls) => {
          const all = ls.filter((l) => l.trim()).every((l) => /^\s*\/\//.test(l));
          return ls.map((l) => (all ? l.replace(/^(\s*)\/\/ ?/, '$1') : (l.trim() ? l.replace(/^(\s*)/, '$1// ') : l)));
        });
      }
    }
  }

  LFR.CodeEditor = CodeEditor;
  LFR.highlight = highlight;
})(window.LFR = window.LFR || {});
