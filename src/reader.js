const puppeteer = require('puppeteer');
const axios = require('axios');
const { normalizeTableGrid, renderBoxTable } = require('./table');

const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function normalizeInputUrl(rawUrl) {
  if (!rawUrl || !rawUrl.trim()) return 'https://docs.google.com';
  const trimmed = rawUrl.trim().replace(/^["']|["']$/g, '').trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function detectTargetType(url) {
  if (/\/spreadsheets(?:\/u\/\d+)?\/d\//i.test(url)) return 'sheet';
  if (/\/document(?:\/u\/\d+)?\/d\//i.test(url)) return 'doc';
  return 'unknown';
}

function extractFileId(url, kind) {
  const pattern = kind
    ? new RegExp(`/${kind}(?:/u/\\d+)?/d/([a-zA-Z0-9_-]+)`)
    : /\/d\/([a-zA-Z0-9_-]+)/;
  const match = url.match(pattern);
  return match ? match[1] : null;
}

function formatCookieHeader(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

function parseCsvRows(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && csvText[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function fetchPublicExport(exportUrl, cookies, label) {
  const headers = { 'User-Agent': USER_AGENT };
  if (cookies.length > 0) headers.Cookie = formatCookieHeader(cookies);

  const res = await axios.get(exportUrl, { headers, responseType: 'text' });
  const finalUrl = res.request?.res?.responseUrl || '';
  const contentType = res.headers['content-type'] || '';
  const isHtmlExport = exportUrl.includes('format=html');

  if (finalUrl.includes('accounts.google.com') || (contentType.includes('text/html') && !isHtmlExport)) {
    throw new Error(`${label} tidak dapat diakses publik (perlu login/izin "Anyone with the link")`);
  }
  return res.data;
}

async function parseDocsHtml(browser, html) {
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    return await page.evaluate(() => {
      const cleanInline = (s) => s.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();

      const extractCellText = (cellEl) => {
        const lines = [];
        const walk = (node) => {
          if (node.nodeType === Node.TEXT_NODE) return node.textContent;
          if (node.nodeType !== Node.ELEMENT_NODE) return '';
          const tag = node.tagName;
          if (tag === 'BR') return '\n';
          if (tag === 'IMG') {
            const alt = (node.getAttribute('alt') || '').trim();
            return alt && alt !== 'preencoded.png' ? `[Gambar: ${alt}]` : '[Gambar]';
          }
          let inner = '';
          for (const child of node.childNodes) {
            inner += walk(child);
          }
          if (['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(tag)) {
            const t = cleanInline(inner);
            if (t) lines.push(t);
            return '';
          }
          return inner;
        };

        const leftover = cleanInline(walk(cellEl));
        if (leftover) lines.push(leftover);
        return lines.join('\n');
      };

      const blocks = [];
      for (const el of document.body.children) {
        const tag = el.tagName;
        if (tag === 'TABLE') {
          const rows = [];
          for (const tr of el.querySelectorAll(':scope > tbody > tr, :scope > tr')) {
            const rowCells = [];
            for (const cell of tr.querySelectorAll(':scope > td, :scope > th')) {
              rowCells.push({
                text: extractCellText(cell),
                colSpan: parseInt(cell.getAttribute('colspan') || '1', 10) || 1,
                rowSpan: parseInt(cell.getAttribute('rowspan') || '1', 10) || 1
              });
            }
            if (rowCells.length > 0) rows.push(rowCells);
          }
          if (rows.length > 0) blocks.push({ type: 'table', rows });
        } else if (/^H[1-6]$/.test(tag)) {
          const text = cleanInline(el.innerText || '');
          if (text) blocks.push({ type: 'heading', level: Number(tag[1]), text });
        } else if (tag === 'UL' || tag === 'OL') {
          const items = [];
          for (const li of el.querySelectorAll(':scope > li')) {
            const text = cleanInline(li.innerText || '');
            if (text) items.push(text);
          }
          if (items.length > 0) {
            blocks.push({ type: 'list', ordered: tag === 'OL', items });
          }
        } else if (tag === 'HR') {
          blocks.push({ type: 'hr' });
        } else {
          const text = extractCellText(el);
          if (text) blocks.push({ type: 'paragraph', text });
        }
      }

      const rawTitle = cleanInline(document.title || '');
      return { title: rawTitle, blocks };
    });
  } finally {
    await page.close();
  }
}

function formatDocsBlocks(blocks, maxTableWidth) {
  const parts = [];
  for (const block of blocks) {
    if (block.type === 'heading') {
      const prefix = '#'.repeat(block.level);
      parts.push(`${prefix} ${block.text}`);
    } else if (block.type === 'paragraph') {
      parts.push(block.text);
    } else if (block.type === 'list') {
      const lines = block.items.map((item, i) =>
        block.ordered ? `  ${i + 1}. ${item}` : `  • ${item}`
      );
      parts.push(lines.join('\n'));
    } else if (block.type === 'hr') {
      parts.push('─'.repeat(40));
    } else if (block.type === 'table') {
      const grid = normalizeTableGrid(block.rows);
      const rendered = renderBoxTable(grid, maxTableWidth);
      if (rendered) parts.push(rendered);
    }
  }
  return parts.join('\n\n');
}

function inferDocTitle(parsedTitle, blocks) {
  if (parsedTitle && parsedTitle.toLowerCase() !== 'document') return parsedTitle;
  for (const block of blocks) {
    if ((block.type === 'heading' || block.type === 'paragraph') && block.text) {
      return block.text.split('\n')[0].slice(0, 60);
    }
    if (block.type === 'table') {
      const grid = normalizeTableGrid(block.rows);
      for (const row of grid) {
        const first = row.find((c) => c.text && c.text !== '[Gambar]');
        if (first) return first.text.split('\n')[0].slice(0, 60);
      }
    }
  }
  return '';
}

async function launchBrowser() {
  const launchOptions = { headless: true };
  if (process.env.CHROME_USER_DATA_DIR) {
    launchOptions.userDataDir = process.env.CHROME_USER_DATA_DIR;
  }
  return puppeteer.launch(launchOptions);
}

async function getChromeCookies(browser, targetUrl = 'https://www.google.com') {
  const page = await browser.newPage();
  try {
    await page.goto(targetUrl, { waitUntil: 'networkidle2' });
    const cookies = await page.cookies();
    return cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: cookie.expires,
      secure: cookie.secure
    }));
  } finally {
    await page.close();
  }
}

async function readSheet(url, cookies = [], maxTableWidth) {
  const sheetId = extractFileId(url, 'spreadsheets');
  if (!sheetId) throw new Error('URL Sheets tidak valid');

  const gidMatch = url.match(/[?#&]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : null;
  const gidParam = gid ? `&gid=${gid}` : '';
  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`;

  try {
    const csvData = await fetchPublicExport(exportUrl, cookies, 'Google Sheets');
    const rows = parseCsvRows(csvData);
    const maxPreviewRows = 30;
    const previewRows = rows.slice(0, maxPreviewRows).map((row) =>
      row.map((cell) => ({ text: cell, colSpan: 1, rowSpan: 1 }))
    );
    const grid = normalizeTableGrid(previewRows);
    const tableOutput = renderBoxTable(grid, maxTableWidth);
    const extraNotice = rows.length > maxPreviewRows
      ? `\n... (+${rows.length - maxPreviewRows} baris lainnya; export ke .md untuk semua ${rows.length} baris)`
      : '';

    return {
      type: 'sheet',
      id: sheetId,
      gid,
      url,
      title: gid ? `Sheet ${sheetId.slice(0, 8)} (gid:${gid})` : `Sheet ${sheetId.slice(0, 8)}`,
      rows,
      previewText: (tableOutput || '(Sheet kosong)') + extraNotice,
      rawSizeSource: JSON.stringify(rows, null, 2)
    };
  } catch (error) {
    throw new Error(`Sheets error: ${error.message}`);
  }
}

async function readDocs(url, cookies = [], browser = null, maxTableWidth) {
  const fileId = extractFileId(url, 'document');
  if (!fileId) throw new Error('URL Docs tidak valid');

  const exportUrl = `https://docs.google.com/document/d/${fileId}/export?format=html`;
  const ownBrowser = !browser;
  const activeBrowser = browser || (await launchBrowser());

  try {
    const html = await fetchPublicExport(exportUrl, cookies, 'Google Docs');
    const { title: parsedTitle, blocks } = await parseDocsHtml(activeBrowser, html);
    const previewText = formatDocsBlocks(blocks, maxTableWidth) || '(Dokumen kosong)';
    const title = inferDocTitle(parsedTitle, blocks);

    return {
      type: 'doc',
      id: fileId,
      url,
      title,
      blocks,
      previewText,
      rawSizeSource: JSON.stringify(blocks, null, 2)
    };
  } catch (error) {
    throw new Error(`Docs error: ${error.message}`);
  } finally {
    if (ownBrowser) await activeBrowser.close();
  }
}

async function readTarget(rawUrl, cookies = [], browser = null, maxTableWidth) {
  const url = normalizeInputUrl(rawUrl);
  const targetType = detectTargetType(url);

  if (targetType === 'sheet') {
    return readSheet(url, cookies, maxTableWidth);
  }
  if (targetType === 'doc') {
    return readDocs(url, cookies, browser, maxTableWidth);
  }
  throw new Error('URL tidak dikenali. Gunakan URL Google Docs (/document/d/...) atau Google Sheets (/spreadsheets/d/...).');
}

module.exports = {
  normalizeInputUrl,
  detectTargetType,
  extractFileId,
  launchBrowser,
  getChromeCookies,
  readSheet,
  readDocs,
  readTarget
};
