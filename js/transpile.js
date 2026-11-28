/* rNest LFR Sim — turns an Arduino sketch (C++ subset) or JS into a time-sliced generator program.
 *
 * Pipeline:  Arduino C++ --cToJs--> JavaScript --instrument--> generator JS --new Function--> factory
 *  - every user function becomes a generator, so delay() can pause the robot "CPU" without freezing the page
 *  - every loop gets a guard that yields periodically, so busy-waits (while(sensor<500);) let simulated time advance
 * All rewrites keep line numbers 1:1 so error messages point at the user's own line.
 */
(function (LFR) {
  'use strict';

  // ---------- scanning helpers ----------
  // Blank out comments and string contents (same length, newlines kept) so regexes only see code.
  function mask(src) {
    const out = src.split('');
    const n = src.length;
    let i = 0;
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === '/' && d === '/') {
        while (i < n && src[i] !== '\n') { out[i] = ' '; i++; }
        continue;
      }
      if (c === '/' && d === '*') {
        out[i] = out[i + 1] = ' '; i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] !== '\n') out[i] = ' '; i++; }
        if (i < n) { out[i] = out[i + 1] = ' '; i += 2; }
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        const q = c; i++;
        while (i < n) {
          const ch = src[i];
          if (ch === '\\') { out[i] = ' '; if (i + 1 < n && src[i + 1] !== '\n') out[i + 1] = ' '; i += 2; continue; }
          if (ch === q) { i++; break; }
          if (ch === '\n') { if (q !== '`') break; i++; continue; }
          out[i] = ' '; i++;
        }
        continue;
      }
      i++;
    }
    return out.join('');
  }

  function matchClose(m, open) {
    const o = m[open], c = o === '(' ? ')' : o === '[' ? ']' : '}';
    let depth = 0;
    for (let k = open; k < m.length; k++) {
      if (m[k] === o) depth++;
      else if (m[k] === c) { depth--; if (depth === 0) return k; }
    }
    return -1;
  }

  function skipWs(m, j) { while (j < m.length && /\s/.test(m[j])) j++; return j; }

  function findStmtEnd(m, j) {
    let depth = 0;
    for (let k = j; k < m.length; k++) {
      const ch = m[k];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') { depth--; if (depth < 0) return -1; }
      else if (ch === ';' && depth === 0) return k;
    }
    return -1;
  }

  // edits: {pos, del, text}; applied right-to-left; same-position edits keep push order.
  function applyEdits(src, edits) {
    const list = edits.map((e, i) => Object.assign({ i, del: 0 }, e));
    list.sort((a, b) => b.pos - a.pos || b.i - a.i);
    let s = src;
    for (const e of list) s = s.slice(0, e.pos) + e.text + s.slice(e.pos + e.del);
    return s;
  }

  // Replace regex matches found in the masked text, using positions on the original.
  function replaceMasked(s, re, fn) {
    const m = mask(s);
    const edits = [];
    re.lastIndex = 0;
    let x;
    while ((x = re.exec(m))) {
      const orig = s.slice(x.index, x.index + x[0].length);
      const rep = fn(x, orig, m);
      if (rep !== null && rep !== undefined) edits.push({ pos: x.index, del: x[0].length, text: rep });
      if (x[0].length === 0) re.lastIndex++;
    }
    return applyEdits(s, edits);
  }

  const keepNewlines = (str) => str.replace(/[^\n]/g, ' ');
  const newlinesOf = (str) => '\n'.repeat((str.match(/\n/g) || []).length);

  // ---------- integer variables ----------
  // Scalar names declared int/long/byte/... (not arrays). A name also declared float/double/char/bool/String is left alone.
  const INT_DECL = '(?:unsigned\\s+|signed\\s+)?(?:long\\s+long|long\\s+int|short\\s+int|byte|int|short|long|word|size_t|u?int(?:8|16|32|64)_t|unsigned|signed)\\b';
  const OTHER_DECL = '(?:long\\s+double|float|double|char|bool|boolean|String)\\b';
  function declaredNames(m, Q, typeRe, cb) {
    const re = new RegExp(`(?<![\\w.])${Q}(${typeRe})\\s+(?=[A-Za-z_])`, 'g');
    let x;
    while ((x = re.exec(m))) {
      let k = re.lastIndex, depth = 0, start = k;
      for (; k < m.length; k++) {
        const ch = m[k];
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') { if (!depth) break; depth--; }
        else if (!depth && (ch === ',' || ch === ';')) {
          const mm = m.slice(start, k).match(/^\s*([A-Za-z_]\w*)\s*(?:=|$)/);
          if (mm) cb(mm[1], x[1]);
          if (ch === ';') break;
          start = k + 1;
        }
      }
    }
  }
  function collectIntVars(s, Q) {
    const m = mask(s), ints = new Map(), other = new Set();
    declaredNames(m, Q, INT_DECL, (name, type) => ints.set(name, /byte|uint8_t/.test(type) ? 'byte' : 'int'));
    declaredNames(m, Q, OTHER_DECL, (name) => other.add(name));
    for (const n of other) ints.delete(n);
    return ints;
  }
  function truncIntAssignments(s, vars) {
    if (!vars.size) return s;
    const m = mask(s), edits = [];
    const re = new RegExp(`(?<![\\w.$])(${[...vars.keys()].join('|')})\\s*(=|\\+=|-=|\\*=|\\/=|%=)(?!=)`, 'g');
    let x;
    while ((x = re.exec(m))) {
      const name = x[1], op = x[2], exprStart = x.index + x[0].length;
      let k = exprStart, depth = 0;
      for (; k < m.length; k++) {
        const ch = m[k];
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') { if (!depth) break; depth--; }
        else if (!depth && (ch === ',' || ch === ';')) break;
      }
      if (!m.slice(exprStart, k).trim()) continue;
      const [pre, post] = vars.get(name) === 'byte' ? ['((Math.trunc(', ') % 256 + 256) % 256)'] : ['Math.trunc(', ')'];
      if (op === '=') edits.push({ pos: exprStart, text: pre });
      else edits.push({ pos: x.index + x[0].length - op.length, del: op.length, text: `= ${pre}${name} ${op[0]} (` });
      edits.push({ pos: k, text: op === '=' ? post : ')' + post });
    }
    return applyEdits(s, edits);
  }

  // ---------- Arduino C++ -> JS ----------
  const BASE_TYPES = [
    'long\\s+long', 'long\\s+int', 'short\\s+int', 'long\\s+double',
    'void', 'bool', 'boolean', 'char', 'byte', 'int', 'short', 'long', 'float', 'double', 'word',
    'size_t', 'String', 'u?int(?:8|16|32|64)_t', 'unsigned', 'signed',
  ];

  function cToJs(src) {
    let s = src.replace(/\r\n?/g, '\n');

    // 1. preprocessor (line by line, keeps line count)
    s = s.split('\n').map((line) => {
      const t = line.trim();
      if (/^#\s*(include|pragma|if|ifdef|ifndef|endif|else|elif|undef|error|warning)\b/.test(t)) return '';
      const clean = (v) => v.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').trim();
      let m = t.match(/^#\s*define\s+(\w+)\(([^)]*)\)\s+(.+)$/);
      if (m) return `const ${m[1]} = (${m[2]}) => (${clean(m[3])});`;
      m = t.match(/^#\s*define\s+(\w+)\s+(.+)$/);
      if (m) { const v = clean(m[2]); return `const ${m[1]} = ${v === '' ? 'true' : v};`; }
      m = t.match(/^#\s*define\s+(\w+)\s*$/);
      if (m) return `const ${m[1]} = true;`;
      return line;
    }).join('\n');

    // 2. enums -> consts (and remember enum names as types)
    const enumNames = [];
    s = replaceMasked(s, /\benum\s+(?:class\s+)?(\w*)\s*\{([^{}]*)\}\s*;?/g, (x, orig) => {
      if (x[1]) enumNames.push(x[1]);
      const body = orig.slice(orig.indexOf('{') + 1, orig.lastIndexOf('}'));
      let next = 0;
      const items = body.split(',').map((it) => it.replace(/\/\/.*$/gm, '').trim()).filter(Boolean).map((it) => {
        const mm = it.match(/^(\w+)\s*(?:=\s*(.+))?$/s);
        if (!mm) return null;
        if (mm[2] !== undefined) { const v = Number(mm[2]); next = Number.isNaN(v) ? 0 : v; }
        return `${mm[1]} = ${next++}`;
      }).filter(Boolean);
      return (items.length ? `const ${items.join(', ')};` : '') + newlinesOf(orig);
    });

    const TYPES = BASE_TYPES.concat(enumNames);
    const T = `(?:unsigned\\s+|signed\\s+)?(?:${TYPES.join('|')})\\b(?:\\s*[*&]+)?`;
    const Q = '(?:(?:const|static|volatile|register|inline|constexpr)\\s+)*';

    // 3. static locals inside functions -> hoisted to line 1 (keeps value between calls)
    {
      const m = mask(s);
      const depthAt = new Int32Array(m.length + 1);
      let d = 0;
      for (let k = 0; k < m.length; k++) { depthAt[k] = d; if (m[k] === '{') d++; else if (m[k] === '}') d--; }
      const hoisted = [];
      s = replaceMasked(s, new RegExp(`\\bstatic\\s+(?:const\\s+)?${T}\\s+([A-Za-z_]\\w*)\\s*(=\\s*[^;]+)?;`, 'g'), (x, orig) => {
        if (depthAt[x.index] <= 0) return null;
        const init = x[2] ? orig.slice(orig.indexOf('=') + 1, orig.lastIndexOf(';')).trim() : '0';
        hoisted.push(`let ${x[1]} = ${init};`);
        return keepNewlines(orig);
      });
      if (hoisted.length) s = hoisted.join(' ') + ' ' + s;
    }

    // 4. function prototypes -> removed
    s = replaceMasked(s, new RegExp(`(^|[;{}\\n])([ \\t]*)${Q}${T}\\s+[A-Za-z_]\\w*\\s*\\([^()]*\\)\\s*;`, 'g'),
      (x, orig) => x[1] + keepNewlines(orig.slice(x[1].length)));

    // 5. function definitions -> function name(a, b)
    const toParams = (p) => {
      const t = p.trim();
      if (!t || t === 'void') return '';
      return t.split(',').map((one) => {
        const q = one.replace(/\[[^\]]*\]/g, '').replace(/=.*$/s, '').trim();
        const mm = q.match(/([A-Za-z_]\w*)\s*$/);
        return mm ? mm[1] : q;
      }).join(', ');
    };
    s = replaceMasked(s, new RegExp(`(?<![\\w.])${Q}${T}\\s+([A-Za-z_]\\w*)\\s*\\(([^()]*)\\)(\\s*)(?=\\{)`, 'g'),
      (x, orig) => {
        const pOpen = orig.indexOf('('), pClose = orig.lastIndexOf(')');
        const params = orig.slice(pOpen + 1, pClose);
        return `function ${x[1]}(${toParams(params)})` + newlinesOf(params) + x[3];
      });

    // 6. C casts -> removed; function-style casts -> JS
    // integer casts truncate: (int)x -> Math.trunc(x), (long)(a/b) -> Math.trunc((a/b))
    {
      const INT_T = '(?:unsigned\\s+|signed\\s+)?(?:long\\s+long|long\\s+int|short\\s+int|char|byte|int|short|long|word|size_t|u?int(?:8|16|32|64)_t|unsigned|signed)\\b';
      const m = mask(s);
      const edits = [];
      const re = new RegExp(`\\(\\s*${INT_T}\\s*\\)\\s*`, 'g');
      const OPERAND = /^(?:[A-Za-z_]\w*(?:\s*\[[^\]]*\]|\s*\([^()]*\)|\.\w+)*|\d+(?:\.\d+)?)/;
      let x;
      while ((x = re.exec(m))) {
        const j = x.index + x[0].length;
        if (m[j] === '(') { edits.push({ pos: x.index, del: x[0].length, text: 'Math.trunc' }); continue; }
        const op = m.slice(j).match(OPERAND);
        if (!op) continue;
        edits.push({ pos: x.index, del: x[0].length, text: 'Math.trunc(' });
        edits.push({ pos: j + op[0].length, text: ')' });
      }
      s = applyEdits(s, edits);
    }
    s = replaceMasked(s, new RegExp(`\\(\\s*${T}\\s*\\)(?=\\s*[\\w(])`, 'g'), () => '');
    s = replaceMasked(s, /(?<![\w.])(?:int|long|byte|word)\s*\(/g, () => 'Math.trunc(');
    s = replaceMasked(s, /(?<![\w.])(?:float|double)\s*\(/g, () => 'Number(');

    // 6b. remember which scalar variables are integers (int, long, byte ...) so their assignments truncate
    const intVars = collectIntVars(s, Q);

    // 7. declarations -> let / const
    s = replaceMasked(s, new RegExp(`(?<![\\w.])(${Q})${T}\\s+(?=[A-Za-z_])`, 'g'),
      (x) => (/\bconst\b|\bconstexpr\b/.test(x[1]) ? 'const ' : 'let '));

    // 8. arrays:  let a[N] = {..}  ->  let a = [..];   let a[N];  ->  let a = new Array(N).fill(0);
    {
      const m = mask(s);
      const edits = [];
      const re = /\b(let|const)\s+(\w+)\s*((?:\[[^\]]*\]\s*)+)=\s*\{/g;
      let x;
      while ((x = re.exec(m))) {
        const open = x.index + x[0].length - 1;
        const close = matchClose(m, open);
        if (close < 0) continue;
        const inner = s.slice(open + 1, close).replace(/\{/g, '[').replace(/\}/g, ']');
        edits.push({ pos: x.index, del: close + 1 - x.index, text: `${x[1]} ${x[2]} = [${inner}]` });
      }
      s = applyEdits(s, edits);
    }
    s = replaceMasked(s, /\b(let|const)\s+(\w+)\s*\[([^\]]+)\]\s*;/g, (x, orig) => {
      const size = orig.slice(orig.indexOf('[') + 1, orig.lastIndexOf(']'));
      return `${x[1]} ${x[2]} = new Array(${size}).fill(0);`;
    });
    s = replaceMasked(s, /\b(let|const)\s+(\w+)\s*(?:\[[^\]]*\]\s*)+=/g, (x) => `${x[1]} ${x[2]} =`);

    // 9. uninitialised scalars:  let a, b;  ->  let a = 0, b = 0;
    {
      const m = mask(s);
      const edits = [];
      const re = /\blet\s+/g;
      let x;
      while ((x = re.exec(m))) {
        let k = x.index + x[0].length, depth = 0, itemStart = k, sawEq = false;
        for (; k < m.length; k++) {
          const ch = m[k];
          if (ch === '(' || ch === '[' || ch === '{') depth++;
          else if (ch === ')' || ch === ']' || ch === '}') { if (depth === 0) break; depth--; }
          else if (depth === 0 && ch === '=' && m[k + 1] !== '=' && m[k - 1] !== '=' && m[k - 1] !== '!' && m[k - 1] !== '<' && m[k - 1] !== '>') sawEq = true;
          else if (depth === 0 && (ch === ',' || ch === ';')) {
            const item = m.slice(itemStart, k);
            if (!sawEq && /^\s*[A-Za-z_]\w*\s*$/.test(item)) {
              const end = itemStart + item.replace(/\s+$/, '').length;
              edits.push({ pos: end, text: ' = 0' });
            }
            if (ch === ';') break;
            itemStart = k + 1; sawEq = false;
          }
        }
      }
      s = applyEdits(s, edits);
    }

    // 10. integer variables: every assignment keeps a whole number, like on the board
    s = truncIntAssignments(s, intVars);
    return s;
  }

  // ---------- JS -> generator JS ----------
  const GUARD = ' if (__tick()) yield __G; ';
  const PAUSING = new Set(['delay', 'delayMicroseconds']);

  function instrument(js) {
    let m = mask(js);
    const names = new Set();
    for (const x of m.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) names.add(x[1]);

    const edits = [];
    // function -> function*
    for (const x of m.matchAll(/\bfunction(\s+)([A-Za-z_$][\w$]*)\s*\(/g)) edits.push({ pos: x.index + 8, text: '*' });

    // loop guards
    const skipWhile = new Set();
    for (const x of m.matchAll(/(?<![\w$.])do\s*\{/g)) {
      const brace = x.index + x[0].length - 1;
      edits.push({ pos: brace + 1, text: GUARD });
      const close = matchClose(m, brace);
      if (close > 0) {
        const j = skipWs(m, close + 1);
        if (m.startsWith('while', j)) skipWhile.add(j);
      }
    }
    for (const x of m.matchAll(/(?<![\w$.])(for|while)\s*\(/g)) {
      if (skipWhile.has(x.index)) continue;
      const open = x.index + x[0].length - 1;
      const close = matchClose(m, open);
      if (close < 0) continue;
      const j = skipWs(m, close + 1);
      const ch = m[j];
      if (ch === '{') edits.push({ pos: j + 1, text: GUARD });
      else if (ch === ';') edits.push({ pos: j, del: 1, text: `{${GUARD}}` });
      else {
        const end = findStmtEnd(m, j);
        if (end < 0) continue;
        edits.push({ pos: j, text: `{${GUARD}` });
        edits.push({ pos: end + 1, text: ' }' });
      }
    }

    // calls: userFn(...) -> (yield* userFn(...)),  delay(...) -> (yield delay(...))
    for (const x of m.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = x[1];
      const isUser = names.has(name), isPause = PAUSING.has(name) && !names.has(name);
      if (!isUser && !isPause) continue;
      if (/function\s*\*?\s*$/.test(m.slice(Math.max(0, x.index - 12), x.index))) continue;
      const open = x.index + x[0].length - 1;
      const close = matchClose(m, open);
      if (close < 0) continue;
      edits.push({ pos: x.index, text: isUser ? '(yield* ' : '(yield ' });
      edits.push({ pos: close + 1, text: ')' });
    }
    return applyEdits(js, edits);
  }

  // ---------- compile ----------
  function header() {
    return `"use strict";\nconst {${LFR.API_NAMES.join(', ')}} = __api;\nreturn function* __main() {\n`;
  }
  const HEADER_LINES = 3;
  const FOOTER = '\n;return { setup: typeof setup === "function" ? setup : null, loop: typeof loop === "function" ? loop : null };\n};';

  let lineOffset = null;
  function getLineOffset() {
    if (lineOffset !== null) return lineOffset;
    try {
      const f = new Function('__api', header() + 'throw new Error("probe");' + FOOTER);
      f({})().next();
    } catch (e) {
      const l = stackLine(e);
      lineOffset = l != null ? l - 1 : HEADER_LINES + 2;
    }
    return lineOffset;
  }

  function stackLine(e) {
    const st = (e && e.stack) || '';
    const m = st.match(/<anonymous>:(\d+):\d+/) || st.match(/> Function:(\d+):\d+/) || st.match(/Function:(\d+):\d+/);
    return m ? Number(m[1]) : null;
  }

  // User line for a runtime error thrown by compiled code, or null.
  function errorLine(e) {
    if (e && e.__line) return e.__line;
    const l = stackLine(e);
    if (l == null) return null;
    const u = l - getLineOffset();
    return u >= 1 ? u : null;
  }

  function findSyntaxLine(body) {
    return new Promise((resolve) => {
      let url;
      try {
        url = URL.createObjectURL(new Blob(['window.__lfrProbe = function (__api) {\n' + body + '\n};'], { type: 'text/javascript' }));
      } catch (_) { resolve(null); return; }
      let line = null;
      const onErr = (ev) => { if (ev.filename === url || ev.filename === '') { line = ev.lineno || null; ev.preventDefault(); } };
      window.addEventListener('error', onErr);
      const sc = document.createElement('script');
      const done = () => {
        window.removeEventListener('error', onErr);
        sc.remove(); URL.revokeObjectURL(url);
        try { delete window.__lfrProbe; } catch (_) { /* ignore */ }
        resolve(line ? line - 1 - HEADER_LINES : null);
      };
      sc.onload = done; sc.onerror = done;
      sc.src = url;
      document.head.appendChild(sc);
    });
  }

  async function compile(code, lang) {
    let js;
    try { js = lang === 'arduino' ? cToJs(code) : code.replace(/\r\n?/g, '\n'); }
    catch (e) { return { error: e, stage: 'translate' }; }
    let gen;
    try { gen = instrument(js); }
    catch (e) { return { error: e, stage: 'instrument', js }; }
    const body = header() + gen + FOOTER;
    try {
      const factory = new Function('__api', body);
      return { factory, js, gen };
    } catch (e) {
      const line = await findSyntaxLine(body);
      return { error: e, line, js, gen, stage: 'syntax' };
    }
  }

  LFR.compile = compile;
  LFR.cToJs = cToJs;
  LFR.instrument = instrument;
  LFR.errorLine = errorLine;
})(window.LFR = window.LFR || {});
