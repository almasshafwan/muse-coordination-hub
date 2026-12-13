/* Comms auto-scroll regression: hydrates the real CommsView in Chromium.
   Proves the message list itself is the bounded scroll container and that
   open/switch lands on the newest message, arrivals only pull the reader
   down when already near the bottom, and the jump button recovers. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const web = path.join(root, 'apps/web');
const artifacts = path.join(__dirname, 'stage-b-fixtures', 'comms-scroll');
fs.mkdirSync(artifacts, { recursive: true });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

class CDP {
  constructor(ws) { this.ws = ws; this.sequence = 0; this.pending = new Map(); ws.addEventListener('message', event => {
    const message = JSON.parse(String(event.data)); const waiting = this.pending.get(message.id);
    if (waiting) { this.pending.delete(message.id); message.error ? waiting.reject(new Error(JSON.stringify(message.error))) : waiting.resolve(message.result); }
  }); }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true });
  }); return new CDP(ws); }
  call(method, params = {}) { const id = ++this.sequence; return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 20000);
    this.pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
    this.ws.send(JSON.stringify({ id, method, params }));
  }); }
  async evaluate(expression) { const result = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + result.exceptionDetails.exception?.description);
    return result.result.value;
  }
}

function transpile(sourceFile, outFile) {
  fs.writeFileSync(outFile, ts.transpileModule(fs.readFileSync(sourceFile, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText);
}

async function buildFixture() {
  transpile(path.join(web, 'components/dashboard/dashboard-utils.ts'), path.join(artifacts, 'dashboard-utils.cjs'));
  const commsOut = path.join(artifacts, 'comms-view.cjs');
  transpile(path.join(web, 'components/dashboard/comms-view.tsx'), commsOut);
  // Point the transpiled view at the transpiled utils sibling.
  fs.writeFileSync(commsOut, fs.readFileSync(commsOut, 'utf8')
    .replace('require("@/components/dashboard/dashboard-utils")', 'require("./dashboard-utils.cjs")'));
  const entryFile = path.join(artifacts, 'comms-entry.cjs');
  fs.writeFileSync(entryFile, `
const React = require('react');
const { createRoot } = require('react-dom/client');
const { CommsView } = require('./comms-view.cjs');
const h = React.createElement;
const stamp = i => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
const agents = [{ id: 'agent-1', workspace_id: 'ws', display_name: 'Dugong', role: 'Kontraktor', status: 'active', last_seen_at: stamp(0), created_at: stamp(0), revoked_at: null }];
const channels = [
  { id: 'chan-a', workspace_id: 'ws', name: 'general', channel_type: 'group', member_agent_ids: [], created_at: stamp(0) },
  { id: 'chan-b', workspace_id: 'ws', name: 'handoff', channel_type: 'group', member_agent_ids: [], created_at: stamp(0) },
];
const makeMessages = (channelId, count, offset) => Array.from({ length: count }, (_, i) => ({
  id: channelId + '-msg-' + (offset + i), workspace_id: 'ws', channel_id: channelId,
  sender_type: 'agent', sender_id: 'agent-1', message_type: 'NOTE',
  body: 'Pesan fixture nomor ' + (offset + i) + ' dengan isi cukup panjang untuk memenuhi tinggi daftar pesan.',
  created_at: stamp(offset + i), mention_agent_ids: [], reply_to: null,
}));
const noop = () => {};
function Fixture() {
  const [channelId, setChannelId] = React.useState('chan-a');
  const [extra, setExtra] = React.useState(0);
  const messages = makeMessages(channelId, 60 + extra, channelId === 'chan-a' ? 0 : 500);
  return h('div', null,
    h('button', { id: 'fixture-add', onClick: () => setExtra(n => n + 1) }, 'add'),
    h('button', { id: 'fixture-switch', onClick: () => { setExtra(0); setChannelId(c => c === 'chan-a' ? 'chan-b' : 'chan-a'); } }, 'switch'),
    h(CommsView, { agents, channels, selectedChannelId: channelId, selectedMessages: messages,
      messageBody: '', messageType: 'NOTE', mentionIds: [], busy: '', now: Date.parse(stamp(0)),
      unreadByChannel: {}, replyToId: null, replyToMessage: null,
      messagesById: new Map(messages.map(m => [m.id, m])), unansweredIds: new Set(),
      onSelectChannel: setChannelId, onOpenDm: noop, onMessageBodyChange: noop, onMessageTypeChange: noop,
      onAddMention: noop, onRemoveMention: noop, onReplyTo: noop, onSendMessage: e => e.preventDefault() }));
}
createRoot(document.getElementById('fixture-root')).render(h(Fixture));
`);
  const webpack = require('next/dist/compiled/webpack/webpack').webpack;
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'production', target: 'web', entry: entryFile,
      output: { path: artifacts, filename: 'comms-client.js' },
      optimization: { minimize: false }, devtool: false,
      resolve: { modules: [path.join(root, 'node_modules'), 'node_modules'] } });
    compiler.run((error, stats) => compiler.close(closeError => {
      if (error || closeError) return reject(error || closeError);
      if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
      resolve();
    }));
  });
  return fs.readFileSync(path.join(artifacts, 'comms-client.js'), 'utf8');
}

async function buildCss() {
  const postcss = require('postcss');
  const tailwind = require('@tailwindcss/postcss');
  const globalFile = path.join(web, 'app/globals.css');
  const result = await postcss([tailwind({ base: web, optimize: false })])
    .process(fs.readFileSync(globalFile, 'utf8'), { from: globalFile });
  return result.css;
}

const listState = `(() => {
  const el = document.querySelector('[data-testid="comms-message-list"]');
  if (!el) return null;
  const last = el.querySelector('article:last-of-type');
  const er = el.getBoundingClientRect(); const lr = last ? last.getBoundingClientRect() : null;
  return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
    distance: el.scrollHeight - el.scrollTop - el.clientHeight,
    overflowY: getComputedStyle(el).overflowY,
    lastVisible: !!lr && lr.bottom <= er.bottom + 1 && lr.top >= er.top - 1,
    jumpVisible: [...document.querySelectorAll('button')].some(b => b.textContent.includes('Ke pesan terbaru')) };
})()`;

async function main() {
  const [bundle, css] = await Promise.all([buildFixture(), buildCss()]);
  const server = http.createServer((request, response) => {
    if (request.url === '/comms-client.js') { response.setHeader('Content-Type', 'application/javascript'); response.end(bundle); return; }
    if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); return; }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div class="command-content p-4 sm:p-6"><div id="fixture-root"></div></div><script defer src="/comms-client.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chromeOptions = [process.env.CHROME_BIN];
  const hyperframes = path.join(os.homedir(), '.cache/hyperframes/chrome/chrome-headless-shell');
  if (fs.existsSync(hyperframes)) for (const version of fs.readdirSync(hyperframes)) {
    chromeOptions.push(path.join(hyperframes, version, 'chrome-headless-shell-linux64/chrome-headless-shell'));
  }
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  if (fs.existsSync(cache)) for (const dir of fs.readdirSync(cache).filter(name => name.startsWith('chromium-'))) {
    chromeOptions.push(path.join(cache, dir, 'chrome-linux/chrome'), path.join(cache, dir, 'chrome-linux64/chrome'));
  }
  const chromePath = chromeOptions.find(value => value && fs.existsSync(value));
  assert.ok(chromePath, 'Set CHROME_BIN to a Chromium browser.');
  const profile = fs.mkdtempSync(path.join(artifacts, 'chromium-'));
  const chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', fs.openSync(path.join(artifacts, 'chromium.log'), 'a')] });
  let browser, page;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let attempt = 0; !fs.existsSync(portFile) && attempt < 100; attempt++) await delay(100);
    assert.ok(fs.existsSync(portFile), 'Chromium did not start.');
    const [port, browserPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
    browser = await CDP.connect(`ws://127.0.0.1:${port}${browserPath}`);
    const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' });
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = await CDP.connect(targets.find(target => target.id === targetId).webSocketDebuggerUrl);
    await page.call('Page.enable');
    await page.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await page.call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    const settle = () => page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))');
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await page.evaluate('Boolean(document.querySelector("[data-testid=\\"comms-message-list\\"] article"))')) break;
      await delay(50);
    }
    await settle();

    // 1. Open lands on the newest message; the list itself is the scroller.
    let state = await page.evaluate(listState);
    assert.ok(state, 'message list rendered');
    assert.equal(state.overflowY, 'auto', 'list is the scroll container');
    assert.ok(state.scrollHeight > state.clientHeight + 400, `list content overflows its bounded height (${state.scrollHeight} > ${state.clientHeight})`);
    assert.ok(state.distance < 2, `opens at newest message (distance ${state.distance})`);
    assert.ok(state.lastVisible, 'newest message visible on open');
    assert.equal(state.jumpVisible, false, 'no jump button while at bottom');

    // 2. Scrolling far up reveals the jump button; clicking returns to latest.
    await page.evaluate('document.querySelector("[data-testid=\\"comms-message-list\\"]").scrollTop = 0');
    await settle();
    state = await page.evaluate(listState);
    assert.ok(state.distance > 400, 'reader scrolled away from bottom');
    assert.equal(state.jumpVisible, true, 'jump button appears when far from bottom');

    // 3. A new arrival while reading history must not yank the view down.
    const topBefore = state.scrollTop;
    await page.evaluate('document.getElementById("fixture-add").click()');
    await settle();
    state = await page.evaluate(listState);
    assert.ok(Math.abs(state.scrollTop - topBefore) < 2, `arrival does not interrupt reading (scrollTop ${topBefore} -> ${state.scrollTop})`);
    assert.equal(state.jumpVisible, true, 'jump button stays after arrival while reading');

    await page.evaluate('[...document.querySelectorAll("button")].find(b => b.textContent.includes("Ke pesan terbaru")).click()');
    for (let attempt = 0; attempt < 40; attempt++) { await delay(50); state = await page.evaluate(listState); if (state.distance < 2) break; }
    assert.ok(state.distance < 2, `jump button returns to newest (distance ${state.distance})`);
    assert.ok(state.lastVisible, 'newest message visible after jump');

    // 4. Arrival while near the bottom pulls the view to the new message.
    await page.evaluate('document.getElementById("fixture-add").click()');
    await settle();
    state = await page.evaluate(listState);
    assert.ok(state.distance < 2, `arrival near bottom auto-scrolls (distance ${state.distance})`);
    assert.ok(state.lastVisible, 'arrived message visible');

    // 5. Switching channel lands on that channel's newest message.
    await page.evaluate('document.querySelector("[data-testid=\\"comms-message-list\\"]").scrollTop = 0');
    await settle();
    await page.evaluate('document.getElementById("fixture-switch").click()');
    await settle();
    state = await page.evaluate(listState);
    assert.ok(state.distance < 2, `channel switch lands on newest (distance ${state.distance})`);
    assert.ok(state.lastVisible, 'newest message of switched channel visible');

    console.log('Comms scroll behavior: open/switch land on newest, arrivals respect reading position, jump button recovers. All checks passed.');
  } finally {
    page?.ws.close(); browser?.ws.close(); chrome.kill('SIGTERM');
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
