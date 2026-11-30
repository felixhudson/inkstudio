import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const OUT_DIR = path.join(__dirname, 'out');
const FRAMES_DIR = path.join(OUT_DIR, 'frames');
const KEYFRAMES_DIR = path.join(OUT_DIR, 'keyframes');
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const TOTAL_FRAMES = 1680; // 28.0s @ 60fps
const WIDTH = 1920;
const HEIGHT = 1080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.join(rootDir, rel);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=3600',
      });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function waitForDebuggerTarget(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for Chrome DevTools on port ${port}`);
}

async function launchWorker(workerId, port, baseUrl, tasks) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `ink-promo-chrome-${workerId}-`));
  const chrome = spawn(
    CHROME_PATH,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-extensions',
      '--disable-sync',
      '--disable-translate',
      '--metrics-recording-only',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--force-color-profile=srgb',
      `--window-size=${WIDTH},${HEIGHT}`,
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let cdp = null;
  try {
    const wsUrl = await waitForDebuggerTarget(port);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    cdp.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text;
        console.error(`[W${workerId}] PAGE EXCEPTION:`, desc);
      }
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: `${baseUrl}/?frame=0` });

    // Wait for fonts, images, and window.__ready
    for (let i = 0; i < 150; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const imgs = Array.from(document.images);
          const imgsOk = imgs.length > 0 && imgs.every(im => im.complete && im.naturalWidth > 0);
          return Boolean(window.__ready && window.__setFrame && imgsOk);
        })()`,
        returnByValue: true,
      });
      if (check?.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 80));
    }

    // Preload app-icon.png too so Act 5 is instant
    await cdp.send('Runtime.evaluate', {
      expression: `new Promise((resolve) => {
        const im = new Image();
        im.onload = () => resolve(true);
        im.onerror = () => resolve(false);
        im.src = '/assets/app-icon.png';
      })`,
      awaitPromise: true,
      returnByValue: true,
    });

    let completed = 0;
    for (const task of tasks) {
      await cdp.send('Runtime.evaluate', {
        expression: `new Promise((resolve) => {
          window.__setFrame(${task.frame});
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
        })`,
        awaitPromise: true,
        returnByValue: true,
      });

      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });
      fs.writeFileSync(task.outPath, Buffer.from(shot.data, 'base64'));
      completed++;
      if (completed % 50 === 0 || completed === tasks.length) {
        process.stdout.write(`[W${workerId}] ${completed}/${tasks.length}\n`);
      }
    }
  } finally {
    cdp?.close();
    try {
      chrome.kill('SIGKILL');
    } catch {}
    setTimeout(() => {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch {}
    }, 300);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const modeIdx = args.indexOf('--mode');
  const mode = modeIdx >= 0 ? args[modeIdx + 1] : 'keyframes';
  const workersIdx = args.indexOf('--workers');
  const numWorkers = workersIdx >= 0 ? Math.max(1, Number(args[workersIdx + 1]) || 4) : 6;

  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('promo/dist not found. Run Vite build first.');
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { server, url } = await startStaticServer(DIST_DIR);
  const t0 = Date.now();

  try {
    let tasks = [];
    if (mode === 'keyframes') {
      fs.mkdirSync(KEYFRAMES_DIR, { recursive: true });
      const keyTimes = [
        ['01_act1_title', 1.1],
        ['02_act1_split', 2.24],
        ['03_act1_pure_canvas', 3.0],
        ['04_act2_focus_hud', 4.5],
        ['05_act2_default_illus', 6.4],
        ['06_act2_wipe_mid', 7.52],
        ['07_act2_photoshop_paper', 8.5],
        ['08_act2_manga_cockpit', 10.4],
        ['09_act2_lefthanded_sumi', 12.6],
        ['10_act2_diag_wipe_mid', 13.78],
        ['11_act2_tablet_bottom', 14.8],
        ['12_act3_warmth_cool', 15.9],
        ['13_act3_warmth_sumi', 16.65],
        ['14_act3_islands_pigment', 17.95],
        ['15_act4_01_kyoto', 18.8],
        ['16_act4_02_botanical', 19.4],
        ['17_act4_03_architect', 19.95],
        ['18_act4_04_nocturne', 20.5],
        ['19_act4_05_washi', 21.05],
        ['20_act4_06_celadon', 21.5],
        ['21_act4_07_smoked', 21.95],
        ['22_act4_08_daylight', 22.45],
        ['23_act4_09_drafting', 22.8],
        ['24_act4_10_printmaker', 23.22],
        ['25_act4_silence', 23.68],
        ['26_act5_wipe_mid', 24.14],
        ['27_act5_end_card', 26.2],
      ];
      tasks = keyTimes.map(([name, sec]) => ({
        frame: Math.min(TOTAL_FRAMES - 1, Math.round(sec * 60)),
        outPath: path.join(KEYFRAMES_DIR, `${name}.png`),
      }));
    } else {
      fs.mkdirSync(FRAMES_DIR, { recursive: true });
      for (let f = 0; f < TOTAL_FRAMES; f++) {
        tasks.push({
          frame: f,
          outPath: path.join(FRAMES_DIR, `frame_${String(f).padStart(4, '0')}.png`),
        });
      }
    }

    const actualWorkers = Math.min(numWorkers, tasks.length);
    const buckets = Array.from({ length: actualWorkers }, () => []);
    tasks.forEach((t, i) => buckets[i % actualWorkers].push(t));

    console.log(`Rendering ${tasks.length} frames in '${mode}' mode across ${actualWorkers} headless Chrome workers...`);
    await Promise.all(
      buckets.map((bucket, idx) => launchWorker(idx + 1, 9321 + idx, url, bucket))
    );

    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`Rendered ${tasks.length} frames in ${elapsed}s.`);
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
