const fs = require('fs');
const path = require('path');
const { normalizeTableGrid } = require('./table');

function formatToonScalar(value, delimiter = ',') {
  const str = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (str === '') return '';

  const needsQuote =
    str.includes(delimiter) ||
    str.includes('\n') ||
    str.includes('"') ||
    str.includes(':') ||
    str.startsWith('#') ||
    str.startsWith('[') ||
    str.startsWith('{') ||
    str.startsWith('- ');

  if (!needsQuote) return str;
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
  return `"${escaped}"`;
}

function formatToonCell(value) {
  const str = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (str === '') return '';
  // Collapse multi-line cells cleanly for single-line TOON rows
  const singleLine = str.replace(/\n+/g, ' | ');
  return formatToonScalar(singleLine, ',');
}

function sanitizeHeaderNames(rawHeaders) {
  const seen = new Map();
  return rawHeaders.map((raw, idx) => {
    const base = String(raw ?? '')
      .replace(/[\r\n,{}[\]:"]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || `col_${idx + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}

function trimSheetRows(rows) {
  const nonEmptyRows = rows.filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''));
  if (nonEmptyRows.length === 0) return [];

  let maxCol = 0;
  for (const row of nonEmptyRows) {
    for (let c = row.length - 1; c >= 0; c--) {
      if (String(row[c] ?? '').trim() !== '') {
        maxCol = Math.max(maxCol, c + 1);
        break;
      }
    }
  }
  return maxCol === 0 ? [] : nonEmptyRows.map((row) => {
    const out = [];
    for (let c = 0; c < maxCol; c++) out.push(String(row[c] ?? '').trim());
    return out;
  });
}

function extractCompactTableRows(grid) {
  const rows = [];
  for (let r = 0; r < grid.length; r++) {
    const rowCells = [];
    const seenInRow = new Set();
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      if (seenInRow.has(cell)) continue;
      seenInRow.add(cell);
      // Only include cell on its origin row to avoid repeating rowspan text
      if (cell.originR === r && cell.text !== '') {
        rowCells.push(cell.text);
      }
    }
    if (rowCells.length > 0) rows.push(rowCells);
  }
  return rows;
}

function isUniformGrid(grid) {
  if (grid.length < 2 || grid[0].length < 2) return false;
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      if (cell.rowSpan > 1 || cell.colSpan > 1) return false;
    }
  }
  return grid[0].every((cell) => cell.text !== '');
}

function serializeDocsTableToon(rawRows, indent = '    ') {
  const grid = normalizeTableGrid(rawRows);
  if (grid.length === 0) return [];

  const lines = [];
  if (isUniformGrid(grid)) {
    const headers = sanitizeHeaderNames(grid[0].map((c) => c.text));
    const dataRows = grid.slice(1);
    lines.push(`${indent}rows[${dataRows.length}]{${headers.join(',')}}:`);
    for (const row of dataRows) {
      lines.push(`${indent}  ${row.map((c) => formatToonCell(c.text)).join(',')}`);
    }
    return lines;
  }

  const compactRows = extractCompactTableRows(grid);
  lines.push(`${indent}rows[${compactRows.length}]:`);
  for (const row of compactRows) {
    const encoded = row.map((v) => formatToonCell(v)).join(', ');
    lines.push(`${indent}  - [${encoded}]`);
  }
  return lines;
}

function toToonString(result) {
  const lines = [
    'meta:',
    `  type: ${result.type}`,
    `  id: ${result.id}`
  ];
  if (result.gid) lines.push(`  gid: ${result.gid}`);
  if (result.title) lines.push(`  title: ${formatToonScalar(result.title)}`);
  lines.push(`  source: ${result.url}`);
  lines.push(`  exported_at: ${new Date().toISOString()}`);

  if (result.type === 'sheet') {
    const cleanRows = trimSheetRows(result.rows || []);
    if (cleanRows.length === 0) {
      lines.push('data[0]:');
      return lines.join('\n');
    }

    const headers = sanitizeHeaderNames(cleanRows[0]);
    const dataRows = cleanRows.slice(1);
    lines.push(`data[${dataRows.length}]{${headers.join(',')}}:`);
    for (const row of dataRows) {
      lines.push(`  ${row.map((cell) => formatToonCell(cell)).join(',')}`);
    }
    return lines.join('\n');
  }

  // Google Docs
  const blocks = result.blocks || [];
  if (blocks.length === 0) {
    lines.push('blocks[0]:');
    return lines.join('\n');
  }

  lines.push(`blocks[${blocks.length}]:`);
  for (const block of blocks) {
    if (block.type === 'heading') {
      lines.push(`  - type: h${block.level}`);
      lines.push(`    text: ${formatToonScalar(block.text)}`);
    } else if (block.type === 'paragraph') {
      lines.push('  - type: paragraph');
      lines.push(`    text: ${formatToonScalar(block.text)}`);
    } else if (block.type === 'list') {
      lines.push(`  - type: ${block.ordered ? 'ordered_list' : 'list'}`);
      lines.push(`    items[${block.items.length}]:`);
      for (const item of block.items) {
        lines.push(`      - ${formatToonScalar(item)}`);
      }
    } else if (block.type === 'hr') {
      lines.push('  - type: divider');
    } else if (block.type === 'table') {
      lines.push('  - type: table');
      lines.push(...serializeDocsTableToon(block.rows, '    '));
    }
  }

  return lines.join('\n');
}

function toMarkdownToon(result) {
  const label = result.type === 'sheet' ? 'Google Sheets' : 'Google Docs';
  const heading = result.title ? `${result.title} (${label})` : `${label} Export`;
  const toonBody = toToonString(result);

  return [
    `# ${heading}`,
    '',
    '```toon',
    toonBody,
    '```',
    ''
  ].join('\n');
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
}

function suggestExportPath(result) {
  const shortId = (result.id || 'export').slice(0, 8);
  const titleSlug = slugify(result.title);
  const prefix = result.type === 'sheet' ? 'sheet' : 'doc';
  const name = titleSlug ? `${prefix}-${titleSlug}-${shortId}.md` : `${prefix}-${shortId}.md`;
  return path.join('exports', name);
}

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

function exportToMarkdownToon(result, targetPath) {
  const chosenPath = targetPath && targetPath.trim() ? targetPath.trim() : suggestExportPath(result);
  const withExt = chosenPath.toLowerCase().endsWith('.md') ? chosenPath : `${chosenPath}.md`;
  const resolvedPath = path.resolve(withExt);

  const mdContent = toMarkdownToon(result);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  fs.writeFileSync(resolvedPath, mdContent, 'utf8');

  const baselineText = result.rawSizeSource || result.previewText || mdContent;
  const baselineChars = Math.max(baselineText.length, mdContent.length);
  const toonChars = mdContent.length;
  const savedPercent = baselineChars > 0
    ? Math.max(0, Math.round(((baselineChars - toonChars) / baselineChars) * 100))
    : 0;

  return {
    filePath: resolvedPath,
    bytes: Buffer.byteLength(mdContent, 'utf8'),
    toonChars,
    estTokens: estimateTokens(mdContent),
    baselineChars,
    baselineTokens: estimateTokens(baselineText),
    savedPercent,
    content: mdContent
  };
}

module.exports = {
  toToonString,
  toMarkdownToon,
  suggestExportPath,
  exportToMarkdownToon,
  estimateTokens
};
