const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const captureWindow = require("./window-capture.cjs");

module.exports = async ({ appView, employerView, toolbarView, backendURL, backendFetch }) => {
  const desk = appView.webContents;
  const browser = employerView.webContents;
  const toolbar = toolbarView.webContents;
  const indeed = "https://www.indeed.com/viewjob?jk=fixtureindeed001&from=search";
  const linkedIn = "https://www.linkedin.com/jobs/view/9876543210";
  const application = "https://job-boards.greenhouse.io/synthetic/jobs/9000000000";
  const discovery = "https://www.indeed.com/";
  const html = (body) => new Response("<!doctype html><title>YourMove controlled fixture</title>" + body, {
    headers: { "Content-Type": "text/html" },
  });

  // Only this opt-in qualification session handles HTTPS locally. Unknown
  // URLs fail closed and no page, account, or live employer is contacted.
  browser.session.protocol.handle("https", ({ url }) => {
    if (url === discovery) return html('<h1>Controlled discovery fixture</h1><a id="posting" href="' + indeed + '">Support Engineer</a>');
    if (url === indeed || url === linkedIn) return html('<h1>Controlled marketplace posting</h1><p>Support Engineer at Fixture Labs</p><a id="apply" href="' + application + '">External application</a>');
    if (url === application) return html('<h1>Controlled external ATS</h1><label>Why support engineering? <textarea></textarea></label>');
    return new Response("Outside the fixture", { status: 404 });
  });
  const wait = async (check, label) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await check()) return;
      await delay(100);
    }
    throw new Error("Timed out waiting for " + label);
  };
  const text = (label) => wait(() => desk.executeJavaScript(`document.body.innerText.includes(${JSON.stringify(label)})`), label);
  const click = async (label) => {
    const selector = `[...document.querySelectorAll('button, a')].find(e => e.textContent.trim() === ${JSON.stringify(label)} && e.checkVisibility() && !e.disabled)`;
    await wait(() => desk.executeJavaScript(`Boolean(${selector})`), label);
    await desk.executeJavaScript(`${selector}.click()`, true);
  };
  const enter = async (selector, data) => {
    if (!desk.debugger.isAttached()) desk.debugger.attach("1.3");
    await desk.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await desk.debugger.sendCommand("Input.insertText", { text: data });
  };
  const go = (address) => toolbar.executeJavaScript(`document.querySelector('#address').value = ${JSON.stringify(address)};
    document.querySelector('#address-form').requestSubmit();`, true);
  const save = async (title) => {
    await text("Keep this posting");
    await enter(".posting-retain input", title);
    await enter(".posting-retain label:nth-of-type(2) input", "Fixture Labs");
    await enter(".posting-retain textarea", "Requirements: Linux incident response and SaaS support.");
    await captureWindow(title.startsWith("Indeed") ? "03-keep-indeed-fixture" : "06-keep-linkedin-fixture");
    await click("Add to opportunities");
    await text("Saved for later. Keep browsing or open preparation.");
    await text("Your saved description");
    await text("Fixture incident response");
  };
  const post = async (path, body) => {
    const response = await backendFetch(path, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  const { record } = await post("/api/career/evidence", {});
  await post(`/api/career/evidence/${record.id}/review`, {
    revision: record.revision, confirm_review: "yes",
    title: "Fixture incident response", situation: "Linux service incident",
    actions: "Coordinated Linux incident response for a SaaS support team.",
    outcome: "", outcome_state: "unknown",
    employer_context: "", role_context: "", technologies: "", period: "", source_notes: "",

  });
  const savedAnswer = "I connect incident response with clear customer communication.";
  const assertSavedAnswer = async () => {
    await text("1 local drafts, 0 without a saved draft");
    await wait(async () => {
      const inventory = await (await backendFetch("/api/jobs/1/questions")).json();
      const question = inventory.questions.find((item) => item.label === "Why support engineering?" && item.isManual);
      return inventory.progress.saved === 1 && inventory.progress.open === 0 &&
        question?.value === savedAnswer && question.revision === 2;
    }, "application-only answer persisted with saved preparation status");
  };
  await wait(() => desk.getURL() === backendURL + "/jobs" && !desk.isLoadingMainFrame(), "Fielddesk");
  await toolbar.executeJavaScript("document.querySelector('#browse').click()");
  await wait(() => toolbar.executeJavaScript("document.querySelector('#indeed').checkVisibility()"), "shortcuts");
  await captureWindow("00-pursuit-shortcuts");
  await toolbar.executeJavaScript("document.querySelector('#indeed').click()");
  await text("Browse Indeed");
  assert.equal(await desk.executeJavaScript("Boolean(document.querySelector('.posting-retain'))"), false);
  await browser.executeJavaScript("document.querySelector('#posting').click()", true);
  await save("Indeed Support Engineer");
  await captureWindow("04-review-saved-indeed");
  await toolbar.executeJavaScript("document.querySelector('#back').click()");
  await wait(() => browser.getURL() === discovery && !browser.isLoadingMainFrame(), "return to discovery");
  await go(indeed);
  await text("Already saved in YourMove.");
  await click("Open saved opportunity");
  await click("Employer application");
  await wait(() => browser.getURL() === indeed && !browser.isLoadingMainFrame(), "original marketplace posting");
  await browser.executeJavaScript("document.querySelector('#apply').click()", true);
  await wait(() => browser.getURL() === application && !browser.isLoadingMainFrame(), "external ATS");
  await text("Automatic Capture and Fill are unavailable");
  await captureWindow("05-external-ats-manual");
  await click("Add questions in Preparation");
  await click("Add question manually");
  await enter("#manual-question-text", "Why support engineering?");
  await click("Add question");
  await wait(() => desk.executeJavaScript("Boolean(document.querySelector('#writing-answer'))"), "manual answer editor");
  await enter("#writing-answer", savedAnswer);
  await click("Save for this application only");
  await assertSavedAnswer();
  await toolbar.executeJavaScript("document.querySelector('#fielddesk').click()");
  await click("Resume application");
  await click("Preparation");
  await assertSavedAnswer();
  await click("Employer application");
  await wait(() => browser.getURL() === application && !browser.isLoadingMainFrame(), "same live ATS page");
  await toolbar.executeJavaScript("document.querySelector('#fielddesk').click()");
  await wait(() => desk.getURL() === backendURL + "/jobs", "Fielddesk before new browse");
  await go(linkedIn);
  await save("LinkedIn Support Engineer");
  const { jobs } = await (await backendFetch("/api/opportunities")).json();
  assert.equal(jobs.length, 2);
  assert.ok(jobs.every((job) => job.description.includes("Linux incident response") && job.submissionCount === 0));
  const batch = await post("/api/opportunities/import", {
    urls: [
      "https://ca.indeed.com/viewjob?jk=fixtureindeed001",
      "https://www.indeed.com/viewjob?jk=fixturemissing01",
      "https://job-boards.greenhouse.io/synthetic?error=true",
      "https://www.indeed.com/jobs?q=engineer",
      "https://www.linkedin.com/jobs/view/support-engineer-9876543210?trackingId=x",
    ],
  });
  assert.deepEqual([batch.added, batch.duplicates, batch.invalid], [2, 2, 1]);
  await wait(async () => {
    const { jobs } = await (await backendFetch("/api/opportunities")).json();
    return jobs.some((job) => job.url.includes("fixturemissing01") && job.sourceStatus === "unsupported") &&
      jobs.some((job) => job.url.includes("error=true") && job.sourceStatus === "closed");
  }, "mixed batch metadata results");
  console.log("PASS: controlled marketplace discovery, local notes, duplicate recognition, career review, live external ATS continuity and manual preparation, LinkedIn retention, zero submissions");
};
