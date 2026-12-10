// Real-browser RTL walkthrough evidence for PR #786.
// Seeds an isolated project + long timeline via the app's own API/CLI,
// switches UI language to Arabic through Settings, scrolls the timeline to
// its later half, Ctrl-wheel zooms at the pointer, drags a clip, and records.
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const repo = resolve(import.meta.dirname, "..");
const evidence = import.meta.dirname;
import { createRequire } from "node:module";
const { chromium } = createRequire("/home/hatch/workspace/tools/playwright-core/package.json")("playwright-core");
const apiPort = "8039", webPort = "5199";
const api = `http://127.0.0.1:${apiPort}`, base = `http://127.0.0.1:${webPort}`;
const root = await mkdtemp(join(tmpdir(), "opendirector-creation-rtl-"));
const python = "/tmp/od-venv/bin/python";
const pyPath = [join(repo, "packages/core/src"), join(repo, "apps/api/src")].join(":");
let logs = "";
const children = [];
function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, { cwd: repo, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => (logs += d));
  child.stderr.on("data", (d) => (logs += d));
  children.push(child);
  return child;
}
async function until(check, label) {
  const end = Date.now() + 60000;
  while (Date.now() < end) {
    try { const v = await check(); if (v) return v; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("timeout: " + label + "\n" + logs.slice(-3000));
}
const seedSession = crypto.randomUUID();
async function call(path, body) {
  const r = await fetch(api + path, {
    headers: { "X-OpenDirector-Request": "1", "Content-Type": "application/json", "X-OpenDirector-Session": seedSession },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  assert.ok(r.ok, `${r.status} ${await r.clone().text()}`);
  return r.json();
}
const results = {};
let browser, context;
try {
  run(python, ["tests/browser/creation_server.py", "--port", apiPort, "--root", root], { PYTHONPATH: pyPath });
  await until(async () => (await fetch(api + "/api/creation-test-health", { headers: { "X-OpenDirector-Request": "1" } })).ok, "api");
  run("node", ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", webPort, "--strictPort"], { OPENDIRECTOR_API_URL: api });
  await until(async () => (await fetch(base)).ok, "vite");

  const pid = crypto.randomUUID(), itemId = crypto.randomUUID(), editorId = crypto.randomUUID();
  await call(`/api/creation/projects/${pid}/commands`, { commandId: crypto.randomUUID(), projectId: pid, type: "project.create", payload: { name: "RTL walkthrough" } });
  await call(`/api/creation/projects/${pid}/open`, {});
  const timelineInput = { itemId, title: "RTL long timeline", position: { x: 150, y: 150 },
    document: { id: editorId, projectId: pid, kind: "timeline",
      data: { fps: 20, width: 128, height: 96, tracks: [{ id: "visual", kind: "visual", title: "Visual", clips: [] }] } } };
  const created = JSON.parse(execFileSync(python,
    ["-m", "opendirector.cli", "--url", api, "--project", pid, "--session", seedSession, "timeline", "create", "--file", "-"],
    { cwd: repo, input: JSON.stringify({ payload: timelineInput }), encoding: "utf8",
      env: { ...process.env, PYTHONPATH: pyPath, OPENDIRECTOR_AGENT_SOCKET: "", OPENDIRECTOR_AGENT_HOST: "" }, timeout: 30000 }));
  assert.equal(created.status, "applied");
  await fetch(api + `/api/creation/sessions/${seedSession}`, { method: "DELETE", headers: { "X-OpenDirector-Request": "1" } });

  // 30s color clip media, reused by 20 clips => 600s timeline.
  const mediaPath = join(evidence, "seed-clip.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=teal:s=128x96:r=20", "-t", "30",
    "-threads", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", mediaPath]);
  const src = "data:video/mp4;base64," + (await readFile(mediaPath)).toString("base64");
  const clips = Array.from({ length: 20 }, (_, i) => ({
    id: `clip-${i}`,
    resource: { id: `res-${i}`, kind: "video", title: `segment ${i}`, src, mimeType: "video/mp4", durationSeconds: 30, width: 128, height: 96 },
    inPoint: 0, outPoint: 30, speed: 1, volume: 1, muted: false,
  }));
  const timeline = { fps: 20, width: 128, height: 96, importedAssets: [],
    tracks: [{ id: "visual", kind: "visual", title: "Visual", muted: false, clips }] };

  browser = await chromium.launch({ headless: true, executablePath: "/opt/hatch/bin/hatch-chromium-sandbox", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  context = await browser.newContext({
    locale: "en-US", viewport: { width: 1600, height: 1000 },
    recordVideo: { dir: join(evidence, "video-raw"), size: { width: 1600, height: 1000 } },
  });
  const page = await context.newPage();
  // Sandboxed Chromium has no route to localhost TCP; fulfill its requests
  // from this Node process (same local servers) via request interception.
  await context.route("**/*", async (route) => {
    const req = route.request();
    try {
      const resp = await fetch(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: ["GET", "HEAD"].includes(req.method()) ? undefined : req.postDataBuffer() ?? undefined,
        redirect: "manual",
      });
      const body = Buffer.from(await resp.arrayBuffer());
      const headers = {};
      resp.headers.forEach((v, k) => { if (!["content-encoding", "content-length", "transfer-encoding"].includes(k)) headers[k] = v; });
      await route.fulfill({ status: resp.status, headers, body });
    } catch (e) {
      await route.fulfill({ status: 502, body: String(e) });
    }
  });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => { try { localStorage.setItem("opendirector.modelSetup.v1", "dismissed"); } catch {} });
  const pause = (ms) => page.waitForTimeout(ms);

  await page.goto(`${base}/ai-tool/ai-canvas/${pid}`);
  await page.getByText("Saved on this device", { exact: true }).waitFor();
  await pause(800);
  await page.screenshot({ path: join(evidence, "01-english-shell.png") });

  // Switch to Arabic via Settings UI.
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.locator("#settings-language").waitFor();
  await pause(600);
  await page.locator("#settings-language").selectOption("ar-EG");
  await page.waitForFunction(() => document.documentElement.dir === "rtl" && document.documentElement.lang === "ar-EG");
  await pause(900);
  results.shell = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }));
  await page.screenshot({ path: join(evidence, "02-arabic-rtl-settings.png") });
  await page.keyboard.press("Escape");
  await pause(600);
  await page.getByText("محفوظ على هذا الجهاز", { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, "03-arabic-rtl-shell.png") });

  // Open timeline, import the long timeline JSON.
  const item = page.locator(`.react-flow__node[data-id="${itemId}"]`);
  await item.getByRole("button", { name: "فتح الخط الزمني", exact: true }).click();
  await page.locator(".cw-timeline-dialog").waitFor();
  await pause(700);
  await page.getByLabel("استيراد JSON للخط الزمني", { exact: true }).setInputFiles({
    name: "long.timeline.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ format: "opendirector-editable-timeline", version: 1, timeUnit: "seconds", timeline })),
  });
  await page.locator(".cw-timeline-clip").first().waitFor();
  await pause(900);
  results.clipCount = await page.locator(".cw-timeline-clip").count();
  await page.screenshot({ path: join(evidence, "04-arabic-timeline-start.png") });

  const scroll = page.locator(".cw-timeline-scroll");
  results.timelineDir = await scroll.evaluate((el) => ({ dir: el.getAttribute("dir"), computed: getComputedStyle(el).direction,
    scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft }));

  // Scroll to later half (smooth, visible in recording).
  await scroll.evaluate(async (el) => {
    const target = (el.scrollWidth - el.clientWidth) * 0.65;
    const start = el.scrollLeft, t0 = performance.now();
    await new Promise((done) => {
      const step = (t) => { const k = Math.min(1, (t - t0) / 1600);
        el.scrollLeft = start + (target - start) * k;
        k < 1 ? requestAnimationFrame(step) : done(); };
      requestAnimationFrame(step);
    });
  });
  await pause(700);
  const measure = () => page.evaluate(() => {
    const el = document.querySelector(".cw-timeline-scroll");
    const lane = document.querySelector(".cw-timeline-track-lane");
    const ruler = [...document.querySelectorAll(".cw-timeline-ruler span")].map((s) => s.textContent).filter(Boolean);
    return { scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
      laneWidth: lane.getBoundingClientRect().width, rulerLabels: ruler.slice(0, 8) };
  });
  results.afterScroll = await measure();
  await page.screenshot({ path: join(evidence, "05-scrolled-later-half.png") });

  // Pointer zoom: Ctrl+wheel at a fixed cursor point; time under cursor must hold.
  const box = await scroll.boundingBox();
  const cursorX = box.x + box.width * 0.55, cursorY = box.y + 60;
  const timeUnderCursor = () => page.evaluate(({ cx }) => {
    const el = document.querySelector(".cw-timeline-scroll");
    const tracks = document.querySelector(".cw-timeline-tracks");
    const lane = document.querySelector(".cw-timeline-track-lane");
    const laneRect = lane.getBoundingClientRect();
    // visibleDuration = (trackWidth-191)/pps ; lane spans that duration.
    const frac = (cx - laneRect.left) / laneRect.width;
    return { frac, laneLeft: laneRect.left, laneWidth: laneRect.width, scrollLeft: el.scrollLeft, tracksWidth: tracks.getBoundingClientRect().width };
  }, { cx: cursorX });
  // duration 600s + 2 tail; time = frac * visibleDuration, visibleDuration=(tracksWidth-191)/pps and laneWidth = visibleDuration*pps
  const toTime = (m) => m.frac * (600 + 2) * (m.laneWidth / (m.tracksWidth - 191)) * ((m.tracksWidth - 191) / m.laneWidth) * 1; // = frac*602 approx via lane mapping below
  const before = await timeUnderCursor();
  results.zoomBefore = { ...before, approxTime: before.frac * 602 };
  await page.mouse.move(cursorX, cursorY);
  await pause(400);
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, -35); await pause(700); }
  await page.keyboard.up("Control");
  await pause(800);
  const after = await timeUnderCursor();
  results.zoomAfter = { ...after, approxTime: after.frac * 602 };
  results.zoomAnchorDeltaSeconds = Math.abs(results.zoomAfter.approxTime - results.zoomBefore.approxTime);
  await page.screenshot({ path: join(evidence, "06-after-pointer-zoom.png") });

  // Zoom back out at same pointer, then drag a visible clip.
  await page.keyboard.down("Control");
  for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, 35); await pause(700); }
  await page.keyboard.up("Control");
  await pause(800);
  results.zoomOut = await measure();
  await page.screenshot({ path: join(evidence, "06b-zoomed-back-out.png") });

  // Drag a visible clip rightwards and check landing (order/start changes).
  const clipInfo = () => page.evaluate(() => [...document.querySelectorAll(".cw-timeline-clip")].map((c) => {
    const r = c.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, top: r.top, height: r.height, text: c.textContent.trim() };
  }));
  const scrollBox = await scroll.boundingBox();
  const orderBefore = (await clipInfo()).map((c) => c.text);
  const visible = (await clipInfo()).filter((c) => c.right > scrollBox.x + 300 && c.left < scrollBox.x + scrollBox.width - 300);
  results.visibleClipsBeforeDrag = visible.map((c) => c.text);
  if (visible.length) {
    const c = visible[1] ?? visible[0];
    const sx = scrollBox.x + 1080, sy = c.top + c.height / 2;
    results.draggedClip = c.text;
    await page.mouse.move(sx, sy); await pause(300);
    await page.mouse.down();
    for (let i = 1; i <= 16; i++) { await page.mouse.move(sx - i * 52, sy); await pause(90); }
    await pause(500);
    await page.screenshot({ path: join(evidence, "07-dragging-clip.png") });
    await page.mouse.up();
    await pause(900);
    results.afterDrag = await measure();
    results.clipOrderBeforeDrag = orderBefore;
    results.clipOrderAfterDrag = (await clipInfo()).map((c) => c.text);
    await page.screenshot({ path: join(evidence, "08-after-drag.png") });
  }
  results.pageErrors = errors;
  await pause(600);
  await context.close(); context = null;
  const video = page.video();
  if (video) results.videoPath = await video.path();
  await browser.close(); browser = null;
  await writeFile(join(evidence, "results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} catch (error) {
  console.error("FAILED:", error.message);
  console.error(logs.slice(-4000));
  try { if (context) await context.close(); } catch {}
  try { if (browser) await browser.close(); } catch {}
  process.exitCode = 1;
} finally {
  for (const child of children) { try { child.kill("SIGTERM"); } catch {} }
}
