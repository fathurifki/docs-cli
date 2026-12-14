const { visualLength, padRight, normalizeTableGrid, renderBoxTable } = require('./table');
const { toMarkdownToon, suggestExportPath, exportToMarkdownToon, estimateTokens } = require('./toon');

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';
const CLEAR_SCREEN = '\x1b[2J\x1b[H';

const THEMES = {
  amber: {
    name: 'AMBER CRT',
    primary: '\x1b[38;5;214m',
    accent: '\x1b[38;5;222m',
    secondary: '\x1b[38;5;178m',
    text: '\x1b[38;5;252m',
    muted: '\x1b[38;5;243m',
    ok: '\x1b[38;5;114m',
    err: '\x1b[38;5;203m',
    selected: '\x1b[48;5;214m\x1b[38;5;16m\x1b[1m'
  },
  green: {
    name: 'PHOSPHOR GREEN',
    primary: '\x1b[38;5;82m',
    accent: '\x1b[38;5;156m',
    secondary: '\x1b[38;5;40m',
    text: '\x1b[38;5;194m',
    muted: '\x1b[38;5;242m',
    ok: '\x1b[38;5;118m',
    err: '\x1b[38;5;203m',
    selected: '\x1b[48;5;82m\x1b[38;5;16m\x1b[1m'
  },
  cyan: {
    name: 'CYBERDECK CYAN',
    primary: '\x1b[38;5;51m',
    accent: '\x1b[38;5;213m',
    secondary: '\x1b[38;5;39m',
    text: '\x1b[38;5;255m',
    muted: '\x1b[38;5;244m',
    ok: '\x1b[38;5;120m',
    err: '\x1b[38;5;204m',
    selected: '\x1b[48;5;51m\x1b[38;5;16m\x1b[1m'
  }
};

const THEME_ORDER = ['amber', 'green', 'cyan'];

function truncateVisual(str, maxLen) {
  const chars = [...String(str || '')];
  if (chars.length <= maxLen) return chars.join('');
  if (maxLen <= 1) return chars.slice(0, maxLen).join('');
  return chars.slice(0, maxLen - 1).join('') + '…';
}

function getBoxWidth() {
  const cols = process.stdout.columns || 90;
  return Math.max(66, Math.min(cols - 2, 92));
}

function renderBanner(theme, boxWidth) {
  const inner = boxWidth - 2;
  const art = [
    '██████╗  ██████╗  ██████╗ ███████╗     ██████╗ ██╗     ██╗',
    '██╔══██╗██╔═══██╗██╔════╝ ██╔════╝    ██╔════╝ ██║     ██║',
    '██║  ██║██║   ██║██║      ███████╗    ██║      ██║     ██║',
    '██║  ██║██║   ██║██║      ╚════██║    ██║      ██║     ██║',
    '██████╔╝╚██████╔╝╚██████╗ ███████║    ╚██████╗ ███████╗██║',
    '╚═════╝  ╚═════╝  ╚═════╝ ╚══════╝     ╚═════╝ ╚══════╝╚═╝'
  ];

  const subtitle = 'GOOGLE DOCS & SHEETS RETRO CLI // TOON .MD EXPORTER v2.0';
  const lines = [];
  lines.push(`${theme.primary}╔${'═'.repeat(inner)}╗${RESET}`);
  for (const row of art) {
    const fitted = truncateVisual(row, inner - 2);
    const leftPad = Math.max(0, Math.floor((inner - visualLength(fitted)) / 2));
    const padded = ' '.repeat(leftPad) + fitted;
    lines.push(`${theme.primary}║${theme.accent}${BOLD}${padRight(padded, inner)}${RESET}${theme.primary}║${RESET}`);
  }
  const subPad = Math.max(0, Math.floor((inner - visualLength(subtitle)) / 2));
  lines.push(`${theme.primary}║${theme.secondary}${padRight(' '.repeat(subPad) + subtitle, inner)}${RESET}${theme.primary}║${RESET}`);
  lines.push(`${theme.primary}╠${'═'.repeat(inner)}╣${RESET}`);
  return lines;
}

function renderStatusRow(state, theme, boxWidth) {
  const inner = boxWidth - 2;
  const targetStr = state.result
    ? truncateVisual(state.result.title || state.result.id, 24)
    : 'Belum ada data';
  const typeBadge = state.result
    ? (state.result.type === 'sheet' ? 'SHEET' : 'DOCS')
    : 'NONE';
  const tokenStr = state.result
    ? `~${estimateTokens(toMarkdownToon(state.result))} tok`
    : '-';

  const bar = ` TARGET: ${targetStr} | TYPE: ${typeBadge} | COOKIES: ${state.cookies.length} | TOON: ${tokenStr} | ${theme.name}`;
  const fitted = padRight(truncateVisual(bar, inner), inner);
  return [
    `${theme.primary}║${theme.text}${fitted}${RESET}${theme.primary}║${RESET}`,
    `${theme.primary}╚${'═'.repeat(inner)}╝${RESET}`
  ];
}

function makeFramedBox(title, bodyLines, theme, boxWidth) {
  const inner = boxWidth - 2;
  const titleLabel = title ? `─[ ${title} ]` : '';
  const topFill = Math.max(0, inner - visualLength(titleLabel));
  const out = [`${theme.primary}┌${titleLabel}${'─'.repeat(topFill)}┐${RESET}`];

  for (const entry of bodyLines) {
    const raw = typeof entry === 'string' ? entry : entry.plain;
    const styled = typeof entry === 'string' ? `${theme.text}${entry}${RESET}` : entry.styled;
    const extraPad = Math.max(0, inner - visualLength(raw));
    out.push(`${theme.primary}│${RESET}${styled}${' '.repeat(extraPad)}${theme.primary}│${RESET}`);
  }

  out.push(`${theme.primary}└${'─'.repeat(inner)}┘${RESET}`);
  return out;
}

function createKeyReader() {
  return new Promise((resolve) => {
    const onData = (buf) => {
      process.stdin.removeListener('data', onData);
      const str = buf.toString('utf8');
      resolve(str);
    };
    process.stdin.once('data', onData);
  });
}

async function runWithSpinner(label, theme, taskFn) {
  const frames = ['[■□□□□]', '[■■□□□]', '[□■■□□]', '[□□■■□]', '[□□□■■]', '[□□□□■]'];
  let idx = 0;
  process.stdout.write(HIDE_CURSOR);
  const timer = setInterval(() => {
    const frame = frames[idx % frames.length];
    idx++;
    process.stdout.write(`\r  ${theme.primary}${frame}${RESET} ${theme.accent}${label}${RESET}   `);
  }, 90);

  try {
    return await taskFn();
  } finally {
    clearInterval(timer);
    process.stdout.write('\r' + ' '.repeat(78) + '\r');
  }
}

async function promptRetroInput(title, promptLabel, initialValue, theme) {
  const boxWidth = getBoxWidth();
  let value = initialValue || '';

  const draw = () => {
    process.stdout.write(CLEAR_SCREEN);
    const lines = [
      ...renderBanner(theme, boxWidth),
      '',
      ...makeFramedBox(
        title,
        [
          '',
          ` ${promptLabel}`,
          '',
          {
            plain: ` > ${truncateVisual(value, boxWidth - 8)}`,
            styled: ` ${theme.accent}>${RESET} ${theme.text}${truncateVisual(value, boxWidth - 8)}${RESET}`
          },
          '',
          {
            plain: ' [ENTER] Konfirmasi   [CTRL+U] Hapus Semua   [ESC] Batal',
            styled: ` ${theme.muted}[ENTER] Konfirmasi   [CTRL+U] Hapus Semua   [ESC] Batal${RESET}`
          }
        ],
        theme,
        boxWidth
      )
    ];
    process.stdout.write(lines.join('\n'));
    process.stdout.write(SHOW_CURSOR);
  };

  while (true) {
    draw();
    const key = await createKeyReader();
    if (key === '\x03') {
      throw new Error('__EXIT__');
    }
    if (key === '\x1b') {
      process.stdout.write(HIDE_CURSOR);
      return null;
    }
    if (key === '\x15') {
      value = '';
      continue;
    }
    if (key === '\x7f' || key === '\b') {
      const chars = [...value];
      chars.pop();
      value = chars.join('');
      continue;
    }
    if (key.startsWith('\x1b')) {
      continue;
    }
    const hasEnter = key.includes('\r') || key.includes('\n');
    const clean = key.replace(/[\r\n\x00-\x1f]/g, '');
    if (clean) value += clean;
    if (hasEnter) {
      process.stdout.write(HIDE_CURSOR);
      return value.trim();
    }
  }
}

async function showMessageBox(title, messageLines, theme, isError = false) {
  const boxWidth = getBoxWidth();
  const formatted = [
    '',
    ...messageLines.map((line) => ({
      plain: ` ${truncateVisual(line, boxWidth - 4)}`,
      styled: ` ${isError ? theme.err : theme.ok}${truncateVisual(line, boxWidth - 4)}${RESET}`
    })),
    '',
    {
      plain: ' Tekan tombol apa saja untuk lanjut...',
      styled: ` ${theme.muted}Tekan tombol apa saja untuk lanjut...${RESET}`
    }
  ];

  process.stdout.write(CLEAR_SCREEN + HIDE_CURSOR);
  process.stdout.write([
    ...renderBanner(theme, boxWidth),
    '',
    ...makeFramedBox(title, formatted, theme, boxWidth)
  ].join('\n'));

  const key = await createKeyReader();
  if (key === '\x03') throw new Error('__EXIT__');
}

async function showScrollablePreview(state, onExport) {
  if (!state.result) return;

  let mode = 'visual'; // 'visual' | 'toon'
  let scroll = 0;

  while (true) {
    const theme = THEMES[state.themeKey];
    const termRows = process.stdout.rows || 28;
    const termCols = process.stdout.columns || 100;
    const viewHeight = Math.max(8, termRows - 9);

    const rawContent = mode === 'visual'
      ? state.result.previewText
      : toMarkdownToon(state.result);

    const contentLines = rawContent.split('\n');
    const maxScroll = Math.max(0, contentLines.length - viewHeight);
    scroll = Math.max(0, Math.min(scroll, maxScroll));

    const visible = contentLines.slice(scroll, scroll + viewHeight);
    const modeLabel = mode === 'visual' ? 'VISUAL TABLE/DOC' : 'TOON .MD FORMAT';
    const estTok = estimateTokens(toMarkdownToon(state.result));

    const headerWidth = Math.max(66, Math.min(termCols - 2, 110));
    const inner = headerWidth - 2;
    const titleText = ` ${modeLabel} | ${truncateVisual(state.result.title || state.result.id, 30)} | Baris ${scroll + 1}-${Math.min(contentLines.length, scroll + viewHeight)}/${contentLines.length} | ~${estTok} tok`;

    const out = [
      `${theme.primary}╔${'═'.repeat(inner)}╗${RESET}`,
      `${theme.primary}║${theme.accent}${BOLD}${padRight(truncateVisual(titleText, inner), inner)}${RESET}${theme.primary}║${RESET}`,
      `${theme.primary}╚${'═'.repeat(inner)}╝${RESET}`
    ];

    for (const line of visible) {
      out.push(`${theme.text}${truncateVisual(line, termCols - 1)}${RESET}`);
    }
    for (let i = visible.length; i < viewHeight; i++) {
      out.push('');
    }

    const footer = ' [↑/↓] Scroll  [PgUp/PgDn] Halaman  [T] Toggle Visual/TOON  [E] Export .MD  [Q/ESC] Kembali';
    out.push(`${theme.primary}${'─'.repeat(Math.min(termCols - 1, headerWidth))}${RESET}`);
    out.push(`${theme.secondary}${truncateVisual(footer, termCols - 1)}${RESET}`);

    process.stdout.write(CLEAR_SCREEN + HIDE_CURSOR + out.join('\n'));

    const key = await createKeyReader();
    if (key === '\x03') throw new Error('__EXIT__');
    if (key === '\x1b' || key === 'q' || key === 'Q') return;
    if (key === '\x1b[A' || key === 'k' || key === 'K') {
      scroll = Math.max(0, scroll - 1);
    } else if (key === '\x1b[B' || key === 'j' || key === 'J') {
      scroll = Math.min(maxScroll, scroll + 1);
    } else if (key === '\x1b[5~' || key === 'b') {
      scroll = Math.max(0, scroll - Math.max(3, viewHeight - 2));
    } else if (key === '\x1b[6~' || key === ' ') {
      scroll = Math.min(maxScroll, scroll + Math.max(3, viewHeight - 2));
    } else if (key === 't' || key === 'T') {
      mode = mode === 'visual' ? 'toon' : 'visual';
      scroll = 0;
    } else if (key === 'e' || key === 'E') {
      await onExport();
    }
  }
}

async function showCookiesScreen(state, onRefresh) {
  while (true) {
    const theme = THEMES[state.themeKey];
    const boxWidth = getBoxWidth();
    const rows = [
      [{ text: '#', colSpan: 1, rowSpan: 1 }, { text: 'COOKIE NAME', colSpan: 1, rowSpan: 1 }, { text: 'DOMAIN', colSpan: 1, rowSpan: 1 }, { text: 'VALUE (TRUNCATED)', colSpan: 1, rowSpan: 1 }],
      ...state.cookies.map((c, idx) => ([
        { text: String(idx + 1), colSpan: 1, rowSpan: 1 },
        { text: c.name, colSpan: 1, rowSpan: 1 },
        { text: c.domain || '-', colSpan: 1, rowSpan: 1 },
        { text: truncateVisual(c.value, 28), colSpan: 1, rowSpan: 1 }
      ]))
    ];

    const tableStr = state.cookies.length > 0
      ? renderBoxTable(normalizeTableGrid(rows), Math.min(process.stdout.columns || 95, boxWidth))
      : '  (Tidak ada cookie)';

    process.stdout.write(CLEAR_SCREEN + HIDE_CURSOR);
    process.stdout.write([
      ...renderBanner(theme, boxWidth),
      '',
      `${theme.accent}${BOLD} 🍪 PUPPETEER COOKIES (${state.cookies.length})${RESET}`,
      `${theme.text}${tableStr}${RESET}`,
      '',
      `${theme.secondary} [R] Refresh Cookies   [Q/ESC/Enter] Kembali ke Menu${RESET}`
    ].join('\n'));

    const key = await createKeyReader();
    if (key === '\x03') throw new Error('__EXIT__');
    if (key === 'r' || key === 'R') {
      await onRefresh();
    } else if (key === '\x1b' || key === 'q' || key === 'Q' || key === '\r' || key === '\n') {
      return;
    }
  }
}

async function runRetroTui({ initialUrl, cookies, readTargetFn, refreshCookiesFn }) {
  const state = {
    cookies: cookies || [],
    lastUrl: initialUrl || '',
    result: null,
    lastExport: null,
    themeKey: 'amber'
  };

  const cleanup = () => {
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write(SHOW_CURSOR + RESET);
  };

  const handleSigInt = () => {
    cleanup();
    process.stdout.write('\n');
    process.exit(0);
  };
  process.on('SIGINT', handleSigInt);

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
  }

  const doReadUrl = async (rawUrl) => {
    const theme = THEMES[state.themeKey];
    process.stdout.write(CLEAR_SCREEN);
    process.stdout.write(renderBanner(theme, getBoxWidth()).join('\n') + '\n\n');
    try {
      const result = await runWithSpinner('Mengambil & memproses dokumen dari Google...', theme, () =>
        readTargetFn(rawUrl, state.cookies)
      );
      state.lastUrl = result.url;
      state.result = result;
      await showScrollablePreview(state, doExportFlow);
    } catch (err) {
      await showMessageBox('ERROR', [err.message], theme, true);
    }
  };

  const doExportFlow = async () => {
    const theme = THEMES[state.themeKey];
    if (!state.result) {
      await showMessageBox('PERHATIAN', ['Belum ada dokumen/sheet yang dibaca.', 'Pilih menu [1] Baca URL terlebih dahulu.'], theme, true);
      return;
    }
    const defaultPath = suggestExportPath(state.result);
    const chosen = await promptRetroInput(
      'EXPORT TO .MD (FORMAT TOON)',
      'Masukkan path file .md tujuan (otomatis memakai format TOON hemat token):',
      defaultPath,
      theme
    );
    if (chosen === null) return;

    try {
      const info = exportToMarkdownToon(state.result, chosen || defaultPath);
      state.lastExport = info;
      await showMessageBox('EXPORT BERHASIL (.MD + TOON)', [
        `File tersimpan : ${info.filePath}`,
        `Ukuran file    : ${info.bytes} bytes (${info.toonChars} chars)`,
        `Estimasi token : ~${info.estTokens} tokens (vs ~${info.baselineTokens} tokens JSON, hemat ~${info.savedPercent}%)`,
        'Format         : Markdown + TOON (Token-Oriented Object Notation)'
      ], theme, false);
    } catch (err) {
      await showMessageBox('GAGAL EXPORT', [err.message], theme, true);
    }
  };

  const doRefreshCookies = async () => {
    const theme = THEMES[state.themeKey];
    process.stdout.write(CLEAR_SCREEN);
    process.stdout.write(renderBanner(theme, getBoxWidth()).join('\n') + '\n\n');
    try {
      state.cookies = await runWithSpinner('Mengambil cookies baru via Puppeteer...', theme, () =>
        refreshCookiesFn()
      );
    } catch (err) {
      await showMessageBox('GAGAL REFRESH COOKIES', [err.message], theme, true);
    }
  };

  try {
    if (initialUrl) {
      await doReadUrl(initialUrl);
    }

    let selectedIdx = 0;
    const menuItems = [
      {
        label: '[1] 🔗 Baca URL Google Docs / Sheets (Auto-Detect)',
        hint: 'Masukkan link Google Docs atau Google Sheets (otomatis terdeteksi)'
      },
      {
        label: '[2] 📄 Lihat Preview & Toggle TOON',
        hint: 'Buka viewer interaktif untuk tabel/dokumen terakhir & preview format TOON'
      },
      {
        label: '[3] 💾 Export ke .MD (Format TOON)',
        hint: 'Simpan hasil bacaan ke file .md berformat TOON hemat token untuk AI'
      },
      {
        label: '[4] 🍪 Inspect / Refresh Cookies Puppeteer',
        hint: 'Lihat daftar cookie aktif atau ambil ulang cookie browser'
      },
      {
        label: '[5] 🎨 Ganti Tema Retro CRT',
        hint: 'Ubah palet warna monitor retro (Amber / Phosphor Green / Cyber Cyan)'
      },
      {
        label: '[6] 🚪 Keluar',
        hint: 'Tutup sesi dan bersihkan browser Puppeteer'
      }
    ];

    while (true) {
      const theme = THEMES[state.themeKey];
      const boxWidth = getBoxWidth();
      const inner = boxWidth - 2;

      const menuLines = [''];
      menuItems.forEach((item, idx) => {
        const isSel = idx === selectedIdx;
        const prefix = isSel ? ' ▶ ' : '   ';
        const plain = `${prefix}${item.label}`;
        const styled = isSel
          ? `${theme.selected}${padRight(truncateVisual(plain, inner), inner)}${RESET}`
          : `${theme.text}${plain}${RESET}`;
        menuLines.push({ plain: isSel ? padRight(truncateVisual(plain, inner), inner) : plain, styled });
      });

      menuLines.push('');
      if (state.lastExport) {
        const expPlain = ` Last .MD: ${truncateVisual(state.lastExport.filePath, inner - 14)} (~${state.lastExport.estTokens} tok)`;
        menuLines.push({ plain: expPlain, styled: `${theme.ok}${expPlain}${RESET}` });
      }
      const hintPlain = ` ${truncateVisual(menuItems[selectedIdx].hint, inner - 2)}`;
      menuLines.push({ plain: hintPlain, styled: `${theme.muted}${hintPlain}${RESET}` });

      const screen = [
        ...renderBanner(theme, boxWidth),
        ...renderStatusRow(state, theme, boxWidth),
        '',
        ...makeFramedBox('MAIN MENU', menuLines, theme, boxWidth),
        '',
        `${theme.secondary} [↑/↓] Pilih   [1-6] Pintasan   [ENTER] Jalankan   [Q] Keluar${RESET}`
      ];

      process.stdout.write(CLEAR_SCREEN + HIDE_CURSOR + screen.join('\n'));

      const key = await createKeyReader();
      if (key === '\x03' || key === 'q' || key === 'Q') break;

      if (key === '\x1b[A' || key === 'k' || key === 'K') {
        selectedIdx = (selectedIdx - 1 + menuItems.length) % menuItems.length;
        continue;
      }
      if (key === '\x1b[B' || key === 'j' || key === 'J') {
        selectedIdx = (selectedIdx + 1) % menuItems.length;
        continue;
      }

      if (/^[1-6]$/.test(key)) {
        selectedIdx = Number(key) - 1;
      } else if (key !== '\r' && key !== '\n') {
        continue;
      }

      if (selectedIdx === 0) {
        const inputUrl = await promptRetroInput(
          'BACA GOOGLE DOCS / SHEETS',
          'Tempel URL Google Docs atau Sheets (tanpa https:// juga bisa):',
          state.lastUrl,
          theme
        );
        if (inputUrl) await doReadUrl(inputUrl);
      } else if (selectedIdx === 1) {
        if (!state.result) {
          await showMessageBox('BELUM ADA DATA', ['Baca URL terlebih dahulu lewat menu [1].'], theme, true);
        } else {
          await showScrollablePreview(state, doExportFlow);
        }
      } else if (selectedIdx === 2) {
        await doExportFlow();
      } else if (selectedIdx === 3) {
        await showCookiesScreen(state, doRefreshCookies);
      } else if (selectedIdx === 4) {
        const nextIdx = (THEME_ORDER.indexOf(state.themeKey) + 1) % THEME_ORDER.length;
        state.themeKey = THEME_ORDER[nextIdx];
      } else if (selectedIdx === 5) {
        break;
      }
    }
  } catch (err) {
    if (err.message !== '__EXIT__') throw err;
  } finally {
    process.removeListener('SIGINT', handleSigInt);
    cleanup();
    process.stdout.write(CLEAR_SCREEN);
  }
}

module.exports = {
  runRetroTui
};
