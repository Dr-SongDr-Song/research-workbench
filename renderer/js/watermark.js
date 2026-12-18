'use strict';

/* ============================================================================
 * 文本水印与伪上下标检测 (WatermarkTool)
 * ----------------------------------------------------------------------------
 * 纯本地离线执行，零网络请求，专为科研论文/基金/汇报草稿设计：
 * 1) 扫描零宽与隐形控制字符（ZWSP / ZWNJ / ZWJ / BOM / WJ / SHY / Bidi / VS / Tags）
 * 2) 扫描特殊空格与隐蔽连字符（ChatGPT 高频 U+202F 窄不换行空格、U+00A0、U+2011 等）
 * 3) 扫描 Unicode 伪上标与伪下标（如 CO₂、Al₂O₃、m²·g⁻¹、SO₄²⁻、10⁻³、Eₐ、º 等）
 * 4) 扫描伪数学粗斜体字符（U+1D400..U+1D7FF 如 𝑻、𝒙）与拉丁/西里尔同形混淆字
 * 5) 支持一键复制为 Word/PPT 原生真上下标富文本、纯普通字符、LaTeX ($_{2}^{2-}$) 或 HTML
 * ========================================================================== */

(function (global) {
  const PREF_KEY = 'research-workbench.watermark-prefs.v1';

  /* ---------------- 1. 零宽与隐形控制字符表 ---------------- */
  const ZERO_WIDTH_MAP = new Map([
    [0x200B, { short: 'ZWSP', name: '零宽空格 (Zero-Width Space)' }],
    [0x200C, { short: 'ZWNJ', name: '零宽非连字 (Zero-Width Non-Joiner)' }],
    [0x200D, { short: 'ZWJ',  name: '零宽连字 (Zero-Width Joiner)' }],
    [0x2060, { short: 'WJ',   name: '词连接符 (Word Joiner)' }],
    [0xFEFF, { short: 'BOM',  name: '零宽不换行空格 / BOM' }],
    [0x00AD, { short: 'SHY',  name: '软连字符 (Soft Hyphen)' }],
    [0x034F, { short: 'CGJ',  name: '组合字素连接符 (CGJ)' }],
    [0x061C, { short: 'ALM',  name: '阿拉伯字母标记 (ALM)' }],
    [0x180E, { short: 'MVS',  name: '蒙古语元音分隔符 (MVS)' }],
    [0x200E, { short: 'LRM',  name: '从左至右标记 (LRM)' }],
    [0x200F, { short: 'RLM',  name: '从右至左标记 (RLM)' }],
    [0x202A, { short: 'LRE',  name: '从左至右嵌入 (LRE)' }],
    [0x202B, { short: 'RLE',  name: '从右至左嵌入 (RLE)' }],
    [0x202C, { short: 'PDF',  name: '弹出方向格式 (PDF)' }],
    [0x202D, { short: 'LRO',  name: '从左至右强制覆盖 (LRO)' }],
    [0x202E, { short: 'RLO',  name: '从右至左强制覆盖 (RLO)' }],
    [0x2061, { short: 'FN',   name: '隐形函数应用算子 (Function Application)' }],
    [0x2062, { short: 'IT',   name: '隐形乘号 (Invisible Times)' }],
    [0x2063, { short: 'IS',   name: '隐形分隔符 (Invisible Separator)' }],
    [0x2064, { short: 'IP',   name: '隐形加号 (Invisible Plus)' }],
    [0x2066, { short: 'LRI',  name: '从左至右隔离 (LRI)' }],
    [0x2067, { short: 'RLI',  name: '从右至左隔离 (RLI)' }],
    [0x2068, { short: 'FSI',  name: '首强字符方向隔离 (FSI)' }],
    [0x2069, { short: 'PDI',  name: '弹出方向隔离 (PDI)' }]
  ]);

  /* ---------------- 2. 特殊空格与隐蔽标点表 ---------------- */
  const SPECIAL_SPACE_MAP = new Map([
    [0x202F, { short: 'NNBSP', name: '窄不换行空格 (ChatGPT 高频排版痕迹)', target: ' ' }],
    [0x00A0, { short: 'NBSP',  name: '不换行空格 (No-Break Space)', target: ' ' }],
    [0x2000, { short: 'ENQD',  name: '半角字宽空格 (En Quad)', target: ' ' }],
    [0x2001, { short: 'EMQD',  name: '全角字宽空格 (Em Quad)', target: ' ' }],
    [0x2002, { short: 'ENSP',  name: '半角空格 (En Space)', target: ' ' }],
    [0x2003, { short: 'EMSP',  name: '全角西文空格 (Em Space)', target: ' ' }],
    [0x2004, { short: '3/EM',  name: '三分之一 Em 空格', target: ' ' }],
    [0x2005, { short: '4/EM',  name: '四分之一 Em 空格', target: ' ' }],
    [0x2006, { short: '6/EM',  name: '六分之一 Em 空格', target: ' ' }],
    [0x2007, { short: 'FIGSP', name: '数字等宽空格 (Figure Space)', target: ' ' }],
    [0x2008, { short: 'PUNCSP',name: '标点等宽空格 (Punctuation Space)', target: ' ' }],
    [0x2009, { short: 'THIN',  name: '窄空格 (Thin Space)', target: ' ' }],
    [0x200A, { short: 'HAIR',  name: '极细空格 (Hair Space)', target: ' ' }],
    [0x205F, { short: 'MMSP',  name: '数学中等空格 (Medium Math Space)', target: ' ' }],
    [0x3000, { short: 'IDSP',  name: '中文全角空格 (Ideographic Space)', target: ' ', isFullwidthSpace: true }]
  ]);

  const SPECIAL_HYPHEN_MAP = new Map([
    [0x2011, { short: 'NB-HYP', name: '不换行连字符 (ChatGPT 高频输出，会导致检索失效)', target: '-' }],
    [0x2010, { short: 'HYPHEN', name: 'Unicode 专用连字符 (U+2010)', target: '-' }],
    [0x2012, { short: 'FIG-DS', name: '数字连接线 (Figure Dash)', target: '-' }],
    [0x2212, { short: 'MINUS',  name: '数学专用减号 (U+2212，部分 LaTeX 引擎报错)', target: '-' }],
    [0xFE63, { short: 'SM-HYP', name: '小型连字符 (Small Hyphen-Minus)', target: '-' }]
  ]);

  /* ---------------- 3. Unicode 伪上标映射表 ---------------- */
  const PSEUDO_SUP_PAIRS = [
    [0x2070, '0'], [0x00B9, '1'], [0x00B2, '2'], [0x00B3, '3'],
    [0x2074, '4'], [0x2075, '5'], [0x2076, '6'], [0x2077, '7'], [0x2078, '8'], [0x2079, '9'],
    [0x207A, '+'], [0x207B, '-'], [0x207C, '='], [0x207D, '('], [0x207E, ')'],
    [0x2071, 'i'], [0x207F, 'n'],
    [0x1D43, 'a'], [0x1D47, 'b'], [0x1D9C, 'c'], [0x1D48, 'd'], [0x1D49, 'e'], [0x1DA0, 'f'],
    [0x1D4D, 'g'], [0x02B0, 'h'], [0x02B2, 'j'], [0x1D4F, 'k'], [0x02E1, 'l'], [0x1D50, 'm'],
    [0x1D52, 'o'], [0x1D56, 'p'], [0x02B3, 'r'], [0x02E2, 's'], [0x1D57, 't'], [0x1D58, 'u'],
    [0x1D5B, 'v'], [0x02B7, 'w'], [0x02E3, 'x'], [0x02B8, 'y'], [0x1DBB, 'z'],
    [0x1D2C, 'A'], [0x1D2E, 'B'], [0x1D30, 'D'], [0x1D31, 'E'], [0x1D33, 'G'], [0x1D34, 'H'],
    [0x1D35, 'I'], [0x1D36, 'J'], [0x1D37, 'K'], [0x1D38, 'L'], [0x1D39, 'M'], [0x1D3A, 'N'],
    [0x1D3C, 'O'], [0x1D3E, 'P'], [0x1D3F, 'R'], [0x1D40, 'T'], [0x1D41, 'U'], [0x2C7D, 'V'], [0x1D42, 'W'],
    [0x1D5D, 'β'], [0x1D5E, 'γ'], [0x1D5F, 'δ'], [0x1D60, 'φ'], [0x1D61, 'χ'],
    [0x00AA, 'a', '阴性序数伪上标 (ª)'],
    [0x00BA, 'o', '阳性序数伪上标 (º，常被误用作度数符 °)'],
    [0x02DA, '°', '上圆圈修饰符 (˚，常被误用作度数符 °)', true]
  ];
  const PSEUDO_SUP_MAP = new Map(
    PSEUDO_SUP_PAIRS.map(([cp, plain, customName, degreeLike]) => [
      cp,
      {
        plain,
        degreeLike: !!degreeLike,
        name: customName || `Unicode 伪上标「${String.fromCodePoint(cp)}」→ 应转上标 ${plain}`
      }
    ])
  );

  /* ---------------- 4. Unicode 伪下标映射表 ---------------- */
  const PSEUDO_SUB_PAIRS = [
    [0x2080, '0'], [0x2081, '1'], [0x2082, '2'], [0x2083, '3'], [0x2084, '4'],
    [0x2085, '5'], [0x2086, '6'], [0x2087, '7'], [0x2088, '8'], [0x2089, '9'],
    [0x208A, '+'], [0x208B, '-'], [0x208C, '='], [0x208D, '('], [0x208E, ')'],
    [0x2090, 'a'], [0x2091, 'e'], [0x2092, 'o'], [0x2093, 'x'], [0x2094, 'e'],
    [0x2095, 'h'], [0x2096, 'k'], [0x2097, 'l'], [0x2098, 'm'], [0x2099, 'n'],
    [0x209A, 'p'], [0x209B, 's'], [0x209C, 't'],
    [0x1D62, 'i'], [0x2C7C, 'j'], [0x1D63, 'r'], [0x1D64, 'u'], [0x1D65, 'v'],
    [0x1D66, 'β'], [0x1D67, 'γ'], [0x1D68, 'ρ'], [0x1D69, 'φ'], [0x1D6A, 'χ']
  ];
  const PSEUDO_SUB_MAP = new Map(
    PSEUDO_SUB_PAIRS.map(([cp, plain]) => [
      cp,
      {
        plain,
        name: `Unicode 伪下标「${String.fromCodePoint(cp)}」→ 应转下标 ${plain}`
      }
    ])
  );

  /* ---------------- 5. 西里尔/希腊同形混淆字母表（混在英文单词中时触发） ---------------- */
  const HOMOGLYPH_MAP = new Map([
    [0x0430, 'a'], [0x0435, 'e'], [0x043E, 'o'], [0x0440, 'p'], [0x0441, 'c'], [0x0443, 'y'], [0x0445, 'x'], [0x0456, 'i'],
    [0x0410, 'A'], [0x0412, 'B'], [0x0415, 'E'], [0x041A, 'K'], [0x041C, 'M'], [0x041D, 'H'], [0x041E, 'O'],
    [0x0420, 'P'], [0x0421, 'C'], [0x0422, 'T'], [0x0425, 'X']
  ]);

  const SAMPLE_TEXT =
    'In\u202Fthis work,\u200B a Cu/ZnO/Al\u2082O\u2083 catalyst (S_BET = 94.6\u202Fm\u00B2\u00B7g\u207B\u00B9) was synthesized via co\u2011precipitation for CO\u2082 hydrogenation to CH\u2083OH.\n' +
    'At \uD835\uDC7B = 240\u00A0\u00BAC and 3.0\u202FMPa (GHSV = 12,000\u202Fcm\u00B3\u00B7g\u207B\u00B9\u00B7h\u207B\u00B9), the CH\u2083OH space\u2011time yield reached 6.8\u00D710\u207B\u00B3\u202Fmol\u00B7g\u207B\u00B9\u00B7h\u207B\u00B9 with an apparent activation energy E\u2090 of 58.4\u202FkJ\u00B7mol\u207B\u00B9 (R\u00B2 = 0.996).\uFEFF\n' +
    'Residual SO\u2084\u00B2\u207B and Na\u207A species (< 50\u202Fppm) were removed by deionized H\u2082O washing.';

  const CAT_META = {
    zero:  { label: '零宽与控制符', cls: 'cat-zero' },
    space: { label: '特殊空格与连字符', cls: 'cat-space' },
    sup:   { label: '伪上标', cls: 'cat-sup' },
    sub:   { label: '伪下标', cls: 'cat-sub' },
    glyph: { label: '伪数学与同形字', cls: 'cat-glyph' }
  };

  function hexCode(cp) {
    return 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isAsciiLatin(ch) {
    if (!ch) return false;
    const c = ch.codePointAt(0);
    return (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A);
  }

  function isMathAlphanumeric(cp) {
    return (cp >= 0x1D400 && cp <= 0x1D7FF) || cp === 0x210E;
  }

  /* 单个码位分类判定 */
  function classifyCodePoint(ch, cp, prevCh, nextCh) {
    if (ZERO_WIDTH_MAP.has(cp)) {
      const info = ZERO_WIDTH_MAP.get(cp);
      return { cat: 'zero', cp, code: hexCode(cp), short: info.short, name: info.name, target: '' };
    }
    if ((cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xE0100 && cp <= 0xE01EF)) {
      return { cat: 'zero', cp, code: hexCode(cp), short: 'VS', name: '异体字选择符 (Variation Selector)', target: '' };
    }
    if (cp >= 0xE0000 && cp <= 0xE007F) {
      return { cat: 'zero', cp, code: hexCode(cp), short: 'TAG', name: 'Unicode 隐写标签字符 (Tags Block)', target: '' };
    }
    if (
      (cp >= 0x0000 && cp <= 0x0008) ||
      cp === 0x000B || cp === 0x000C ||
      (cp >= 0x000E && cp <= 0x001F) ||
      (cp >= 0x007F && cp <= 0x009F)
    ) {
      return { cat: 'zero', cp, code: hexCode(cp), short: 'CTRL', name: '不可见控制字符 (Control Char)', target: '' };
    }

    if (SPECIAL_SPACE_MAP.has(cp)) {
      const info = SPECIAL_SPACE_MAP.get(cp);
      return {
        cat: 'space',
        subType: info.isFullwidthSpace ? 'fullwidth-space' : 'special-space',
        cp,
        code: hexCode(cp),
        short: info.short,
        name: info.name,
        target: info.target
      };
    }

    if (SPECIAL_HYPHEN_MAP.has(cp)) {
      const info = SPECIAL_HYPHEN_MAP.get(cp);
      return {
        cat: 'space',
        subType: 'special-hyphen',
        cp,
        code: hexCode(cp),
        short: info.short,
        name: info.name,
        target: info.target
      };
    }

    if (PSEUDO_SUP_MAP.has(cp)) {
      const info = PSEUDO_SUP_MAP.get(cp);
      const isDegreeImposter = info.degreeLike || (cp === 0x00BA && (/[CFK]/i.test(nextCh) || /\d/.test(prevCh)));
      const plain = isDegreeImposter ? '°' : info.plain;
      return {
        cat: 'sup',
        degreeLike: isDegreeImposter,
        cp,
        code: hexCode(cp),
        short: ch,
        name: info.name,
        plain,
        target: plain
      };
    }

    if (PSEUDO_SUB_MAP.has(cp)) {
      const info = PSEUDO_SUB_MAP.get(cp);
      return {
        cat: 'sub',
        cp,
        code: hexCode(cp),
        short: ch,
        name: info.name,
        plain: info.plain,
        target: info.plain
      };
    }

    if (isMathAlphanumeric(cp)) {
      const plain = ch.normalize('NFKC');
      return {
        cat: 'glyph',
        cp,
        code: hexCode(cp),
        short: ch,
        name: `Unicode 伪数学粗斜体「${ch}」→ 标准字符 ${plain}`,
        plain,
        target: plain
      };
    }

    if (HOMOGLYPH_MAP.has(cp) && (isAsciiLatin(prevCh) || isAsciiLatin(nextCh))) {
      const plain = HOMOGLYPH_MAP.get(cp);
      return {
        cat: 'glyph',
        cp,
        code: hexCode(cp),
        short: ch,
        name: `西里尔同形混淆字母「${ch}」→ 拉丁字母 ${plain}`,
        plain,
        target: plain
      };
    }

    return null;
  }

  /* 全文逐码位扫描（完整支持 Astral Plane > U+FFFF） */
  function scanText(text) {
    const raw = String(text || '');
    const chars = Array.from(raw);
    const tokens = [];
    const findings = [];
    const byCode = new Map();
    const counts = { total: 0, zero: 0, space: 0, sup: 0, sub: 0, glyph: 0 };

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const cp = ch.codePointAt(0);
      const prevCh = i > 0 ? chars[i - 1] : '';
      const nextCh = i + 1 < chars.length ? chars[i + 1] : '';
      const hit = classifyCodePoint(ch, cp, prevCh, nextCh);

      if (!hit) {
        tokens.push({ type: 'plain', ch });
        continue;
      }

      const token = { ...hit, type: 'hit', ch, index: i };
      tokens.push(token);
      findings.push(token);
      counts.total += 1;
      counts[hit.cat] += 1;

      let group = byCode.get(hit.code);
      if (!group) {
        const start = Math.max(0, i - 8);
        const end = Math.min(chars.length, i + 9);
        const before = chars.slice(start, i).join('').replace(/\r?\n/g, '↵');
        const after = chars.slice(i + 1, end).join('').replace(/\r?\n/g, '↵');
        group = {
          code: hit.code,
          cp: hit.cp,
          cat: hit.cat,
          subType: hit.subType || '',
          degreeLike: !!hit.degreeLike,
          ch,
          short: hit.short,
          name: hit.name,
          plain: hit.plain || hit.target || '',
          count: 0,
          contextBefore: (start > 0 ? '…' : '') + before,
          contextAfter: after + (end < chars.length ? '…' : '')
        };
        byCode.set(hit.code, group);
      }
      group.count += 1;
    }

    const groups = Array.from(byCode.values()).sort((a, b) => {
      const order = { zero: 0, space: 1, sup: 2, sub: 3, glyph: 4 };
      return (order[a.cat] - order[b.cat]) || (b.count - a.count);
    });

    return {
      raw,
      charCount: chars.length,
      lineCount: raw ? raw.split(/\r\n|\r|\n/).length : 0,
      tokens,
      findings,
      groups,
      counts
    };
  }

  /* 根据用户规则生成：1) 纯文本结果；2) Word/PPT 富文本 HTML（含真正的 <sup>/<sub>） */
  function buildSanitized(scanResult, prefs) {
    const p = prefs || WatermarkTool.prefs;
    const segments = []; // { kind: 'text' | 'sup' | 'sub', text: string }

    const pushSeg = (kind, str) => {
      if (!str) return;
      const last = segments[segments.length - 1];
      if (last && last.kind === kind) last.text += str;
      else segments.push({ kind, text: str });
    };

    for (const tok of scanResult.tokens) {
      if (tok.type === 'plain') {
        pushSeg('text', tok.ch);
        continue;
      }

      if (tok.cat === 'zero') {
        if (!p.cleanZero) pushSeg('text', tok.ch);
        continue;
      }

      if (tok.cat === 'space') {
        if (tok.subType === 'fullwidth-space') {
          pushSeg('text', p.cleanFullwidthSpace ? ' ' : tok.ch);
        } else if (tok.subType === 'special-hyphen') {
          pushSeg('text', p.cleanHyphen ? tok.target : tok.ch);
        } else {
          pushSeg('text', p.cleanSpace ? tok.target : tok.ch);
        }
        continue;
      }

      if (tok.cat === 'glyph') {
        pushSeg('text', p.cleanGlyph ? tok.plain : tok.ch);
        continue;
      }

      if (tok.cat === 'sup') {
        if (p.scriptMode === 'keep') {
          pushSeg('text', tok.ch);
        } else if (tok.degreeLike) {
          pushSeg('text', '°');
        } else {
          pushSeg('sup', tok.plain);
        }
        continue;
      }

      if (tok.cat === 'sub') {
        if (p.scriptMode === 'keep') {
          pushSeg('text', tok.ch);
        } else {
          pushSeg('sub', tok.plain);
        }
        continue;
      }
    }

    // 组装富文本 HTML（供预览与 Word/PPT 剪贴板粘贴）
    let richBody = '';
    for (const seg of segments) {
      const safe = esc(seg.text).replace(/\r?\n/g, '<br>');
      if (seg.kind === 'sup') richBody += `<sup>${safe}</sup>`;
      else if (seg.kind === 'sub') richBody += `<sub>${safe}</sub>`;
      else richBody += safe;
    }

    // 组装不同模式下的纯文本输出
    let plainOut = '';
    if (p.scriptMode === 'latex') {
      for (let i = 0; i < segments.length; i++) {
        const cur = segments[i];
        const nxt = segments[i + 1];
        if (cur.kind === 'sub' && nxt && nxt.kind === 'sup') {
          plainOut += `$_{${cur.text}}^{${nxt.text}}$`;
          i += 1;
        } else if (cur.kind === 'sup' && nxt && nxt.kind === 'sub') {
          plainOut += `$^{${cur.text}}_{${nxt.text}}$`;
          i += 1;
        } else if (cur.kind === 'sup') {
          plainOut += `$^{${cur.text}}$`;
        } else if (cur.kind === 'sub') {
          plainOut += `$_{${cur.text}}$`;
        } else {
          plainOut += cur.text;
        }
      }
    } else if (p.scriptMode === 'html') {
      for (const seg of segments) {
        if (seg.kind === 'sup') plainOut += `<sup>${seg.text}</sup>`;
        else if (seg.kind === 'sub') plainOut += `<sub>${seg.text}</sub>`;
        else plainOut += seg.text;
      }
    } else {
      // 'rich' 的纯文本回退、'plain' 普通字符还原、'keep' 原样保留
      for (const seg of segments) plainOut += seg.text;
    }

    const clipboardHtml =
      '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><!--StartFragment-->' +
      `<span style="font-family:'Times New Roman','SimSun',serif;font-size:12pt;">${richBody}</span>` +
      '<!--EndFragment--></body></html>';

    return { plainOut, richBody, clipboardHtml, segments };
  }

  /* 可靠剪贴板写入（优先 ClipboardItem，兼容回退 copy 事件） */
  async function copyRichAndPlain(html, plain) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof ClipboardItem !== 'undefined') {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' })
        });
        await navigator.clipboard.write([item]);
        return true;
      }
    } catch (_) { /* 回退到 execCommand */ }

    return new Promise((resolve) => {
      const onCopy = (event) => {
        event.preventDefault();
        if (event.clipboardData) {
          event.clipboardData.setData('text/html', html);
          event.clipboardData.setData('text/plain', plain);
        }
      };
      document.addEventListener('copy', onCopy, { once: true });
      const ta = document.createElement('textarea');
      ta.value = plain || ' ';
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      document.removeEventListener('copy', onCopy);
      ta.remove();
      resolve(ok);
    });
  }

  async function copyPlainText(plain) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(plain);
        return true;
      }
    } catch (_) { /* fallback */ }
    const ta = document.createElement('textarea');
    ta.value = plain;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }

  /* ---------------- 6. 页面控制器 ---------------- */
  const WatermarkTool = {
    mounted: false,
    filterCat: 'all',
    focusedCode: null,
    lastScan: null,
    lastSanitized: null,
    prefs: {
      cleanZero: true,
      cleanSpace: true,
      cleanFullwidthSpace: false,
      cleanHyphen: true,
      cleanGlyph: true,
      scriptMode: 'rich' // 'rich' | 'plain' | 'latex' | 'html' | 'keep'
    },

    loadPrefs() {
      try {
        const saved = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
        if (saved && typeof saved === 'object') {
          this.prefs = { ...this.prefs, ...saved };
        }
      } catch (_) { /* ignore */ }
    },

    savePrefs() {
      try {
        localStorage.setItem(PREF_KEY, JSON.stringify(this.prefs));
      } catch (_) { /* ignore */ }
    },

    mount() {
      if (this.mounted) return;
      const root = document.getElementById('page-watermark');
      if (!root) return;
      this.loadPrefs();

      root.innerHTML = `
        <header class="page-head">
          <div>
            <h1>文本水印与伪上下标检测</h1>
            <p class="page-sub">纯本地离线扫描 · 识别零宽隐形字符、ChatGPT 特殊空格/连字符与化学式 Unicode 伪上下标</p>
          </div>
          <div class="head-actions">
            <span class="wm-privacy-pill" title="所有文本仅在当前窗口内存中扫描，绝不联网上传"><i></i>本地离线 · 零上传</span>
            <button class="btn" type="button" id="wmSampleBtn">载入科研示例</button>
            <button class="btn" type="button" id="wmClearBtn">清空</button>
            <button class="btn btn-primary" type="button" id="wmPasteBtn">粘贴并检测</button>
          </div>
        </header>

        <div class="wm-wrap">
          <div class="wm-kpis">
            <div class="wm-kpi is-clean" id="wmKpiTotalCard">
              <div class="wm-kpi-top"><span>总体扫描状态</span><span class="wm-kpi-badge" id="wmKpiStatusBadge">待输入</span></div>
              <strong id="wmKpiTotalVal">0 处标记</strong>
              <small id="wmKpiTotalSub">0 字符 · 0 行</small>
            </div>
            <div class="wm-kpi" id="wmKpiZeroCard">
              <div class="wm-kpi-top"><span>零宽与隐形控制符</span><span class="wm-kpi-badge">高危水印</span></div>
              <strong id="wmKpiZeroVal">0</strong>
              <small id="wmKpiZeroSub">ZWSP / BOM / 方向与隐写符</small>
            </div>
            <div class="wm-kpi" id="wmKpiSpaceCard">
              <div class="wm-kpi-top"><span>特殊空格与连字符</span><span class="wm-kpi-badge">排版痕迹</span></div>
              <strong id="wmKpiSpaceVal">0</strong>
              <small id="wmKpiSpaceSub">U+202F / U+00A0 / U+2011 等</small>
            </div>
            <div class="wm-kpi" id="wmKpiScriptCard">
              <div class="wm-kpi-top"><span>伪上下标与伪数学字</span><span class="wm-kpi-badge">公式规范</span></div>
              <strong id="wmKpiScriptVal">0</strong>
              <small id="wmKpiScriptSub">上标 0 · 下标 0 · 伪斜体/同形 0</small>
            </div>
          </div>

          <div class="wm-grid">
            <!-- 左栏：原文输入 + X-Ray 透视高亮 -->
            <div class="wm-col">
              <section class="wm-panel">
                <div class="wm-panel-head">
                  <h2 class="wm-panel-title">待检原文</h2>
                  <span class="wm-panel-sub" id="wmInputCounter">支持直接粘贴 ChatGPT / Claude / DeepSeek 或 PDF 复制段落</span>
                </div>
                <textarea class="wm-textarea" id="wmInput" placeholder="在此粘贴论文草稿、审稿回复、化学式或 AI 生成段落，系统将实时离线扫描隐藏字符与伪上下标…"></textarea>
              </section>

              <section class="wm-panel">
                <div class="wm-panel-head">
                  <h2 class="wm-panel-title">X-Ray 码位透视视图</h2>
                  <span class="wm-panel-sub" id="wmFocusHint">悬停彩色标记可查看精确 Unicode 码位</span>
                </div>
                <div class="wm-filters" id="wmFilters">
                  <button type="button" class="wm-filter-btn active" data-cat="all">全部 <b id="wmCntAll">0</b></button>
                  <button type="button" class="wm-filter-btn" data-cat="zero">零宽控制 <b id="wmCntZero">0</b></button>
                  <button type="button" class="wm-filter-btn" data-cat="space">特殊空格/连字符 <b id="wmCntSpace">0</b></button>
                  <button type="button" class="wm-filter-btn" data-cat="sup">伪上标 <b id="wmCntSup">0</b></button>
                  <button type="button" class="wm-filter-btn" data-cat="sub">伪下标 <b id="wmCntSub">0</b></button>
                  <button type="button" class="wm-filter-btn" data-cat="glyph">伪数学/同形字 <b id="wmCntGlyph">0</b></button>
                </div>
                <div class="wm-xray" id="wmXray" aria-live="polite">
                  <div class="wm-xray-empty">粘贴或输入文本后，所有肉眼不可见的零宽字符与 Unicode 伪上下标将在此处高亮显形</div>
                </div>
              </section>
            </div>

            <!-- 右栏：清洗与伪上下标转换输出 -->
            <div class="wm-col">
              <section class="wm-panel">
                <div class="wm-panel-head">
                  <h2 class="wm-panel-title">清洗规则与伪上下标转换</h2>
                  <span class="wm-panel-sub">偏好自动保存在本机</span>
                </div>

                <div class="wm-rules">
                  <div class="wm-checks">
                    <label class="wm-check"><input type="checkbox" id="wmOptZero"> <span>剔除零宽与隐形控制符</span></label>
                    <label class="wm-check"><input type="checkbox" id="wmOptSpace"> <span>特殊空格转标准空格 (U+202F/00A0)</span></label>
                    <label class="wm-check"><input type="checkbox" id="wmOptHyphen"> <span>不换行连字符/减号转标准 <code>-</code></span></label>
                    <label class="wm-check"><input type="checkbox" id="wmOptGlyph"> <span>还原伪数学粗斜体与同形字 (𝑻→T)</span></label>
                    <label class="wm-check"><input type="checkbox" id="wmOptFullSpace"> <span>中文全角空格 (U+3000) 也转半角</span></label>
                  </div>

                  <div class="wm-mode-row">
                    <div class="wm-mode-label">
                      <span>伪上下标处理方式（如 CO₂、Al₂O₃、m²·g⁻¹、SO₄²⁻）</span>
                    </div>
                    <div class="wm-mode-seg" id="wmModeSeg">
                      <button type="button" class="wm-mode-btn" data-mode="rich">Word / PPT 真上下标</button>
                      <button type="button" class="wm-mode-btn" data-mode="plain">还原普通字符 (CO2)</button>
                      <button type="button" class="wm-mode-btn" data-mode="latex">转 LaTeX ($_{2}$)</button>
                      <button type="button" class="wm-mode-btn" data-mode="html">转 HTML (&lt;sub&gt;)</button>
                      <button type="button" class="wm-mode-btn" data-mode="keep">保留原样</button>
                    </div>
                  </div>
                </div>

                <div class="wm-rich-box" id="wmRichBox">
                  <div class="wm-rich-head">
                    <span>富文本真上下标排版预览（粘贴至 Word / WPS / PPT 自动转为原生上下标格式）</span>
                  </div>
                  <div class="wm-rich-preview" id="wmRichPreview">暂无内容</div>
                </div>

                <textarea class="wm-textarea" id="wmOutput" readonly placeholder="净化与转换后的净文本将实时生成在这里…"></textarea>

                <div class="wm-actions">
                  <button class="btn btn-primary" type="button" id="wmCopyRichBtn">复制富文本（粘贴至 Word / PPT 变真上下标）</button>
                  <button class="btn" type="button" id="wmCopyPlainBtn">复制纯文本</button>
                  <button class="btn" type="button" id="wmApplyBackBtn" title="将净化后的纯文本写回左侧输入框以复核零残留">用纯文本替换原文</button>
                </div>
              </section>
            </div>
          </div>

          <!-- 底部：检出码位汇总明细表 -->
          <section class="wm-panel">
            <div class="wm-panel-head">
              <h2 class="wm-panel-title">检出字符码位明细表</h2>
              <span class="wm-panel-sub" id="wmTableHint">点击任意一行可在上方 X-Ray 透视窗中单独聚焦定位该字符</span>
            </div>
            <div class="wm-table-wrap" id="wmTableWrap">
              <div class="empty-tip">暂未检出非常规 Unicode 字符或伪上下标</div>
            </div>
          </section>
        </div>
      `;

      this.syncControlsFromPrefs();
      this.bindEvents();
      this.mounted = true;
      this.runAnalysis();
    },

    syncControlsFromPrefs() {
      const p = this.prefs;
      const setChk = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = !!val;
      };
      setChk('wmOptZero', p.cleanZero);
      setChk('wmOptSpace', p.cleanSpace);
      setChk('wmOptHyphen', p.cleanHyphen);
      setChk('wmOptGlyph', p.cleanGlyph);
      setChk('wmOptFullSpace', p.cleanFullwidthSpace);

      document.querySelectorAll('#wmModeSeg .wm-mode-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mode === p.scriptMode);
      });
    },

    bindEvents() {
      const input = document.getElementById('wmInput');
      let timer = null;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.focusedCode = null;
          this.runAnalysis();
        }, 60);
      });

      document.getElementById('wmPasteBtn').addEventListener('click', async () => {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
            const text = await navigator.clipboard.readText();
            if (!text) {
              App.toast('剪贴板为空，请先复制待检文本', 'info');
              input.focus();
              return;
            }
            input.value = text;
            this.focusedCode = null;
            this.runAnalysis();
            App.toast('已从剪贴板载入并完成扫描', 'ok', 2200);
            return;
          }
        } catch (_) { /* fallback */ }
        input.focus();
        App.toast('请按 Ctrl+V 粘贴待检文本', 'info');
      });

      document.getElementById('wmSampleBtn').addEventListener('click', () => {
        input.value = SAMPLE_TEXT;
        this.focusedCode = null;
        this.filterCat = 'all';
        this.updateFilterButtons();
        this.runAnalysis();
        App.toast('已载入催化科研示例段落（含隐藏字符与伪上下标）', 'info', 2400);
      });

      document.getElementById('wmClearBtn').addEventListener('click', () => {
        input.value = '';
        this.focusedCode = null;
        this.filterCat = 'all';
        this.updateFilterButtons();
        this.runAnalysis();
        input.focus();
      });

      // 清洗复选框
      const bindOpt = (id, key) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
          this.prefs[key] = el.checked;
          this.savePrefs();
          this.refreshOutputOnly();
        });
      };
      bindOpt('wmOptZero', 'cleanZero');
      bindOpt('wmOptSpace', 'cleanSpace');
      bindOpt('wmOptHyphen', 'cleanHyphen');
      bindOpt('wmOptGlyph', 'cleanGlyph');
      bindOpt('wmOptFullSpace', 'cleanFullwidthSpace');

      // 伪上下标处理模式切换
      document.getElementById('wmModeSeg').addEventListener('click', (event) => {
        const btn = event.target.closest('.wm-mode-btn');
        if (!btn) return;
        this.prefs.scriptMode = btn.dataset.mode;
        this.savePrefs();
        this.syncControlsFromPrefs();
        this.refreshOutputOnly();
      });

      // X-Ray 类别筛选
      document.getElementById('wmFilters').addEventListener('click', (event) => {
        const btn = event.target.closest('.wm-filter-btn');
        if (!btn) return;
        this.filterCat = btn.dataset.cat;
        this.focusedCode = null;
        this.updateFilterButtons();
        this.applyXrayHighlightFilter();
        this.renderBreakdownTable();
      });

      // 点击 X-Ray 胶囊复制码位或切换聚焦
      document.getElementById('wmXray').addEventListener('click', (event) => {
        const mark = event.target.closest('.wm-mark');
        if (!mark) return;
        const code = mark.dataset.code;
        this.focusedCode = this.focusedCode === code ? null : code;
        this.applyXrayHighlightFilter();
        this.renderBreakdownTable();
      });

      // 点击明细表行聚焦定位
      document.getElementById('wmTableWrap').addEventListener('click', (event) => {
        const row = event.target.closest('tr[data-code]');
        if (!row) return;
        const code = row.dataset.code;
        this.focusedCode = this.focusedCode === code ? null : code;
        this.applyXrayHighlightFilter();
        this.renderBreakdownTable();
        if (this.focusedCode) {
          const first = document.querySelector(`#wmXray .wm-mark[data-code="${this.focusedCode}"]`);
          if (first && first.scrollIntoView) {
            first.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
      });

      // 复制富文本（Word/PPT 真上下标）
      document.getElementById('wmCopyRichBtn').addEventListener('click', async () => {
        if (!this.lastScan || !this.lastScan.raw) {
          App.toast('暂无可复制的文本', 'info');
          return;
        }
        // 即使当前在其它文本查看模式，富文本按钮也始终按富文本真上下标输出（除非用户选了 keep）
        const richRes = this.prefs.scriptMode === 'keep'
          ? this.lastSanitized
          : buildSanitized(this.lastScan, { ...this.prefs, scriptMode: 'rich' });
        const ok = await copyRichAndPlain(richRes.clipboardHtml, richRes.plainOut);
        if (ok) App.toast('已复制富文本！粘贴至 Word / WPS / PPT 将自动变为原生真上下标', 'ok', 3200);
        else App.toast('复制失败，请手动选中复制', 'error');
      });

      // 复制纯文本
      document.getElementById('wmCopyPlainBtn').addEventListener('click', async () => {
        if (!this.lastSanitized || !this.lastScan || !this.lastScan.raw) {
          App.toast('暂无可复制的文本', 'info');
          return;
        }
        const ok = await copyPlainText(this.lastSanitized.plainOut);
        if (ok) App.toast('净化后的纯文本已复制', 'ok', 2200);
        else App.toast('复制失败，请手动复制', 'error');
      });

      // 回填原文验证
      document.getElementById('wmApplyBackBtn').addEventListener('click', () => {
        if (!this.lastSanitized || !this.lastScan || !this.lastScan.raw) return;
        input.value = this.lastSanitized.plainOut;
        this.focusedCode = null;
        this.runAnalysis();
        App.toast('已用净化结果替换原文并重新校验', 'ok', 2200);
      });
    },

    updateFilterButtons() {
      document.querySelectorAll('#wmFilters .wm-filter-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.cat === this.filterCat);
      });
    },

    runAnalysis() {
      const input = document.getElementById('wmInput');
      if (!input) return;
      const scan = scanText(input.value);
      this.lastScan = scan;

      this.renderKpis(scan);
      this.renderXray(scan);
      this.refreshOutputOnly();
    },

    refreshOutputOnly() {
      if (!this.lastScan) return;
      const sanitized = buildSanitized(this.lastScan, this.prefs);
      this.lastSanitized = sanitized;

      const out = document.getElementById('wmOutput');
      out.value = sanitized.plainOut;
      out.classList.toggle('is-mono', this.prefs.scriptMode === 'latex' || this.prefs.scriptMode === 'html');

      const richBox = document.getElementById('wmRichBox');
      const richPreview = document.getElementById('wmRichPreview');
      const hasScripts = (this.lastScan.counts.sup + this.lastScan.counts.sub) > 0;
      const showRich = this.prefs.scriptMode === 'rich' || hasScripts;
      richBox.style.display = this.lastScan.raw && showRich ? '' : 'none';
      const previewSource = this.prefs.scriptMode === 'keep'
        ? sanitized
        : buildSanitized(this.lastScan, { ...this.prefs, scriptMode: 'rich' });
      richPreview.innerHTML = previewSource.richBody || '暂无内容';

      this.renderBreakdownTable();
    },

    renderKpis(scan) {
      const c = scan.counts;
      const hasText = scan.charCount > 0;

      document.getElementById('wmInputCounter').textContent = hasText
        ? `共 ${scan.charCount} 字符 · ${scan.lineCount} 行`
        : '支持直接粘贴 ChatGPT / Claude / DeepSeek 或 PDF 复制段落';

      const totalCard = document.getElementById('wmKpiTotalCard');
      const badge = document.getElementById('wmKpiStatusBadge');
      totalCard.className = 'wm-kpi ' + (!hasText ? 'is-clean' : c.zero > 0 ? 'is-danger' : c.total > 0 ? 'is-warn' : 'is-clean');
      badge.textContent = !hasText ? '待输入' : c.total === 0 ? '纯净文本' : '发现标记';
      document.getElementById('wmKpiTotalVal').textContent = !hasText
        ? '0 处标记'
        : c.total === 0 ? '未检出异常' : `检出 ${c.total} 处`;
      document.getElementById('wmKpiTotalSub').textContent = `${scan.charCount} 字符 · ${scan.groups.length} 种异常码位`;

      const zeroCard = document.getElementById('wmKpiZeroCard');
      zeroCard.className = 'wm-kpi' + (c.zero > 0 ? ' is-danger' : '');
      document.getElementById('wmKpiZeroVal').textContent = String(c.zero);
      const zeroCodes = scan.groups.filter((g) => g.cat === 'zero').map((g) => g.code).slice(0, 3).join(', ');
      document.getElementById('wmKpiZeroSub').textContent = zeroCodes || '未发现零宽或隐形控制符';

      const spaceCard = document.getElementById('wmKpiSpaceCard');
      spaceCard.className = 'wm-kpi' + (c.space > 0 ? ' is-warn' : '');
      document.getElementById('wmKpiSpaceVal').textContent = String(c.space);
      const spaceCodes = scan.groups.filter((g) => g.cat === 'space').map((g) => `${g.short}(${g.code})`).slice(0, 2).join(' · ');
      document.getElementById('wmKpiSpaceSub').textContent = spaceCodes || '未发现非常规空格或连字符';

      const scriptTotal = c.sup + c.sub + c.glyph;
      const scriptCard = document.getElementById('wmKpiScriptCard');
      scriptCard.className = 'wm-kpi' + (scriptTotal > 0 ? ' is-script' : '');
      document.getElementById('wmKpiScriptVal').textContent = String(scriptTotal);
      document.getElementById('wmKpiScriptSub').textContent = `伪上标 ${c.sup} · 伪下标 ${c.sub} · 伪数学/同形 ${c.glyph}`;

      document.getElementById('wmCntAll').textContent = String(c.total);
      document.getElementById('wmCntZero').textContent = String(c.zero);
      document.getElementById('wmCntSpace').textContent = String(c.space);
      document.getElementById('wmCntSup').textContent = String(c.sup);
      document.getElementById('wmCntSub').textContent = String(c.sub);
      document.getElementById('wmCntGlyph').textContent = String(c.glyph);
    },

    renderXray(scan) {
      const box = document.getElementById('wmXray');
      if (!scan.raw) {
        box.innerHTML = '<div class="wm-xray-empty">粘贴或输入文本后，所有肉眼不可见的零宽字符与 Unicode 伪上下标将在此处高亮显形</div>';
        return;
      }

      const html = scan.tokens.map((tok) => {
        if (tok.type === 'plain') return esc(tok.ch);
        const cls = CAT_META[tok.cat]?.cls || 'cat-zero';
        const tip = `${tok.name} [${tok.code}]`;
        if (tok.cat === 'zero' || tok.cat === 'space') {
          return `<span class="wm-mark ${cls}" data-cat="${tok.cat}" data-code="${tok.code}" title="${esc(tip)}">${esc(tok.short)}<span class="wm-mark-code">${tok.code}</span></span>`;
        }
        return `<span class="wm-mark ${cls}" data-cat="${tok.cat}" data-code="${tok.code}" title="${esc(tip)}">${esc(tok.ch)}<span class="wm-mark-code">${tok.code}</span></span>`;
      }).join('');

      box.innerHTML = html;
      this.applyXrayHighlightFilter();
    },

    applyXrayHighlightFilter() {
      const hint = document.getElementById('wmFocusHint');
      if (this.focusedCode) {
        hint.textContent = `当前聚焦码位：${this.focusedCode}（再次点击可取消聚焦）`;
      } else if (this.filterCat !== 'all') {
        hint.textContent = `当前筛选：${CAT_META[this.filterCat]?.label || '全部'}`;
      } else {
        hint.textContent = '悬停彩色标记可查看精确 Unicode 码位，点击可单独聚焦该码位';
      }

      document.querySelectorAll('#wmXray .wm-mark').forEach((el) => {
        const matchCat = this.filterCat === 'all' || el.dataset.cat === this.filterCat;
        const matchCode = !this.focusedCode || el.dataset.code === this.focusedCode;
        el.classList.toggle('is-dimmed', !(matchCat && matchCode));
        el.classList.toggle('is-focused', !!this.focusedCode && el.dataset.code === this.focusedCode);
      });
    },

    targetDescForGroup(g) {
      const p = this.prefs;
      if (g.cat === 'zero') return p.cleanZero ? '直接剔除' : '保留原样';
      if (g.cat === 'space') {
        if (g.subType === 'fullwidth-space') return p.cleanFullwidthSpace ? '标准空格 (U+0020)' : '保留全角空格';
        if (g.subType === 'special-hyphen') return p.cleanHyphen ? '标准连字符 - (U+002D)' : '保留原样';
        return p.cleanSpace ? '标准空格 (U+0020)' : '保留原样';
      }
      if (g.cat === 'glyph') return p.cleanGlyph ? `标准字符 ${g.plain}` : '保留原样';
      if (g.degreeLike && p.scriptMode !== 'keep') return '标准度数符 ° (U+00B0)';
      if (g.cat === 'sup') {
        if (p.scriptMode === 'keep') return '保留原样';
        if (p.scriptMode === 'rich') return `Word 真上标 <sup>${g.plain}</sup>`;
        if (p.scriptMode === 'latex') return `LaTeX $^{${g.plain}}$`;
        if (p.scriptMode === 'html') return `<sup>${g.plain}</sup>`;
        return `普通字符 ${g.plain}`;
      }
      if (g.cat === 'sub') {
        if (p.scriptMode === 'keep') return '保留原样';
        if (p.scriptMode === 'rich') return `Word 真下标 <sub>${g.plain}</sub>`;
        if (p.scriptMode === 'latex') return `LaTeX $_{${g.plain}}$`;
        if (p.scriptMode === 'html') return `<sub>${g.plain}</sub>`;
        return `普通字符 ${g.plain}`;
      }
      return '';
    },

    renderBreakdownTable() {
      const wrap = document.getElementById('wmTableWrap');
      if (!wrap || !this.lastScan) return;
      const groups = this.lastScan.groups.filter((g) => this.filterCat === 'all' || g.cat === this.filterCat);

      if (!groups.length) {
        wrap.innerHTML = `<div class="empty-tip">${
          !this.lastScan.raw
            ? '暂未检出非常规 Unicode 字符或伪上下标'
            : this.filterCat === 'all'
              ? '当前文本非常干净，未检出任何隐形水印、特殊空格或伪上下标'
              : '该分类下未检出异常字符'
        }</div>`;
        return;
      }

      const rows = groups.map((g) => {
        const meta = CAT_META[g.cat] || CAT_META.zero;
        const active = this.focusedCode === g.code ? ' class="is-active"' : '';
        const visual = (g.cat === 'zero' || g.cat === 'space') ? `[${g.short}]` : g.ch;
        return `<tr data-code="${g.code}"${active}>
          <td><strong>${esc(visual)}</strong></td>
          <td><span class="wm-code-pill">${g.code}</span></td>
          <td><span class="wm-cat-tag ${meta.cls}">${esc(meta.label)}</span></td>
          <td>${esc(g.name)}</td>
          <td><strong>${g.count}</strong></td>
          <td><code>${esc(this.targetDescForGroup(g))}</code></td>
          <td class="wm-ctx" title="${esc(g.contextBefore + visual + g.contextAfter)}">${esc(g.contextBefore)}<mark>${esc(visual)}</mark>${esc(g.contextAfter)}</td>
        </tr>`;
      }).join('');

      wrap.innerHTML = `
        <table class="wm-table">
          <thead>
            <tr>
              <th>检出符号</th>
              <th>Unicode 码位</th>
              <th>类别</th>
              <th>说明与风险</th>
              <th>次数</th>
              <th>当前处理动作</th>
              <th>上下文位置示例</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    },

    render() {
      this.mount();
    },

    /* 暴露纯函数便于单元测试与控制台调用 */
    scanText,
    buildSanitized
  };

  global.WatermarkTool = WatermarkTool;
})(typeof window !== 'undefined' ? window : globalThis);
