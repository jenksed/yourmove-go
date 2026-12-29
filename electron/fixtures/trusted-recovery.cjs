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
  const destination = "http://127.0.0.1:47417/Scale%20Army%20Careers/fd35fc9f-8658-4394-94b0-beac551ec9ec";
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

  await waitForSection("/jobs", "rendered Fielddesk startup");
  await waitFor(() => desk("document.body.innerText.includes('Save your first opportunity')"), "legitimate empty Fielddesk");
  assert.equal(await toolbar("document.querySelector('#workspace-retry').hidden"), true);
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
  // Hold a real, successful readiness check from the previous document.
  // It must not clear a failure on the next destination when it resolves.
  const framePrototype = Object.getPrototypeOf(trusted.mainFrame);
  const executeFrameScript = framePrototype.executeJavaScript;
  let releasePreviousReadiness;
  framePrototype.executeJavaScript = function (script, ...args) {
    const result = executeFrameScript.call(this, script, ...args);
    if (this.url !== `${backendURL}/jobs` || !script.includes("root.firstElementChild")) return result;
    return result.then((ready) => new Promise((resolve) => {
      assert.equal(ready, true, "the previous Fielddesk document actually mounted");
      releasePreviousReadiness = () => resolve(ready);
    }));
  };
  try {
    await clickToolbar("#fielddesk");
    await waitFor(() => releasePreviousReadiness, "completed readiness for the previous Fielddesk document");
  } finally {
    framePrototype.executeJavaScript = executeFrameScript;
  }

  // Delay the entry module beyond the mount window while the new page is
  // loading. Then fail it with 503 and check the still-responsive HTML.
  if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
  const entryURL = await desk("document.querySelector('script[type=module][src]').src");
  let entryRequest;
  const onScriptRequest = (_event, method, params) => {
    if (method === "Fetch.requestPaused") entryRequest = params.requestId;
  };
  const retryVisible = () => toolbar("!document.querySelector('#workspace-retry').hidden");
  trusted.debugger.on("message", onScriptRequest);
  try {
    await trusted.debugger.sendCommand("Network.setCacheDisabled", { cacheDisabled: true });
    await trusted.debugger.sendCommand("Fetch.enable", {
      patterns: [{ urlPattern: entryURL, resourceType: "Script" }],
    });
    await clickToolbar('[data-section="documents"]');
    await waitFor(() => entryRequest, "delayed Documents entry module");
    await delay(1800);
    assert.equal(await retryVisible(), false, "the mount check does not run while the entry module is loading");
    await trusted.debugger.sendCommand("Fetch.fulfillRequest", { requestId: entryRequest, responseCode: 503 });
    await waitFor(() => trusted.getURL() === `${backendURL}/resumes` && !trusted.isLoadingMainFrame(),
      "Documents main document loaded with a failed entry module");
    assert.equal(await desk("document.querySelector('#root').childElementCount"), 0,
      "the responsive renderer has a blank React root");
    await waitFor(() => toolbar(
      "!document.querySelector('#workspace-retry').hidden && document.querySelector('#status-message').textContent.includes('could not display')",
    ), "recovery action for a loaded document with a blank React root");
    releasePreviousReadiness();
    assert.equal(await retryVisible(), true, "late Fielddesk readiness cannot clear the Documents failure");
    await pauseForNativeCapture("react-entry-failure");

    entryRequest = undefined;
    await clickToolbar("#workspace-retry");
    await waitFor(() => entryRequest, "entry request on retry");
    await trusted.debugger.sendCommand("Fetch.continueRequest", { requestId: entryRequest });
    await waitForSection("/resumes", "rendered Documents after restoring the entry module");
    await waitFor(async () => !await retryVisible(), "cleared retry after React renders");

    entryRequest = undefined;
    await clickToolbar("#fielddesk");
    await waitFor(() => entryRequest, "entry request on an ordinary Fielddesk navigation");
    await delay(1800);
    assert.equal(await retryVisible(), false, "a slow but healthy load has no recovery banner");
    await trusted.debugger.sendCommand("Fetch.continueRequest", { requestId: entryRequest });
    await waitForSection("/jobs", "rendered Fielddesk after a slow successful load");
    assert.equal(await retryVisible(), false, "the healthy destination needs no recovery action");
  } finally {
    trusted.debugger.removeListener("message", onScriptRequest);
    await trusted.debugger.sendCommand("Fetch.disable");
    await trusted.debugger.sendCommand("Network.setCacheDisabled", { cacheDisabled: false });
  }

  let rootlessDocumentRequest;
  const onRootlessDocument = (_event, method, params) => {
    if (method === "Fetch.requestPaused" && params.request.url === `${backendURL}/resumes`) {
      rootlessDocumentRequest = params.requestId;
    }
  };
  trusted.debugger.on("message", onRootlessDocument);
  try {
    await trusted.debugger.sendCommand("Fetch.enable", {
      patterns: [{ urlPattern: `${backendURL}/resumes`, resourceType: "Document" }],
    });
    await clickToolbar('[data-section="documents"]');
    await waitFor(() => rootlessDocumentRequest, "intercepted rootless Documents response");
    await trusted.debugger.sendCommand("Fetch.fulfillRequest", {
      requestId: rootlessDocumentRequest,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/html; charset=utf-8" }],
      body: Buffer.from("<!doctype html><html><body><p>synthetic rootless document</p></body></html>").toString("base64"),
    });
    await waitFor(() => toolbar(
      "!document.querySelector('#workspace-retry').hidden && document.querySelector('#status-message').textContent.includes('could not display')",
    ), "recovery action for a trusted document without a React root or legacy heading");
    assert.equal(await desk("document.getElementById('root')"), null, "the controlled response has no React root");
    await trusted.debugger.sendCommand("Fetch.disable");
  } finally {
    trusted.debugger.removeListener("message", onRootlessDocument);
    await trusted.debugger.sendCommand("Fetch.disable").catch(() => {});
  }
  await clickToolbar("#workspace-retry");
  await waitForSection("/resumes", "Documents retry after rootless trusted document");

  assert.equal(await employer.executeJavaScript("performance.timeOrigin"), liveDocument, "React startup recovery keeps the employer document");
  await pauseForNativeCapture("final");

  console.log("PASS: Documents, Career Evidence and Fielddesk navigation; unsaved draft refusal; injected trusted load rejection and retry; renderer termination after a committed preparation page; renderer termination during a paused Documents request retries the current request; a failed React entry and a trusted document without a root or legacy heading offer retry; empty Fielddesk and slow healthy loads stay usable; stale readiness cannot clear a newer failure; same employer document and synthetic form text remain available after recovery");
};
