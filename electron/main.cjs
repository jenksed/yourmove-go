const { app, BrowserWindow, WebContentsView, ipcMain, session } = require("electron");
const { randomBytes } = require("node:crypto");
const { createInterface } = require("node:readline");
const { spawn } = require("node:child_process");
const { existsSync, mkdirSync } = require("node:fs");
const path = require("node:path");

app.setName("YourMove Electron");

const toolbarHeight = 54;
const sidebarWidth = 404;
const compactContextCSS = `
  .fielddesk-sidebar { display: none !important; }
  .app-shell { display: block !important; min-width: 0 !important; }
  .app-main { display: block !important; min-width: 0 !important; min-height: auto !important; }
  .topbar { display: none !important; }
  .page-container { width: 100% !important; min-width: 0 !important; padding: 18px 14px 38px !important; }
  .main-footer { display: none !important; }
`;
const dataDirArg = process.argv.find((arg) => arg.startsWith("--data-dir="));
const dataDir = dataDirArg?.slice("--data-dir=".length) ||
  process.env.YOURMOVE_DATA_DIR || (app.isPackaged
    ? path.join(app.getPath("userData"), "workspace")
    : path.join(__dirname, ".data", "synthetic"));

const sessionDir = path.join(path.resolve(dataDir), "electron-session");
mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
app.setPath("sessionData", sessionDir);

const hostKey = randomBytes(32).toString("hex");
const allowedCDP = new Set([
  "Runtime.evaluate", "Runtime.callFunctionOn", "DOM.getDocument",
  "DOM.requestNode", "DOM.setFileInputFiles", "Page.bringToFront",
]);
let navigationEpoch = 0;
let opportunityRequest = 0;
let backend;
let backendURL;
let mainWindow;
let appView;
let employerView;
let toolbarView;
let employerViewAttached = false;
let activeOpportunity = null;
let browserVisible = false;
let serverStopping = false;

function safeWebURL(raw) {
  try {
    const value = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (!["http:", "https:"].includes(value.protocol) || value.username || value.password) return null;
    return value.href;
  } catch {
    return null;
  }
}

function sendToolbarState(extra = {}) {
  if (!toolbarView || toolbarView.webContents.isDestroyed()) return;
  const location = employerView?.webContents.getURL() || "";
  const state = {
    url: location,
    canGoBack: Boolean(employerView?.webContents.navigationHistory.canGoBack()),
    canGoForward: Boolean(employerView?.webContents.navigationHistory.canGoForward()),
    browserVisible,
    opportunity: activeOpportunity,
    ...extra,
  };
  toolbarView.webContents.send("toolbar:state", state);
}

function layout() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = mainWindow.getContentBounds();
  const deskWidth = activeOpportunity
    ? Math.min(810, Math.round(width * 0.54))
    : Math.min(sidebarWidth, Math.max(320, width - 500));
  toolbarView.setBounds({ x: 0, y: 0, width, height: toolbarHeight });
  appView.setBounds({
    x: 0,
    y: toolbarHeight,
    width: browserVisible ? deskWidth : width,
    height: Math.max(100, height - toolbarHeight),
  });
  if (employerViewAttached) {
    employerView.setBounds({
      x: deskWidth,
      y: toolbarHeight,
      width: width - deskWidth,
      height: Math.max(100, height - toolbarHeight),
    });
  }

}

function setBrowserVisible(visible) {
  if (mainWindow && employerView && visible !== employerViewAttached) {
    if (visible) mainWindow.contentView.addChildView(employerView);
    else mainWindow.contentView.removeChildView(employerView);
    employerViewAttached = visible;
  }
  if (visible !== browserVisible) navigationEpoch++;
  browserVisible = visible;
  if (visible && appView && !appView.webContents.isDestroyed()) {
    void appView.webContents.insertCSS(compactContextCSS).catch(() => {});
  }
  layout();
  sendToolbarState();
}

async function startBackend() {
  const binaryPath = app.isPackaged
    ? path.join(process.resourcesPath, "backend", "yourmove-backend")
    : process.env.YOURMOVE_ELECTRON_QUALIFY === "1"
      ? path.join(dataDir, "yourmove-backend")
      : path.join(__dirname, "dist-bin", "yourmove-backend");
  if (!existsSync(binaryPath)) throw new Error(`YourMove backend is missing: ${binaryPath}. Run npm run build first.`);

  return new Promise((resolve, reject) => {
    backend = spawn(binaryPath, [], {
      cwd: app.getPath("userData"),
      env: { ...process.env, YOURMOVE_DATA_DIR: dataDir, YOURMOVE_HTTP_PORT: "0", YOURMOVE_ELECTRON_HOST: hostKey },
      stdio: ["pipe", "pipe", "pipe"],
    });
    backend.stdin.on("error", () => {});
    createInterface({ input: backend.stdout }).on("line", (line) => {
      const match = line.match(/^Open http:\/\/(127\.0\.0\.1:\d+)$/);
      if (match) {
        backendURL = `http://${match[1]}`;
        resolve(backendURL);
      } else if (line.startsWith("Electron CDP ")) {
        void replyToBackend(JSON.parse(line.slice("Electron CDP ".length)));
      }
    });
    backend.stderr.on("data", (chunk) => process.stderr.write(`[yourmove] ${chunk}`));
    backend.once("error", reject);
    backend.once("exit", (code, signal) => {
      if (!serverStopping) reject(new Error(`YourMove backend exited (${signal || code})`));
    });
  });
}

async function replyToBackend(request) {
  const { id, jobID, posting, token, method, params } = request;
  let reply;
  try {
    const view = employerView?.webContents;
    if (!browserVisible || !view || view.isDestroyed() || view.isLoadingMainFrame() ||
        jobID !== activeOpportunity?.id || posting !== activeOpportunity.savedURL) {
      throw new Error("Open the associated employer page before using browser actions.");
    }
    const url = view.getURL();
    const currentToken = `${view.id}:${navigationEpoch}`;
    if (method === "target") {
      reply = { id, result: { url, token: currentToken } };
    } else {
      if (token !== currentToken || !allowedCDP.has(method)) {
        throw new Error("The employer page changed or the browser command is unavailable.");
      }
      if (!view.debugger.isAttached()) view.debugger.attach("1.3");
      const result = await view.debugger.sendCommand(method, params ?? {});
      if (currentToken !== `${view.id}:${navigationEpoch}` || view.getURL() !== url) {
        throw new Error("The employer page changed during the browser command.");
      }
      reply = { id, result };
    }
  } catch (error) {
    reply = { id, error: error.message };
  }
  const encoded = JSON.stringify(reply);
  backend.stdin.write((Buffer.byteLength(encoded) <= (2 << 20)
    ? encoded : JSON.stringify({ id, error: "Browser response too large." })) + "\n");
}

function backendFetch(route, options = {}) {
  return fetch(`${backendURL}${route}`, {
    ...options, redirect: "error",
    headers: { ...options.headers, "X-YourMove-Host": hostKey },
  });
}

async function releaseOpportunity() {
  const prior = activeOpportunity;
  activeOpportunity = null;
  navigationEpoch++;
  if (prior) {
    await backendFetch(`/jobs/${prior.id}/browser/stop`, {
      method: "POST", headers: { Accept: "application/json" },
    }).catch(() => {});
  }
}

async function fetchOpportunity(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const response = await backendFetch(`/api/jobs/${id}/workspace`, { cache: "no-store" });
  if (!response.ok) return null;
  const snapshot = await response.json();
  const job = snapshot.job;
  if (!job || Number(job.id) !== Number(id)) return null;
  const postingURL = safeWebURL(job.url);
  if (!postingURL) return null;
  return { id: Number(job.id), title: job.displayTitle || job.title || job.companyOrHost || "Saved opportunity", url: postingURL, savedURL: job.url };
}

async function openOpportunityFromAppURL(rawURL) {
  if (!backendURL) return;
  let url;
  try { url = new URL(rawURL); } catch { return; }
  if (url.origin !== backendURL) return;
  const match = url.pathname.match(/^\/jobs\/(\d+)\/?$/);
  if (!match) return;
  if (activeOpportunity?.id === Number(match[1])) return;
  const request = ++opportunityRequest;
  await releaseOpportunity();
  const next = await fetchOpportunity(match[1]).catch(() => null);
  if (request !== opportunityRequest) return;
  if (!next) {
    sendToolbarState({ error: "Could not load the saved opportunity destination." });
    return;
  }
  activeOpportunity = next;
  setBrowserVisible(true);
  sendToolbarState({ url: next.url });
  try {
    await employerView.webContents.loadURL(next.url);
    if (request === opportunityRequest && !url.hash) openCompanion();
  }
  catch (error) { sendToolbarState({ error: `Could not open saved posting: ${error.message}` }); }
}

function openCompanion() {
  const current = safeWebURL(employerView.webContents.getURL());
  if (!current) return;
  const params = new URLSearchParams({ current });
  if (activeOpportunity) {
    const visibleDesk = new URL(appView.webContents.getURL() || backendURL);
    if (visibleDesk.pathname === "/workspace-companion" &&
        visibleDesk.searchParams.get("job") === String(activeOpportunity.id)) return;
    params.set("job", String(activeOpportunity.id));
  }
  void appView.webContents.loadURL(`${backendURL}/workspace-companion?${params}`).catch(() => {});
}

function publishEmployerLocation(url) {
  sendToolbarState({ url });
  if (!activeOpportunity && browserVisible) openCompanion();
}

function navigateEmployer(rawURL) {
  const target = safeWebURL(String(rawURL || "").trim());
  if (!target) {
    sendToolbarState({ error: "Enter a valid HTTP or HTTPS address." });
    return;
  }
  setBrowserVisible(true);
  employerView.webContents.loadURL(target).catch((error) => {
    sendToolbarState({ error: `Navigation failed: ${error.message}` });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 860,
    minHeight: 560,
    title: "YourMove",
    backgroundColor: "#f4f2ed",
    show: false,
  });

  toolbarView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const trustedSession = session.fromPartition("yourmove-fielddesk");
  trustedSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: new URL(details.url).origin !== backendURL });
  });
  trustedSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    if (new URL(details.url).origin === backendURL) headers["X-YourMove-Host"] = hostKey;
    callback({ requestHeaders: headers });
  });
  appView = new WebContentsView({
    webPreferences: { session: trustedSession, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const employerSession = session.fromPartition("persist:yourmove-employer");
  employerView = new WebContentsView({
    webPreferences: {
      session: employerSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.contentView.addChildView(toolbarView);
  mainWindow.contentView.addChildView(appView);
  layout();

  toolbarView.webContents.loadFile(path.join(__dirname, "toolbar.html"));
  appView.webContents.loadURL(`${backendURL}/jobs`);
  employerSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: new URL(details.url).origin === backendURL });
  });
  employerView.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame) navigationEpoch++;
  });
  employerView.webContents.on("did-navigate", (_event, url) => publishEmployerLocation(url));
  employerView.webContents.on("did-navigate-in-page", (_event, url) => publishEmployerLocation(url));
  employerView.webContents.on("page-title-updated", (_event, title) => sendToolbarState({ title }));
  employerView.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== -3) sendToolbarState({ error: `Page load failed (${code}): ${description}`, url });
  });
  employerView.webContents.setWindowOpenHandler(({ url }) => {
    const target = safeWebURL(url);
    if (target) navigateEmployer(target);
    return { action: "deny" };
  });
  employerSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  appView.webContents.on("did-navigate", (_event, url) => { void openOpportunityFromAppURL(url); });
  appView.webContents.on("did-navigate-in-page", (_event, url) => { void openOpportunityFromAppURL(url); });
  appView.webContents.on("did-finish-load", () => {
    if (browserVisible) void appView.webContents.insertCSS(compactContextCSS).catch(() => {});
  });
  appView.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`${backendURL}/`)) {
      void appView.webContents.loadURL(url);
      return { action: "deny" };
    }
    const target = safeWebURL(url);
    if (target) navigateEmployer(target);
    return { action: "deny" };
  });
  appView.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`${backendURL}/`)) {
      event.preventDefault();
      const target = safeWebURL(url);
      if (target) navigateEmployer(target);
    }
  });
  appView.webContents.on("will-redirect", (event) => {
    if (!event.url.startsWith(`${backendURL}/`)) event.preventDefault();
  });
  mainWindow.on("resize", layout);
  mainWindow.on("closed", () => {
    opportunityRequest++;
    void releaseOpportunity();
    for (const view of [appView, toolbarView, employerView]) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    employerViewAttached = browserVisible = false;
    mainWindow = null;
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  appView.webContents.once("did-finish-load", () => mainWindow.show());
}

ipcMain.on("toolbar:command", (event, command, value) => {
  if (event.sender !== toolbarView?.webContents) return;
  switch (command) {
    case "navigate": navigateEmployer(value); break;
    case "back": if (employerView.webContents.navigationHistory.canGoBack()) employerView.webContents.navigationHistory.goBack(); break;
    case "forward": if (employerView.webContents.navigationHistory.canGoForward()) employerView.webContents.navigationHistory.goForward(); break;
    case "reload": employerView.webContents.reload(); break;
    case "fielddesk":
      void appView.webContents.loadURL(`${backendURL}/jobs`).then(() => {
        opportunityRequest++;
        void releaseOpportunity();
        setBrowserVisible(false);
      }).catch(() => {});
      break;
    case "companion": if (browserVisible) openCompanion(); break;
    default: break;
  }
});

ipcMain.on("toolbar:ready", (event) => {
  if (event.sender === toolbarView?.webContents) sendToolbarState();
});

app.whenReady().then(async () => {
  try {
    await startBackend();
    createWindow();
    if (!app.isPackaged && process.env.YOURMOVE_ELECTRON_QUALIFY === "1") {
      await require("./fixtures/qualify.cjs")({ backendFetch, backendURL, appView, employerView, toolbarView });
      app.quit();
    }
  } catch (error) {
    console.error(error);
    serverStopping = true;
    backend?.kill("SIGTERM");
    app.exit(1);
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && backendURL) createWindow();
});

app.on("before-quit", () => {
  serverStopping = true;
  if (!backend || backend.killed) return;
  backend.kill("SIGTERM");
  const timer = setTimeout(() => backend?.kill("SIGKILL"), 5000);
  timer.unref();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
