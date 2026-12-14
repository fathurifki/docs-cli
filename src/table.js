function visualLength(str) {
  return [...str].length;
}

function wrapText(text, maxWidth) {
  const width = Math.max(4, maxWidth);
  const out = [];
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        if (visualLength(word) <= width) {
          current = word;
        } else {
          const chars = [...word];
          for (let i = 0; i < chars.length; i += width) {
            const chunk = chars.slice(i, i + width).join('');
            if (i + width < chars.length) out.push(chunk);
            else current = chunk;
          }
        }
      } else if (visualLength(current) + 1 + visualLength(word) <= width) {
        current += ' ' + word;
      } else {
        out.push(current);
        if (visualLength(word) <= width) {
          current = word;
        } else {
          const chars = [...word];
          for (let i = 0; i < chars.length; i += width) {
            const chunk = chars.slice(i, i + width).join('');
            if (i + width < chars.length) out.push(chunk);
            else current = chunk;
          }
        }
      }
    }
    if (current) out.push(current);
  }
  return out.length > 0 ? out : [''];
}

function padRight(str, width) {
  const diff = width - visualLength(str);
  return diff > 0 ? str + ' '.repeat(diff) : str;
}

function normalizeTableGrid(rawRows) {
  const occupied = [];
  let maxCols = 0;

  for (let r = 0; r < rawRows.length; r++) {
    if (!occupied[r]) occupied[r] = [];
    let c = 0;
    for (const rawCell of rawRows[r]) {
      while (occupied[r][c]) c++;
      const rowSpan = Math.max(1, rawCell.rowSpan || 1);
      const colSpan = Math.max(1, rawCell.colSpan || 1);
      const cell = {
        originR: r,
        originC: c,
        rowSpan,
        colSpan,
        text: (rawCell.text || '').trim()
      };
      for (let dr = 0; dr < rowSpan; dr++) {
        if (!occupied[r + dr]) occupied[r + dr] = [];
        for (let dc = 0; dc < colSpan; dc++) {
          occupied[r + dr][c + dc] = cell;
        }
      }
      maxCols = Math.max(maxCols, c + colSpan);
      c += colSpan;
    }
  }

  let numRows = occupied.length;
  const numCols = maxCols;
  if (numRows === 0 || numCols === 0) return [];

  for (let r = 0; r < numRows; r++) {
    if (!occupied[r]) occupied[r] = [];
    for (let c = 0; c < numCols; c++) {
      if (!occupied[r][c]) {
        occupied[r][c] = { originR: r, originC: c, rowSpan: 1, colSpan: 1, text: '' };
      }
    }
  }

  const keptRows = [];
  for (let r = 0; r < numRows; r++) {
    if (occupied[r].some((cell) => cell.text !== '')) keptRows.push(r);
  }
  if (keptRows.length === 0) return [];

  const rowMap = new Map(keptRows.map((oldR, newR) => [oldR, newR]));
  const gridAfterRows = keptRows.map((oldR) => occupied[oldR]);
  numRows = gridAfterRows.length;

  const keptCols = [];
  for (let c = 0; c < numCols; c++) {
    const isRequired = gridAfterRows.some((row) => {
      const cell = row[c];
      return cell.text !== '' && cell.originC === c;
    });
    if (isRequired) keptCols.push(c);
  }
  if (keptCols.length === 0) return [];

  const colMap = new Map(keptCols.map((oldC, newC) => [oldC, newC]));
  const seen = new Set();
  const finalGrid = Array.from({ length: numRows }, () => Array(keptCols.length).fill(null));

  for (let r = 0; r < numRows; r++) {
    for (let cIdx = 0; cIdx < keptCols.length; cIdx++) {
      const oldCell = gridAfterRows[r][keptCols[cIdx]];
      if (seen.has(oldCell)) continue;
      seen.add(oldCell);

      let newR = rowMap.get(oldCell.originR);
      if (newR === undefined) newR = r;
      const newC = colMap.get(oldCell.originC) ?? cIdx;

      let newRowSpan = 0;
      for (let rr = r; rr < numRows; rr++) {
        if (gridAfterRows[rr][keptCols[cIdx]] === oldCell) newRowSpan++;
        else break;
      }

      let newColSpan = 0;
      for (let cc = cIdx; cc < keptCols.length; cc++) {
        if (gridAfterRows[r][keptCols[cc]] === oldCell) newColSpan++;
        else break;
      }

      const cloned = {
        originR: newR,
        originC: newC,
        rowSpan: Math.max(1, newRowSpan),
        colSpan: Math.max(1, newColSpan),
        text: oldCell.text
      };
      for (let dr = 0; dr < cloned.rowSpan; dr++) {
        for (let dc = 0; dc < cloned.colSpan; dc++) {
          finalGrid[newR + dr][newC + dc] = cloned;
        }
      }
    }
  }

  return finalGrid;
}

function renderBoxTable(grid, maxTableWidth = Math.max(60, process.stdout.columns || 120)) {
  if (!grid || grid.length === 0 || grid[0].length === 0) return '';

  const numRows = grid.length;
  const numCols = grid[0].length;
  const cells = [];
  const seen = new Set();

  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = grid[r][c];
      if (!seen.has(cell)) {
        seen.add(cell);
        cells.push(cell);
      }
    }
  }

  const colWidths = Array(numCols).fill(1);
  for (const cell of cells) {
    if (cell.colSpan === 1) {
      const maxLine = Math.max(1, ...cell.text.split('\n').map((l) => visualLength(l.trim())));
      colWidths[cell.originC] = Math.max(colWidths[cell.originC], maxLine);
    }
  }
  for (const cell of cells) {
    if (cell.colSpan > 1) {
      const maxLine = Math.max(1, ...cell.text.split('\n').map((l) => visualLength(l.trim())));
      let spanWidth = 0;
      for (let dc = 0; dc < cell.colSpan; dc++) spanWidth += colWidths[cell.originC + dc];
      spanWidth += 3 * (cell.colSpan - 1);
      if (maxLine > spanWidth) {
        const extra = maxLine - spanWidth;
        const targets = [];
        for (let dc = 0; dc < cell.colSpan; dc++) targets.push(cell.originC + dc);
        const wideTargets = targets.filter((idx) => colWidths[idx] > 2);
        const pool = wideTargets.length > 0 ? wideTargets : targets;
        const poolSum = pool.reduce((sum, idx) => sum + colWidths[idx], 0) || pool.length;
        let remaining = extra;
        for (let i = 0; i < pool.length && remaining > 0; i++) {
          const share = i === pool.length - 1
            ? remaining
            : Math.floor((extra * colWidths[pool[i]]) / poolSum);
          colWidths[pool[i]] += share;
          remaining -= share;
        }
      }
    }
  }

  const overhead = numCols * 3 + 1;
  const maxContentBudget = Math.max(numCols * 6, maxTableWidth - overhead);
  let totalWidth = colWidths.reduce((a, b) => a + b, 0);
  while (totalWidth > maxContentBudget) {
    let maxIdx = 0;
    for (let c = 1; c < numCols; c++) {
      if (colWidths[c] > colWidths[maxIdx]) maxIdx = c;
    }
    if (colWidths[maxIdx] <= 6) break;
    colWidths[maxIdx]--;
    totalWidth--;
  }

  const getSpanWidth = (cell) => {
    let w = 0;
    for (let dc = 0; dc < cell.colSpan; dc++) w += colWidths[cell.originC + dc];
    return w + 3 * (cell.colSpan - 1);
  };

  for (const cell of cells) {
    cell.lines = wrapText(cell.text, getSpanWidth(cell));
  }

  const rowHeights = Array(numRows).fill(1);
  for (const cell of cells) {
    if (cell.rowSpan === 1) {
      rowHeights[cell.originR] = Math.max(rowHeights[cell.originR], cell.lines.length);
    }
  }
  for (const cell of cells) {
    if (cell.rowSpan > 1) {
      let spanHeight = 0;
      for (let dr = 0; dr < cell.rowSpan; dr++) spanHeight += rowHeights[cell.originR + dr];
      spanHeight += cell.rowSpan - 1;
      if (cell.lines.length > spanHeight) {
        rowHeights[cell.originR + cell.rowSpan - 1] += cell.lines.length - spanHeight;
      }
    }
  }

  const rowOffsets = [];
  let cursor = 0;
  for (let r = 0; r < numRows; r++) {
    rowOffsets[r] = cursor;
    cursor += rowHeights[r] + 1;
  }

  const getCellLineAt = (cell, globalLineIdx) => {
    const localIdx = globalLineIdx - rowOffsets[cell.originR];
    return cell.lines[localIdx] ?? '';
  };

  const JUNCTIONS = {
    '0110': '┌', '0111': '┬', '0011': '┐',
    '1110': '├', '1111': '┼', '1011': '┤',
    '1100': '└', '1101': '┴', '1001': '┘',
    '0101': '─', '1010': '│'
  };

  const hasVEdge = (r, c) => {
    if (r < 0 || r >= numRows) return false;
    if (c === 0 || c === numCols) return true;
    return grid[r][c - 1] !== grid[r][c];
  };

  const hasHEdge = (r, c) => {
    if (c < 0 || c >= numCols) return false;
    if (r === 0 || r === numRows) return true;
    return grid[r - 1][c] !== grid[r][c];
  };

  const renderBorderRow = (r) => {
    let line = '';
    for (let c = 0; c <= numCols; c++) {
      const mask =
        (hasVEdge(r - 1, c) ? '1' : '0') +
        (hasHEdge(r, c) ? '1' : '0') +
        (hasVEdge(r, c) ? '1' : '0') +
        (hasHEdge(r, c - 1) ? '1' : '0');
      line += JUNCTIONS[mask] || ' ';

      if (c < numCols) {
        if (hasHEdge(r, c)) {
          line += '─'.repeat(colWidths[c] + 2);
        } else {
          const cell = grid[r][c];
          if (cell.originC === c) {
            const sepGlobalIdx = rowOffsets[r] - 1;
            const txt = getCellLineAt(cell, sepGlobalIdx);
            line += ' ' + padRight(txt, getSpanWidth(cell)) + ' ';
            c += cell.colSpan - 1;
          }
        }
      }
    }
    return line;
  };

  const output = [];
  output.push(renderBorderRow(0));

  for (let r = 0; r < numRows; r++) {
    for (let lineOffset = 0; lineOffset < rowHeights[r]; lineOffset++) {
      const globalLineIdx = rowOffsets[r] + lineOffset;
      let line = '│';
      let c = 0;
      while (c < numCols) {
        const cell = grid[r][c];
        const spanW = getSpanWidth(cell);
        const txt = getCellLineAt(cell, globalLineIdx);
        line += ' ' + padRight(txt, spanW) + ' ';
        c += cell.colSpan;
        line += hasVEdge(r, c) ? '│' : ' ';
      }
      output.push(line);
    }
    output.push(renderBorderRow(r + 1));
  }

  return output.join('\n');
}

module.exports = {
  visualLength,
  wrapText,
  padRight,
  normalizeTableGrid,
  renderBoxTable
};
