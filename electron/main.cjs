const { app, BrowserWindow, WebContentsView, ipcMain, session } = require("electron");
const { randomBytes } = require("node:crypto");
const { createInterface } = require("node:readline");
const { spawn } = require("node:child_process");
const { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const path = require("node:path");

app.setName("YourMove Electron");

const toolbarHeight = 0;
const expandedRailWidth = 205;
const compactRailWidth = 54;
const toolbarNoticeHeight = 42;
const draftNotice = "Save or discard your draft before leaving.";
const sidebarWidth = 420;
const browserControlsHeight = 43;
const desktopShellCSS = `
  .app-shell > .sidebar, .app-main > .topbar .mobile-wordmark,
  .app-main > .topbar .navigation-toggle { display: none !important; }
  .app-shell { display: block !important; }
  .app-main { display: flex !important; min-width: 0; }
`;
const shellRoutes = {
  fielddesk: "/jobs",
  discovery: "/discovery",
  evidence: "/career-evidence",
  writing: "/answer-library",
  documents: "/resumes",
  submissions: "/applications",
  profile: "/candidate",
  connections: "/ai",
  utilities: "/utilities",
};
const dataDirArg = process.argv.find((arg) => arg.startsWith("--data-dir="));
const explicitUserDataDir = process.argv.some((arg) => arg === "--user-data-dir" || arg.startsWith("--user-data-dir="));
const legacyUserDataDir = app.getPath("userData");
const selectedDataDir = dataDirArg?.slice("--data-dir=".length) ||
  process.env.YOURMOVE_DATA_DIR || (app.isPackaged
    ? path.join(legacyUserDataDir, "workspace")
    : path.join(__dirname, ".data", "synthetic"));
const dataDir = path.resolve(app.getPath("userData"), selectedDataDir);
if (app.isPackaged && !explicitUserDataDir) {
  const runtimeDir = path.join(dataDir, "electron-userdata");
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  app.setPath("userData", runtimeDir);
}

const sessionDir = path.join(dataDir, "electron-session");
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
let railView;
let railHintView;
let railHint;
let railCollapsed = false;
let employerViewAttached = false;
let activeOpportunity = null;
let browserVisible = false;
let addressOpen = false;
let currentSection = "";
let companionVisible = true;
let serverStopping = false;
let draftDirty = false;
let workspaceFailure = null;
let workspaceNavigationTarget = "";
let lastWorkspaceURL = "";
let workspaceLoadRequest = 0;

let appearance = "";
let employerRequest;
let toolbarNotice = "";
const visitsFile = path.join(sessionDir, "application-destinations.json");
let visits = {};
try {
  const saved = JSON.parse(readFileSync(visitsFile, "utf8"));
  if (saved && typeof saved === "object" && !Array.isArray(saved)) visits = saved;
} catch (error) {
  if (error.code !== "ENOENT") console.error("Could not read application destinations.", error.code);
}

function recordApplicationVisit(opportunity, destination) {
  const previous = visits[opportunity.id];
  if (previous?.posting === opportunity.savedURL && previous.destination === destination &&
      previous === opportunity.visit) return;
  const entry = { posting: opportunity.savedURL, destination, visitedAt: Date.now() };
  const updated = { ...visits, [opportunity.id]: entry };
  try {
    writeFileSync(visitsFile + ".tmp", JSON.stringify(updated), { mode: 0o600 });
    renameSync(visitsFile + ".tmp", visitsFile);
    visits = updated;
    opportunity.visit = entry;
  } catch (error) {
    console.error("Could not save application destination.", error.code);
    sendToolbarState({ error: "YourMove could not save this application’s return destination." });
  }
}

function returnDestination(opportunity, rawURL) {
  if (typeof rawURL !== "string") return null;
  const address = safeWebURL(rawURL);
  if (!address) return null;
  if (address === opportunity.url) return address;
  const candidate = new URL(address);
  // Automatic returns use a stable address on the posting's origin. Login
  // redirects and transient query/fragment state stay in ordinary browsing.
  if (candidate.origin !== new URL(opportunity.url).origin ||
      candidate.search || candidate.hash ||
      /(?:^|[\/_-])(?:auth|oauth2?|sso|saml|signin|sign-in|login|logout|callback|verify)(?:$|[\/_-])/i.test(candidate.pathname)) return null;
  return candidate.href;
}

function keepDraft() {
  if (!draftDirty) return false;
  sendToolbarState({ error: draftNotice });
  return true;
}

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
  if (extra.error !== undefined && toolbarNotice !== extra.error) {
    toolbarNotice = extra.error;
    layout();
  }
  const location = browserVisible && activeOpportunity && !employerViewAttached
    ? activeOpportunity.destination : employerView?.webContents.getURL() || "";
  const state = {
    url: location,
    canGoBack: Boolean(employerViewAttached && employerView?.webContents.navigationHistory.canGoBack()),
    canGoForward: Boolean(employerViewAttached && employerView?.webContents.navigationHistory.canGoForward()),
    browserVisible,
    addressOpen,
    currentSection,
    employerViewAttached,
    railCompact: railCollapsed || browserVisible,
    companionVisible,
    opportunityTitle: activeOpportunity?.title || "",
    appearance,
    error: toolbarNotice,
    workspaceUnavailable: Boolean(workspaceFailure),
    workspaceMessage: workspaceFailure?.message || "",
    workspaceRetryLabel: workspaceFailure?.rendererGone
      ? draftDirty ? "Reload anyway" : "Reload workspace"
      : "Retry",
    workspaceRetrying: workspaceFailure?.retrying === true,
    ...extra,
  };
  toolbarView.webContents.send("toolbar:state", state);
  if (railView && !railView.webContents.isDestroyed()) railView.webContents.send("toolbar:state", state);
  if (railHint && (railCollapsed || browserVisible)) showRailHint();
}

function hideRailHint() {
  railHint = null;
  railHintView?.setVisible(false);
}

function showRailHint() {
  if (!railHint || !mainWindow || mainWindow.isDestroyed() || railHintView.webContents.isLoading()) return;
  const height = 34;
  const { height: availableHeight } = mainWindow.getContentBounds();
  const y = Math.max(0, Math.min(Math.round(railHint.center - height / 2), availableHeight - height));
  railHintView.setBounds({ x: compactRailWidth + 4, y, width: 152, height });
  railHintView.webContents.send("rail:hint", { label: railHint.label, appearance });
  mainWindow.contentView.addChildView(railHintView);
  railHintView.setVisible(true);
}

function layout() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = mainWindow.getContentBounds();
  const railWidth = railCollapsed || browserVisible ? compactRailWidth : expandedRailWidth;
  if (railWidth === expandedRailWidth) hideRailHint();
  const workWidth = width - railWidth;
  const deskWidth = companionVisible ? Math.min(sidebarWidth, Math.max(320, Math.round(workWidth * .32))) : 0;
  const top = toolbarHeight + (browserVisible || addressOpen ? browserControlsHeight : 0) +
    (toolbarNotice || workspaceFailure ? toolbarNoticeHeight : 0);
  railView.setBounds({ x: 0, y: 0, width: railWidth, height });
  toolbarView.setVisible(top > 0);
  toolbarView.setBounds({ x: railWidth, y: 0, width: workWidth, height: Math.max(1, top) });
  appView.setVisible(!workspaceFailure && (!employerViewAttached || companionVisible));
  appView.setBounds({
    x: railWidth,
    y: top,
    width: employerViewAttached ? deskWidth : workWidth,
    height: Math.max(100, height - top),
  });
  if (employerViewAttached) {
    employerView.setBounds({
      x: railWidth + deskWidth,
      y: top,
      width: workWidth - deskWidth,
      height: Math.max(100, height - top),
    });
  }

}

function trustedWorkspaceURL(raw) {
  if (typeof raw !== "string" || !backendURL) return null;
  try {
    const url = new URL(raw);
    return url.origin === backendURL && url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function workspaceRetryURL(raw) {
  return trustedWorkspaceURL(raw) || trustedWorkspaceURL(workspaceNavigationTarget) ||
    trustedWorkspaceURL(lastWorkspaceURL) || `${backendURL}/jobs`;
}

function reportWorkspaceFailure(message, options = {}) {
  const previous = workspaceFailure;
  workspaceFailure = {
    message,
    retryURL: workspaceRetryURL(options.url),
    rendererGone: options.rendererGone === true,
    retrying: false,
    lostDraft: previous?.lostDraft === true,
  };
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
  layout();
  sendToolbarState();
}

function loadTrustedWorkspace(raw, options = {}) {
  const contents = appView?.webContents;
  const isCurrent = () => contents && contents === appView?.webContents && !contents.isDestroyed();
  if (!isCurrent()) return Promise.resolve(false);
  const target = trustedWorkspaceURL(raw);
  if (!target) {
    reportWorkspaceFailure("YourMove could not open this workspace destination.");
    return Promise.resolve(false);
  }
  if (!options.retry && !workspaceFailure && target === workspaceNavigationTarget && contents.isLoadingMainFrame()) {
    return Promise.resolve(true);
  }

  const request = ++workspaceLoadRequest;
  workspaceNavigationTarget = target;
  if (options.retry && workspaceFailure) {
    workspaceFailure = { ...workspaceFailure, retryURL: target, retrying: true };
  } else {
    workspaceFailure = null;
  }
  layout();
  sendToolbarState({ error: "" });

  return Promise.resolve().then(async () => {
    if (!isCurrent()) return false;
    await contents.loadURL(target);
    return Boolean(isCurrent());
  }).catch((error) => {
    if (!isCurrent() || request !== workspaceLoadRequest) return false;
    const cancelled = error?.code === "ERR_ABORTED" || /\(-3\)/.test(error?.message || "");
    const alreadyLoaded = trustedWorkspaceURL(contents.getURL()) === target &&
      !contents.isLoadingMainFrame() && !workspaceFailure;
    const failureAlreadyReported = workspaceFailure?.retryURL === target && !workspaceFailure.retrying;
    if (!cancelled && !alreadyLoaded && !failureAlreadyReported) {
      reportWorkspaceFailure("YourMove could not load this section.", { url: target });
      console.error("YourMove workspace navigation failed.", error.message);
    }
    return false;
  });
}

// The main document can finish loading even when its React entry module
// fails. Give the initial React commit time to mount before clearing recovery.
async function finishTrustedWorkspace(contents) {
  const target = trustedWorkspaceURL(contents.getURL());
  if (!target) return;

  const frame = contents.mainFrame;
  const request = workspaceLoadRequest;
  const failure = workspaceFailure;
  void contents.insertCSS(desktopShellCSS).catch(() => {});

  const rendered = await frame.executeJavaScript(`(() => {
    const root = document.getElementById("root");
    if (!root) return Boolean(document.querySelector("#main-content .page-heading, #main-content h1"));
    if (root.firstElementChild) return true;
    return new Promise((resolve) => {
      const finish = (mounted) => {
        observer.disconnect();
        clearTimeout(timer);
        resolve(mounted);
      };
      const observer = new MutationObserver(() => {
        if (root.firstElementChild) finish(true);
      });
      observer.observe(root, { childList: true });
      const timer = setTimeout(() => finish(Boolean(root.firstElementChild)), 1500);
    });
  })()`).catch(() => null);

  // A late probe must never commit over a newer route or renderer failure.
  if (contents !== appView?.webContents || contents.isDestroyed() ||
      contents.mainFrame !== frame || workspaceLoadRequest !== request ||
      contents.getURL() !== target || workspaceFailure !== failure) return;

  if (rendered === false) {
    reportWorkspaceFailure("YourMove loaded this section but could not display it. Try again.", { url: target });
    console.error("YourMove workspace React entry did not render.");
    return;
  }
  if (rendered !== true) return;

  lastWorkspaceURL = target;
  workspaceNavigationTarget = target;
  workspaceFailure = null;
  if (failure?.lostDraft) toolbarNotice = "Workspace reloaded. Unsaved draft changes could not be recovered.";
  layout();
  sendToolbarState();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
}

function retryWorkspace() {
  if (!workspaceFailure || workspaceFailure.retrying) return;
  if (draftDirty && !workspaceFailure.rendererGone) {
    workspaceFailure = {
      ...workspaceFailure,
      message: "Save or discard your draft before retrying this section.",
    };
    sendToolbarState();
    return;
  }
  const target = workspaceRetryURL(workspaceFailure.retryURL);
  if (draftDirty && workspaceFailure.rendererGone) {
    workspaceFailure = { ...workspaceFailure, lostDraft: true };
    draftDirty = false;
  }
  void loadTrustedWorkspace(target, { retry: true });
}

function setBrowserVisible(visible) {
  if (!visible) companionVisible = true;
  const shouldAttach = visible && (!activeOpportunity || activeOpportunity.opened === true);
  if (mainWindow && employerView && shouldAttach !== employerViewAttached) {
    if (shouldAttach) mainWindow.contentView.addChildView(employerView);
    else mainWindow.contentView.removeChildView(employerView);
    employerViewAttached = shouldAttach;
    navigationEpoch++;
  }
  if (visible !== browserVisible) navigationEpoch++;
  browserVisible = visible;
  addressOpen = false;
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
  let failureCode = "cdp_command_failed";
  let trace = {
    attached: false, routeMatch: false, viewLive: false, pageLoading: false,
    opportunityMatch: false, postingMatch: false, tokenMatch: "na", epochUnchanged: "na",
  };
  try {
    const view = employerView?.webContents;
    const desk = appView?.webContents;
    const route = desk && !desk.isDestroyed() && !desk.isLoadingMainFrame() &&
      new URL(desk.getURL() || backendURL);
    trace = {
      attached: Boolean(employerViewAttached),
      routeMatch: Boolean(route && route.pathname === "/workspace-companion" && route.searchParams.get("job") === String(jobID)),
      viewLive: Boolean(view && !view.isDestroyed()),
      pageLoading: Boolean(view && !view.isDestroyed() && view.isLoadingMainFrame()),
      opportunityMatch: jobID === activeOpportunity?.id,
      postingMatch: posting === activeOpportunity?.savedURL,
      tokenMatch: "na",
      epochUnchanged: "na",
    };
    if (!trace.attached || !trace.routeMatch || !trace.viewLive || trace.pageLoading ||
        !trace.opportunityMatch || !trace.postingMatch) {
      failureCode = "embedded_context_unavailable";
      throw new Error("Open the associated employer page before using browser actions.");
    }
    const url = view.getURL();
    const currentToken = `${view.id}:${navigationEpoch}`;
    if (method === "target") {
      reply = { id, result: { url, token: currentToken } };
    } else {
      trace.tokenMatch = token === currentToken;
      if (!trace.tokenMatch) {
        failureCode = "stale_browser_token";
        throw new Error("The employer page changed or the browser command is unavailable.");
      }
      if (!allowedCDP.has(method)) {
        failureCode = "cdp_method_disallowed";
        throw new Error("The employer page changed or the browser command is unavailable.");
      }
      if (!view.debugger.isAttached()) view.debugger.attach("1.3");
      const result = await view.debugger.sendCommand(method, params ?? {});
      trace.epochUnchanged = currentToken === `${view.id}:${navigationEpoch}` && view.getURL() === url;
      if (!trace.epochUnchanged) {
        failureCode = "navigation_during_command";
        throw new Error("The employer page changed during the browser command.");
      }
      reply = { id, result };
    }
  } catch (error) {
    console.error(`[yourmove] embedded CDP failure: method=${method} reason=${failureCode} attached=${trace.attached} route_match=${trace.routeMatch} view_live=${trace.viewLive} page_loading=${trace.pageLoading} opportunity_match=${trace.opportunityMatch} posting_match=${trace.postingMatch} token_match=${trace.tokenMatch} epoch_unchanged=${trace.epochUnchanged}`);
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
  employerRequest = null;
  if (prior && !employerView.webContents.isDestroyed()) employerView.webContents.stop();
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
  if (url.pathname === "/workspace-companion") {
    currentSection = url.searchParams.has("job") ? "fielddesk" : "";
    sendToolbarState();
    return;
  }
  currentSection = Object.keys(shellRoutes).find((key) =>
    url.pathname === shellRoutes[key] || url.pathname.startsWith(shellRoutes[key] + "/")) || "";
  const match = url.pathname.match(/^\/jobs\/(\d+)\/?$/);
  const initialView = url.searchParams.has("posting") ? "posting" : url.searchParams.has("preparation") ? "preparation" : "";
  const request = ++opportunityRequest;
  setBrowserVisible(false);
  // A local section suspends the visible browser target. The same opportunity
  // can reclaim its live document after its saved posting has been rechecked.
  if (!match) return;

  const next = await fetchOpportunity(match[1]).catch(() => null);
  if (request !== opportunityRequest) return;
  if (!next) {
    if (activeOpportunity?.id === Number(match[1])) await releaseOpportunity();
    if (request === opportunityRequest) sendToolbarState({ error: "Could not load the saved opportunity destination." });
    return;
  }
  if (!url.searchParams.has("posting") && activeOpportunity?.id === next.id &&
      activeOpportunity.savedURL === next.savedURL) {
    activeOpportunity.title = next.title;
    if (!url.hash || initialView === "preparation") openCompanion(initialView);
    return;
  }
  await releaseOpportunity();
  if (request !== opportunityRequest) return;
  const previous = visits[next.id];
  let resumeURL;
  if (!url.searchParams.has("posting")) {
    if (previous?.posting === next.savedURL) resumeURL = returnDestination(next, previous.destination);
    if (!resumeURL) {
      const continuation = await backendFetch(`/api/jobs/${next.id}/continuation`)
        .then((response) => response.ok ? response.json() : null)
        .catch(() => null);
      if (request !== opportunityRequest) return;
      resumeURL = returnDestination(next, continuation?.savedBrowser?.url);
    }
  }
  next.destination = resumeURL || next.url;
  activeOpportunity = next;
  recordApplicationVisit(next, next.destination);
  sendToolbarState({ error: "" });
  if (!url.hash || initialView === "preparation") openCompanion(initialView);
}

function openCompanion(initialView = "") {
  const current = activeOpportunity?.url || safeWebURL(employerView.webContents.getURL());
  if (!current) return;
  const visibleDesk = new URL(appView.webContents.getURL() || backendURL);
  if (!activeOpportunity && visibleDesk.pathname === "/workspace-companion" &&
      !visibleDesk.searchParams.has("job") && visibleDesk.searchParams.get("current") === current) return;
  const params = new URLSearchParams({ current });
  if (activeOpportunity) {
    if (visibleDesk.pathname === "/workspace-companion" &&
        visibleDesk.searchParams.get("job") === String(activeOpportunity.id)) return;
    params.set("job", String(activeOpportunity.id));
    if (initialView) params.set("view", initialView);
  }
  if (keepDraft()) return;
  void loadTrustedWorkspace(`${backendURL}/workspace-companion?${params}`);
}

async function showAssociatedEmployer(opportunity, destination = opportunity.destination) {
  if (activeOpportunity !== opportunity) return false;
  setBrowserVisible(true);
  if (opportunity.opening) await opportunity.opening;
  if (activeOpportunity !== opportunity) return false;
  if (opportunity.opened) return true;

  const view = employerView.webContents;
  opportunity.opening = (async () => {
    try {
      await view.loadURL(destination);
      if (activeOpportunity !== opportunity) return false;
      if (!opportunity.opened) view.navigationHistory.clear();
      opportunity.opened = true;
      if (browserVisible) setBrowserVisible(true);
      return true;
    } catch {
      if (activeOpportunity === opportunity) {
        sendToolbarState({ error: "Could not open the employer page. Try the original posting." });
      }
      return false;
    }
  })();
  const opened = await opportunity.opening;
  opportunity.opening = null;
  return opened;
}

function publishEmployerLocation(url) {
  sendToolbarState({ url });

}

function isOpportunityRoute(address) {
  const url = new URL(address || backendURL);
  return url.origin === backendURL && activeOpportunity && (
    url.pathname === `/jobs/${activeOpportunity.id}` ||
    (url.pathname === "/workspace-companion" && url.searchParams.get("job") === String(activeOpportunity.id))
  );
}

async function navigateEmployer(rawURL, general = false) {
  const target = safeWebURL(String(rawURL || "").trim());
  if (!target) {
    sendToolbarState({ error: "Enter a valid HTTP or HTTPS address." });
    return;
  }
  if (keepDraft()) return;
  if (general) {
    const request = ++opportunityRequest;
    await releaseOpportunity();
    if (request !== opportunityRequest) return;
  }
  if (activeOpportunity) {
    const opening = !activeOpportunity.opened ? showAssociatedEmployer(activeOpportunity, target) : null;
    if (new URL(appView.webContents.getURL()).pathname === "/workspace-companion") {
      appView.webContents.send("fielddesk:show-employer");
    } else {
      openCompanion("employer");
    }
    if (opening) {
      await opening;
      return;
    }
  }
  setBrowserVisible(true);
  sendToolbarState({ error: "" });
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
    backgroundColor: "#f5f4ed",
    show: false,
  });

  railView = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Draw labels outside the compact rail without covering its icons.
  railHintView = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  railHintView.setBackgroundColor("#00000000");
  railHintView.setVisible(false);
  railHintView.webContents.on("did-finish-load", showRailHint);
  railView.webContents.on("blur", hideRailHint);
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
    webPreferences: {
      preload: path.join(__dirname, "fielddesk-preload.cjs"),
      session: trustedSession, contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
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

  mainWindow.contentView.addChildView(railView);
  mainWindow.contentView.addChildView(toolbarView);
  mainWindow.contentView.addChildView(appView);
  layout();

  railView.webContents.loadFile(path.join(__dirname, "rail.html"));
  railHintView.webContents.loadFile(path.join(__dirname, "rail-hint.html"));
  toolbarView.webContents.loadFile(path.join(__dirname, "toolbar.html"));
  employerSession.webRequest.onBeforeRequest((details, callback) => {
    const cancel = new URL(details.url).origin === backendURL;
    if (!cancel && details.resourceType === "mainFrame" && details.webContentsId === employerView.webContents.id) {
      employerRequest = { url: details.url, method: details.method, opportunity: activeOpportunity };
    }
    callback({ cancel });
  });
  employerView.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame) return;
    navigationEpoch++;
    if (toolbarNotice && toolbarNotice !== draftNotice) sendToolbarState({ error: "" });
  });
  employerView.webContents.on("did-navigate", (_event, url, status) => {
    publishEmployerLocation(url);
    if (!browserVisible || !activeOpportunity || status < 200 || status >= 300 ||
        employerRequest?.opportunity !== activeOpportunity || employerRequest.method !== "GET" ||
        employerRequest.url !== url) return;
    const destination = returnDestination(activeOpportunity, url);
    if (destination) recordApplicationVisit(activeOpportunity, destination);
  });
  employerView.webContents.on("did-stop-loading", () => {
    if (!activeOpportunity && browserVisible) openCompanion();
  });
  employerView.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) {
      navigationEpoch++;
      publishEmployerLocation(url);
      if (!activeOpportunity && browserVisible) openCompanion();
    }
  });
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

  appView.webContents.on("did-navigate", (_event, url) => {
    draftDirty = false;
    const target = trustedWorkspaceURL(url);
    if (target) workspaceNavigationTarget = target;
    layout();
    void openOpportunityFromAppURL(url);
  });
  appView.webContents.on("did-navigate-in-page", (_event, url) => { void openOpportunityFromAppURL(url); });
  appView.webContents.on("did-start-navigation", (_event, url, _inPlace, isMainFrame) => {
    if (!isMainFrame) return;
    const target = trustedWorkspaceURL(url);
    if (target) {
      if (target !== workspaceNavigationTarget) workspaceLoadRequest++;
      workspaceNavigationTarget = target;
    }
  });
  appView.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    const failedTarget = trustedWorkspaceURL(url);
    if (failedTarget && workspaceNavigationTarget && failedTarget !== workspaceNavigationTarget) return;
    reportWorkspaceFailure("YourMove could not load this section.", { url });
    console.error("YourMove workspace load failed.", code, description);
  });
  const trustedContents = appView.webContents;
  trustedContents.on("did-finish-load", () => { void finishTrustedWorkspace(trustedContents); });
  appView.webContents.on("render-process-gone", (_event, details) => {
    const message = draftDirty
      ? "YourMove stopped unexpectedly. Reloading may lose an unsaved draft."
      : "YourMove stopped unexpectedly. Reload to continue.";
    reportWorkspaceFailure(message, {
      url: trustedWorkspaceURL(workspaceNavigationTarget) || trustedWorkspaceURL(appView.webContents.getURL()),
      rendererGone: true,
    });
    console.error("YourMove workspace renderer stopped.", details.reason, details.exitCode);
  });
  appView.webContents.setWindowOpenHandler(({ url }) => {
    if (trustedWorkspaceURL(url)) {
      if (!keepDraft()) void loadTrustedWorkspace(url);
      return { action: "deny" };
    }
    const target = safeWebURL(url);
    if (target) void navigateEmployer(target, !browserVisible && !isOpportunityRoute(appView.webContents.getURL()));
    return { action: "deny" };
  });
  appView.webContents.on("will-prevent-unload", keepDraft);
  appView.webContents.on("will-navigate", (event, url) => {
    if (keepDraft()) {
      event.preventDefault();
      return;
    }
    if (!url.startsWith(`${backendURL}/`)) {
      event.preventDefault();
      const target = safeWebURL(url);
      if (target) void navigateEmployer(target, !browserVisible && !isOpportunityRoute(appView.webContents.getURL()));
    } else {
      const target = trustedWorkspaceURL(url);
      if (target) workspaceNavigationTarget = target;
    }
  });
  appView.webContents.on("will-redirect", (event) => {
    const target = trustedWorkspaceURL(event.url);
    if (!target) event.preventDefault();
    else workspaceNavigationTarget = target;
  });
  mainWindow.on("resize", () => {
    hideRailHint();
    layout();
  });
  mainWindow.on("blur", hideRailHint);
  mainWindow.on("close", (event) => {
    if (keepDraft()) event.preventDefault();
  });
  mainWindow.on("closed", () => {
    opportunityRequest++;
    void releaseOpportunity();
    railHint = null;
    for (const view of [appView, toolbarView, railView, railHintView, employerView]) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    employerViewAttached = browserVisible = false;
    mainWindow = null;
    toolbarNotice = "";
    workspaceFailure = null;
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  void loadTrustedWorkspace(`${backendURL}/jobs`);
}

ipcMain.on("toolbar:command", (event, command, value) => {
  if (event.sender === railHintView?.webContents && command === "rail-hint" && value === null) {
    hideRailHint();
    return;
  }
  if (event.sender !== toolbarView?.webContents && event.sender !== railView?.webContents) return;
  switch (command) {
    case "rail-hint":
      if (event.sender !== railView?.webContents) break;
      if (value === null) hideRailHint();
      else if ((railCollapsed || browserVisible) && typeof value?.label === "string" &&
          value.label.length <= 32 && Number.isFinite(value.center)) {
        railHint = value;
        showRailHint();
      }
      break;
    case "rail-toggle":
      hideRailHint();
      railCollapsed = !railCollapsed;
      layout();
      sendToolbarState();
      break;
    case "navigate": void navigateEmployer(value, !browserVisible); break;
    case "discovery":
      if (value === "indeed") void navigateEmployer("https://www.indeed.com/", true);
      if (value === "linkedin") void navigateEmployer("https://www.linkedin.com/", true);
      break;
    case "address":
      if (browserVisible && event.sender === railView?.webContents) {
        toolbarView.webContents.send("toolbar:focus-address");
        break;
      }
      addressOpen = value === true && !browserVisible;
      layout();
      sendToolbarState({ error: "" });
      break;
    case "back": if (employerViewAttached && employerView.webContents.navigationHistory.canGoBack()) employerView.webContents.navigationHistory.goBack(); break;
    case "forward": if (employerViewAttached && employerView.webContents.navigationHistory.canGoForward()) employerView.webContents.navigationHistory.goForward(); break;
    case "reload": if (employerViewAttached) employerView.webContents.reload(); break;
    case "section": {
      if (!Object.hasOwn(shellRoutes, value)) break;
      if (workspaceFailure?.rendererGone && draftDirty) {
        sendToolbarState();
        break;
      }
      if (keepDraft()) break;
      opportunityRequest++;
      setBrowserVisible(false);
      sendToolbarState({ error: "" });
      void loadTrustedWorkspace(`${backendURL}${shellRoutes[value]}`);
      break;
    }
    case "retry-workspace":
      retryWorkspace();
      break;
    case "companion":
      if (employerViewAttached) {
        companionVisible = !companionVisible;
        layout();
        sendToolbarState();
      }
      break;
    default: break;
  }
});

function isFielddeskSender(event) {
  return event.sender === appView?.webContents && event.senderFrame?.parent === null &&
    event.senderFrame.url.startsWith(`${backendURL}/`);
}

function isCompanionSender(event) {
  return isFielddeskSender(event) && new URL(event.senderFrame.url).pathname === "/workspace-companion";
}

ipcMain.on("fielddesk:appearance", (event, value) => {
  if (!isFielddeskSender(event)) return;
  appearance = value === "dark" || value === "light" ? value : "";
  sendToolbarState();
});
ipcMain.handle("fielddesk:workspace-view", async (event, mode) => {
  if (!isCompanionSender(event) || !activeOpportunity) return false;
  const url = new URL(event.senderFrame.url);
  if (url.searchParams.get("job") !== String(activeOpportunity.id)) return false;
  if (keepDraft()) return false;
  if (mode === "preparation") {
    setBrowserVisible(false);
    return true;
  }
  if (mode !== "employer" && mode !== "posting") return false;
  return showAssociatedEmployer(activeOpportunity);
});

// This isolated-world reader has no access to preload APIs. Read structured
// posting data, or the text the applicant deliberately selected on the page.
function readPostingPage(useSelection) {
  const limit = 12_000;
  function plain(value) {
    if (typeof value !== "string") return "";
    const withBreaks = value.slice(0, 48_000)
      .replace(/<br\s*\/?\s*>|<\/(?:p|li|h[1-6]|div|section)>/gi, "\n");
    // The template is inert, including any resource elements in the description.
    const template = document.createElement("template");
    template.innerHTML = withBreaks;
    return template.content.textContent.trim().slice(0, limit);
  }

  let posting;
  for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 12)) {
    if (script.textContent.length > 262_144) continue;
    try {
      const value = JSON.parse(script.textContent);
      const candidates = Array.isArray(value) ? value : [value];
      const postings = candidates.slice(0, 24).flatMap((item) => [
        item, ...(Array.isArray(item?.["@graph"]) ? item["@graph"].slice(0, 24) : []),
      ]).filter((item) => [item?.["@type"]].flat().includes("JobPosting"));
      for (const item of postings) {
        if (!posting) posting = item;
        else if (item.title !== posting.title || item.description !== posting.description) {
          posting = false;
          break;
        }
      }
      if (posting === false) break;
    } catch {
      // Malformed publisher metadata can coexist with a valid entry.
    }
  }

  const title = (typeof posting?.title === "string" ? plain(posting.title) : document.title).slice(0, 200);
  if (useSelection) {
    const selection = window.getSelection();
    const parent = selection?.anchorNode?.parentElement;
    const end = selection?.focusNode?.parentElement;
    if (!parent || !end || parent.closest("form, [contenteditable]") || end.closest("form, [contenteditable]")) return null;
    const description = selection.toString().trim().slice(0, limit);
    return description ? { title, description } : null;
  }
  if (!posting) return null;
  const sections = [
    ["Responsibilities", posting.responsibilities],
    ["Qualifications", posting.qualifications],
    ["Skills", posting.skills],
    ["Experience requirements", posting.experienceRequirements],
  ];
  const description = [
    ...sections.flatMap(([heading, value]) => {
      const text = plain(value);
      return text ? [heading, text] : [];
    }),
    "Posting description",
    plain(posting.description),
  ].join("\n").slice(0, limit).trim();
  const organization = posting.hiringOrganization;
  const company = plain(typeof organization === "string" ? organization : organization?.name).slice(0, 200);
  return { title, company, description: description === "Posting description" ? "" : description };
}

ipcMain.handle("fielddesk:read-posting", async (event, selection) => {
  if (!isCompanionSender(event) || !employerViewAttached) return null;
  const view = employerView.webContents;
  const expected = new URL(event.senderFrame.url).searchParams.get("current");
  if (!expected || view.isLoadingMainFrame()) return null;
  const address = safeWebURL(view.getURL());
  if (!address || address.split("#")[0] !== expected.split("#")[0]) return null;
  const epoch = navigationEpoch;
  const context = await backendFetch(`/api/opportunities/posting-context?${new URLSearchParams({ url: address })}`)
    .then((response) => response.ok ? response.json() : null)
    .catch(() => null);
  if (!context || context.marketplace || navigationEpoch !== epoch ||
      view.isDestroyed() || view.getURL() !== address) return null;
  const result = await view.executeJavaScriptInIsolatedWorld(1001, [{
    code: `(${readPostingPage.toString()})(${selection === true})`,
  }]).catch(() => null);
  return navigationEpoch === epoch && view.getURL() === address ? result : null;
});

// Workable writing prompts are observed as labels only. The existing manual
// question workflow stores them and gives them no browser transfer authority.
function readWorkableWritingPrompts() {
  return [...document.querySelectorAll("form textarea")].flatMap((field) => {
    if (field.disabled || field.readOnly || !field.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return [];
    const label = [...field.labels].map((node) => node.innerText.trim()).filter(Boolean).join(" ");
    return label && label.length <= 500 ? [{
      label,
      required: field.required || field.getAttribute("aria-required") === "true",
      maxLength: field.maxLength > 0 ? field.maxLength : null,
    }] : [];
  }).slice(0, 40);
}

ipcMain.handle("fielddesk:read-workable-prompts", async (event) => {
  if (!isCompanionSender(event) || !employerViewAttached || !activeOpportunity) return null;
  const opportunity = activeOpportunity;
  const job = new URL(event.senderFrame.url).searchParams.get("job");
  const posting = new URL(opportunity.url);
  const view = employerView.webContents;
  const current = new URL(view.getURL());
  const path = posting.pathname.replace(/\/$/, "");
  if (job !== String(opportunity.id) || posting.origin !== "https://apply.workable.com" ||
      !/^\/[a-z0-9-]+\/j\/[a-z0-9]+$/i.test(path) ||
      current.origin !== posting.origin || current.pathname.replace(/\/$/, "") !== path + "/apply" ||
      view.isLoadingMainFrame()) return null;
  const epoch = navigationEpoch;
  const result = await view.executeJavaScriptInIsolatedWorld(1001, [{
    code: `(${readWorkableWritingPrompts.toString()})()`,
  }]).catch(() => null);
  return employerViewAttached && activeOpportunity === opportunity && navigationEpoch === epoch &&
    view.getURL() === current.href ? result : null;
});

ipcMain.on("fielddesk:draft-dirty", (event, dirty) => {
  if (!isFielddeskSender(event)) return;
  draftDirty = dirty === true;
  if (!draftDirty && toolbarNotice === draftNotice) {
    sendToolbarState({ error: "" });
    if (!activeOpportunity && browserVisible) openCompanion();
  }
});

ipcMain.handle("fielddesk:recent-applications", (event) => {
  if (!isFielddeskSender(event)) return [];
  return Object.entries(visits)
    .filter(([, visit]) => typeof visit?.posting === "string" && Number.isFinite(visit.visitedAt))
    .sort(([, a], [, b]) => b.visitedAt - a.visitedAt)
    .map(([id, visit]) => ({ id: Number(id), posting: visit.posting }));
});

ipcMain.on("toolbar:ready", (event) => {
  if (event.sender === toolbarView?.webContents || event.sender === railView?.webContents) sendToolbarState();
});

app.whenReady().then(async () => {
  try {
    await startBackend();
    createWindow();
    if (!app.isPackaged && process.env.YOURMOVE_ELECTRON_QUALIFY === "1") {
      const qualification = {
        review: "./fixtures/opportunity-review.cjs",
        marketplace: "./fixtures/marketplace.cjs",
        writing: "./fixtures/reusable-writing.cjs",
        recovery: "./fixtures/trusted-recovery.cjs",
      }[process.env.YOURMOVE_ELECTRON_SCENARIO] ?? "./fixtures/qualify.cjs";
      await require(qualification)({ backendFetch, backendURL, appView, employerView, toolbarView, mainWindow });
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

app.on("will-quit", () => {
  serverStopping = true;
  if (!backend || backend.killed) return;
  backend.kill("SIGTERM");
  const timer = setTimeout(() => backend?.kill("SIGKILL"), 5000);
  timer.unref();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
