#!/usr/bin/env node
const {
  normalizeInputUrl,
  detectTargetType,
  launchBrowser,
  getChromeCookies,
  readTarget
} = require('./src/reader');
const { toMarkdownToon, exportToMarkdownToon } = require('./src/toon');
const { runRetroTui } = require('./src/tui');

function parseCliArgs(argv) {
  const args = {
    url: null,
    exportPath: null,
    wantsExport: false,
    toonOnly: false,
    noTui: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--no-tui') {
      args.noTui = true;
    } else if (token === '--toon') {
      args.toonOnly = true;
      args.noTui = true;
    } else if (token === '--export' || token === '-e') {
      args.wantsExport = true;
      args.noTui = true;
      if (argv[i + 1] && !argv[i + 1].startsWith('-')) {
        args.exportPath = argv[++i];
      }
    } else if (!token.startsWith('-') && !args.url) {
      args.url = token;
    }
  }
  return args;
}

function printUsage() {
  console.log([
    'DOCS CLI - Google Docs & Sheets Retro Reader (TOON .MD Exporter)',
    '',
    'Pemakaian:',
    '  node script.js                          Buka menu interaktif Retro TUI',
    '  node script.js "<url>"                  Baca URL lalu buka di Retro TUI',
    '  node script.js "<url>" --no-tui         Mode CLI langsung (tanpa TUI)',
    '  node script.js "<url>" --toon           Tampilkan hasil format TOON (.md) ke stdout',
    '  node script.js "<url>" --export [file]  Export langsung ke .md format TOON',
    '',
    'Catatan zsh: selalu apit URL dengan tanda kutip "..." jika URL mengandung ? atau #.'
  ].join('\n'));
}

async function runCliMode(args, cookies, browser) {
  const url = normalizeInputUrl(args.url);
  const targetType = detectTargetType(url);

  if (args.toonOnly) {
    const result = await readTarget(url, cookies, browser);
    console.log(toMarkdownToon(result));
    return;
  }

  console.log('=== DOCS CLI - COOKIES & DOCS/SHEET READER ===');
  console.log(`Target: ${url}`);
  console.log(`🔎 Auto-detect: ${targetType === 'sheet' ? 'Google Sheets' : targetType === 'doc' ? 'Google Docs' : 'Unknown'}\n`);

  console.log(`📜 Cookies: ${cookies.length}`);
  cookies.forEach((cookie, i) => {
    const truncatedValue = cookie.value.length > 20
      ? cookie.value.substring(0, 20) + '...'
      : cookie.value;
    console.log(`  [${i + 1}] ${cookie.name} = ${truncatedValue}`);
  });

  if (targetType === 'unknown') {
    console.log('\nℹ️ URL bukan Google Docs (/document/d/...) atau Google Sheets (/spreadsheets/d/...).');
    console.log('\n✅ Done!');
    return;
  }

  const result = await readTarget(url, cookies, browser);
  if (result.type === 'sheet') {
    console.log('\n📊 Reading sheet...');
    console.log(`  Rows: ${result.rows.length}`);
  } else {
    console.log('\n📄 Reading docs...');
  }
  console.log(`\n${result.previewText}`);

  if (args.wantsExport) {
    const info = exportToMarkdownToon(result, args.exportPath);
    console.log(`\n💾 Exported TOON .md: ${info.filePath}`);
    console.log(`   Size: ${info.bytes} bytes | Est. tokens: ~${info.estTokens} (hemat ~${info.savedPercent}% vs JSON)`);
  }

  console.log('\n✅ Done!');
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const shouldUseTui = process.stdin.isTTY && process.stdout.isTTY && !args.noTui;
  const browser = await launchBrowser();

  try {
    const cookies = await getChromeCookies(browser);

    if (shouldUseTui) {
      await runRetroTui({
        initialUrl: args.url ? normalizeInputUrl(args.url) : '',
        cookies,
        readTargetFn: (rawUrl, currentCookies) => readTarget(rawUrl, currentCookies, browser),
        refreshCookiesFn: () => getChromeCookies(browser)
      });
    } else {
      await runCliMode(args, cookies, browser);
    }
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
