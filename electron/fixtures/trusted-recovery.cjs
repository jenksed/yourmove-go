const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");

async function waitFor(check, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

module.exports = async ({ backendFetch, backendURL, appView, employerView, toolbarView }) => {
  const trusted = appView.webContents;
  const employer = employerView.webContents;
  const destination = "http://127.0.0.1:47417/kan17-synthetic-application";
  const answer = "A saved synthetic answer remains available after workspace recovery.";
  const jsonRequest = async (path, body) => {
    const response = await backendFetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    const value = await response.json();
    assert.ok(response.ok && value.ok !== false, JSON.stringify(value));
    return value;
  };
  const desk = (script) => trusted.executeJavaScript(script, true);
  const toolbar = (script) => toolbarView.webContents.executeJavaScript(script);
  const button = (label) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`;
  const clickDesk = async (label) => {
    const selector = button(label);
    await waitFor(() => desk(`Boolean(${selector})`), label);
    await desk(`${selector}.click()`);
  };
  const clickToolbar = async (selector) => {
    await waitFor(() => toolbar(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), selector);
    await toolbar(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  const sectionHeadings = { "/jobs": "Fielddesk", "/resumes": "Documents", "/career-evidence": "Career Evidence" };
  const waitForSection = async (path, label) => waitFor(async () => {
    if (trusted.getURL() !== `${backendURL}${path}` || trusted.isLoadingMainFrame() || !appView.getVisible()) return false;
    return desk(`[...document.querySelectorAll('h1')].some(heading =>
      heading.textContent.trim() === ${JSON.stringify(sectionHeadings[path])} && heading.checkVisibility())`);
  }, label);
  const pauseForNativeCapture = async (stage) => {
    const base = process.env.YOURMOVE_ELECTRON_PAUSE_FOR_CAPTURE;
    if (!base) return;
    const releaseFile = `${base}.${stage}.continue`;
    console.log(`M1_NATIVE_CAPTURE_PAUSE stage=${stage} pid=${process.pid} release=${releaseFile}`);
    while (!existsSync(releaseFile)) await delay(100);
  };

  await waitFor(() => trusted.getURL() === `${backendURL}/jobs` && !trusted.isLoadingMainFrame(), "Fielddesk startup");
  const opportunity = await jsonRequest("/api/opportunities", {
    url: destination,
    title: "Synthetic M1 reliability opportunity",
    company: "Local fixture employer",
    focus: true,
  });
  assert.ok(opportunity.added && opportunity.id > 0);
  const jobPath = `/api/jobs/${opportunity.id}`;
  const created = await jsonRequest(`${jobPath}/manual-questions`, {
    question: "Describe one practical reliability improvement.",
  });
  const question = created.question;
  assert.ok(question?.key && question.revision === 1);
  await jsonRequest(`${jobPath}/manual-questions/${question.key}`, {
    answer,
    revision: question.revision,
  });

  await clickToolbar("#fielddesk");
  await waitForSection("/jobs", "Fielddesk before opening the opportunity");
  const resumeLink = `[...document.querySelectorAll('.fielddesk-resume a')].find(a => a.getAttribute('aria-label') === ${JSON.stringify("Resume Synthetic M1 reliability opportunity")})`;
  const opportunityLink = `document.querySelector('a[href="/jobs/${opportunity.id}"]')`;
  await waitFor(() => desk(`Boolean(${opportunityLink})`), "synthetic opportunity entry");
  await pauseForNativeCapture("fielddesk");
  await desk(`${opportunityLink}.click()`);
  await waitFor(() => trusted.getURL().startsWith(`${backendURL}/workspace-companion?`) && !trusted.isLoadingMainFrame(), "synthetic preparation");
  await waitFor(() => desk(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(answer)}`), "saved application answer");

  trusted.debugger.attach("1.3");
  await desk("document.querySelector('#writing-answer').focus()");
  await trusted.debugger.sendCommand("Input.insertText", { text: "Unsaved synthetic draft" });
  await waitFor(() => desk("document.body.innerText.includes('Unsaved edits')"), "unsaved application draft state");
  await clickToolbar('[data-section="documents"]');
  await waitFor(() => toolbar("document.querySelector('#status-message').textContent.includes('Save or discard')"), "unsaved draft guard");
  assert.ok(trusted.getURL().startsWith(`${backendURL}/workspace-companion?`), "unsaved draft keeps the current preparation open");
  await clickDesk("Discard edits");

  await clickToolbar('[data-section="documents"]');
  await waitForSection("/resumes", "Documents navigation");
  await clickToolbar('[data-section="evidence"]');
  await waitForSection("/career-evidence", "Career Evidence navigation");
  await clickToolbar("#fielddesk");
  await waitForSection("/jobs", "Fielddesk navigation");
  await waitFor(() => desk(`Boolean(${resumeLink})`), "unfinished opportunity entry");
  await desk(`${resumeLink}.click()`);
  await waitFor(() => trusted.getURL().startsWith(`${backendURL}/workspace-companion?`) && !trusted.isLoadingMainFrame(), "resumed preparation");
  await waitFor(() => desk(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(answer)}`), "resumed saved answer");

  await clickDesk("Employer application");
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame(), "synthetic employer form");
  const liveDocument = await employer.executeJavaScript("performance.timeOrigin");
  await employer.executeJavaScript("document.querySelector('#topic').value = 'M1 same-session form text'; document.querySelector('#topic').dispatchEvent(new Event('input', { bubbles: true }))");
  await clickDesk("Preparation");
  assert.equal(employer.getURL(), destination, "preparation keeps the associated employer page in the same window");

  const originalLoadURL = trusted.loadURL.bind(trusted);
  let failNextDocumentsLoad = true;
  trusted.loadURL = (url, ...options) => {
    if (failNextDocumentsLoad && url === `${backendURL}/resumes`) {
      failNextDocumentsLoad = false;
      const error = new Error("M1 qualification injected a trusted workspace load rejection");
      error.code = "ERR_CONNECTION_REFUSED";
      return Promise.reject(error);
    }
    return originalLoadURL(url, ...options);
  };
  await clickToolbar('[data-section="documents"]');
  await waitFor(() => toolbar(
    "!document.querySelector('#status').hidden && !document.querySelector('#workspace-retry').hidden && document.querySelector('#status-message').textContent.includes('could not load')",
  ), "visible trusted load-failure recovery action");
  await pauseForNativeCapture("load-failure");
  assert.equal(appView.getVisible(), false, "a failed target is not shown with stale workspace content");
  assert.equal(toolbarView.getVisible(), true, "the independent toolbar remains available");
  trusted.loadURL = originalLoadURL;
  await clickToolbar("#workspace-retry");
  await waitForSection("/resumes", "successful retry after trusted load failure");
  await waitFor(() => toolbar("document.querySelector('#workspace-retry').hidden"), "cleared load-failure action");
  await pauseForNativeCapture("recovered-documents");

  await clickToolbar("#fielddesk");
  await waitForSection("/jobs", "Fielddesk after load retry");
  await waitFor(() => desk(`Boolean(${resumeLink})`), "opportunity after load retry");
  await desk(`${resumeLink}.click()`);
  await waitFor(() => trusted.getURL().startsWith(`${backendURL}/workspace-companion?`) && !trusted.isLoadingMainFrame(), "preparation after load retry");
  await waitFor(() => desk(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(answer)}`), "saved answer after load retry");

  assert.equal(typeof trusted.forcefullyCrashRenderer, "function");
  trusted.forcefullyCrashRenderer();
  await waitFor(() => toolbar(
    "!document.querySelector('#status').hidden && !document.querySelector('#workspace-retry').hidden && document.querySelector('#status-message').textContent.includes('stopped unexpectedly')",
  ), "visible renderer-termination recovery action");
  await pauseForNativeCapture("renderer-termination");
  assert.equal(appView.getVisible(), false, "terminated workspace content is hidden");
  assert.equal(employerView.webContents.isDestroyed(), false, "trusted renderer termination leaves the separate employer page alive");
  await clickToolbar("#workspace-retry");
  await waitFor(() => trusted.getURL().startsWith(`${backendURL}/workspace-companion?`) && !trusted.isLoadingMainFrame() && appView.getVisible(), "successful renderer reload");
  await waitFor(() => desk(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(answer)}`), "saved preparation after renderer recovery");
  await clickDesk("Employer application");
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame(), "same employer page after renderer recovery");
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "M1 same-session form text");
  assert.equal(await employer.executeJavaScript("performance.timeOrigin"), liveDocument, "same live employer document survives trusted renderer recovery");

  await clickToolbar("#fielddesk");
  await waitForSection("/jobs", "Fielddesk before interrupted navigation");
  if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
  let resolvePausedRequest;
  const pausedRequest = new Promise((resolve) => { resolvePausedRequest = resolve; });
  const onDebuggerMessage = (_event, method, params) => {
    if (method === "Fetch.requestPaused" && params.request.url === `${backendURL}/resumes`) {
      resolvePausedRequest(params);
    }
  };
  trusted.debugger.on("message", onDebuggerMessage);
  await trusted.debugger.sendCommand("Fetch.enable", {
    patterns: [{ urlPattern: `${backendURL}/resumes`, requestStage: "Request" }],
  });
  await clickToolbar('[data-section="documents"]');
  const paused = await Promise.race([
    pausedRequest,
    delay(10000).then(() => { throw new Error("Timed out waiting for paused Documents navigation"); }),
  ]);
  assert.equal(trusted.getURL(), `${backendURL}/jobs`, "the previous committed section remains current before Documents commits");
  assert.equal(trusted.isLoadingMainFrame(), true, "Documents is still in flight when its request is paused");
  await pauseForNativeCapture("documents-navigation-paused");

  trusted.forcefullyCrashRenderer();
  await waitFor(() => toolbar(
    "!document.querySelector('#workspace-retry').hidden && document.querySelector('#status-message').textContent.includes('stopped unexpectedly')",
  ), "renderer termination during Documents navigation");
  await pauseForNativeCapture("documents-navigation-renderer-terminated");
  if (trusted.debugger.isAttached()) {
    await trusted.debugger.sendCommand("Fetch.failRequest", {
      requestId: paused.requestId,
      errorReason: "Aborted",
    }).catch(() => {});
    await trusted.debugger.sendCommand("Fetch.disable").catch(() => {});
  }
  trusted.debugger.removeListener("message", onDebuggerMessage);

  await clickToolbar("#workspace-retry");
  await waitForSection("/resumes", "Documents retry after in-flight renderer termination");
  await waitFor(() => toolbar("document.querySelector('#workspace-retry').hidden"), "cleared retry after in-flight navigation recovery");
  assert.equal(employerView.webContents.isDestroyed(), false, "in-flight recovery preserves the employer WebContents owner");
  assert.equal(await employer.executeJavaScript("performance.timeOrigin"), liveDocument, "in-flight recovery preserves the employer document");
  // The main HTML request succeeds, but the Vite entry module cannot load.
  // The Electron renderer and backend remain alive on the blank destination.
  if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
  let blockedEntry = false;
  const onScriptRequest = (_event, method, params) => {
    if (method !== "Fetch.requestPaused") return;
    blockedEntry = true;
    void trusted.debugger.sendCommand("Fetch.fulfillRequest", { requestId: params.requestId, responseCode: 503 });
  };
  trusted.debugger.on("message", onScriptRequest);
  try {
    await trusted.debugger.sendCommand("Network.setCacheDisabled", { cacheDisabled: true });
    await trusted.debugger.sendCommand("Fetch.enable", {
      patterns: [{ urlPattern: `${backendURL}/app/assets/*.js`, resourceType: "Script" }],
    });
    await clickToolbar("#fielddesk");
    await waitFor(() => blockedEntry && trusted.getURL() === `${backendURL}/jobs` && !trusted.isLoadingMainFrame(),
      "Fielddesk main document loaded with a failed entry module");
    assert.equal(await desk("document.querySelector('#root').childElementCount"), 0,
      "the responsive renderer has a blank React root");
    await waitFor(() => toolbar(
      "!document.querySelector('#workspace-retry').hidden && document.querySelector('#status-message').textContent.includes('could not display')",
    ), "recovery action for a loaded document with a blank React root");
    await pauseForNativeCapture("react-entry-failure");
  } finally {
    trusted.debugger.removeListener("message", onScriptRequest);
    await trusted.debugger.sendCommand("Fetch.disable");
    await trusted.debugger.sendCommand("Network.setCacheDisabled", { cacheDisabled: false });
  }
  await clickToolbar("#workspace-retry");
  await waitForSection("/jobs", "rendered Fielddesk after restoring the entry module");
  await waitFor(() => toolbar("document.querySelector('#workspace-retry').hidden"), "cleared retry after React renders");
  assert.equal(await employer.executeJavaScript("performance.timeOrigin"), liveDocument, "React startup recovery keeps the employer document");
  await pauseForNativeCapture("final");

  console.log("PASS: Documents, Career Evidence and Fielddesk navigation; unsaved draft refusal; injected trusted load rejection and retry; renderer termination after a committed preparation page; renderer termination during a paused Documents request retries the current request; failed React entry module is visible and retry restores Fielddesk; same employer document and synthetic form text remain available after recovery");
};
