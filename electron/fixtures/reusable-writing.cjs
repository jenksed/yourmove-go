const captureWindow = require("./window-capture.cjs");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

module.exports = async ({ backendFetch, backendURL, appView, employerView, toolbarView }) => {
  const employerOrigin = "http://127.0.0.1:47417";
  const sourceURL = employerOrigin + "/Scale%20Army%20Careers/fd35fc9f-8658-4394-94b0-beac551ec9ec";
  const targetURL = employerOrigin + "/opportunity-platform";
  const original = "At the synthetic employer, I coordinated incident response and service recovery during an outage.";
  const reusable = "I coordinated incident response and service recovery by triaging the outage and briefing the on-call team.";
  const adapted = "For this platform role, I would bring experience coordinating incident response and briefing the on-call team.";
  const targetQuestion = "Explain how you coordinated incident response and service recovery.";
  const trusted = appView.webContents;
  const employer = employerView.webContents;
  const evaluate = (script) => trusted.executeJavaScript(script, true).catch((error) => {
    throw new Error(`Synthetic renderer step failed: ${script}`, { cause: error });
  });
  const waitFor = async (check, label) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await check()) return;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const text = (value) => waitFor(() => evaluate(`document.body.innerText.includes(${JSON.stringify(value)})`), value);
  const click = async (label) => {
    const selector = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && b.checkVisibility() && !b.disabled)`;
    await waitFor(() => evaluate(`Boolean(${selector})`), label);
    await evaluate(`${selector}.click()`);
  };
  const type = async (selector, value) => {
    if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
    await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), selector);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select()`);
    await trusted.debugger.sendCommand("Input.insertText", { text: value });
  };
  const request = async (path, body) => {
    const response = await backendFetch(path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.ok(response.ok && result.ok !== false, JSON.stringify(result));
    return result;
  };
  const open = async (job) => {
    await evaluate(`location.href = '/jobs/${job.id}'`);
    await waitFor(() => {
      const url = new URL(trusted.getURL());
      return url.pathname === "/workspace-companion" && url.searchParams.get("job") === String(job.id);
    }, "opportunity preparation desk");
  };
  const getQuestions = async (job) => (await request(`/api/jobs/${job.id}/questions`)).questions;
  const getLibrary = async () => (await request("/api/answer-library")).entries;
  await waitFor(() => trusted.getURL() === backendURL + "/jobs" && !trusted.isLoadingMainFrame(), "Fielddesk");

  if (process.env.YOURMOVE_ELECTRON_RESTART === "1") {
    const { jobs } = await request("/api/opportunities");
    assert.equal(jobs.length, 2);
    const source = jobs.find(job => job.url === sourceURL);
    const target = jobs.find(job => job.url === targetURL);
    assert.ok((await getQuestions(source)).some(q => q.value === original));
    await open(target);
    await click("Review posting");
    await text("Previous writing (1)");
    await click("Preparation");
    await waitFor(() => evaluate(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(adapted)}`), "adapted answer in editor");
    const saved = (await getLibrary())[0];
    const retained = await request(`/answer-library/${saved.id}/content`);
    assert.equal(retained.answer, reusable);
    assert.equal(retained.source_job_title, "Synthetic service operations");
    assert.equal(retained.evidence[0].title, "Incident response evidence");
    assert.equal(retained.evidence[0].status, "reviewed");
    await waitFor(() => evaluate("Boolean(document.querySelector('.desk-references summary'))"), "writing references");
    await evaluate("const references = document.querySelector('#question-references'); if (!references.open) references.querySelector('summary').click()");
    await click("Preview full text");
    await text(reusable);
    console.log("PASS: after Electron restart, related reusable writing, edited text, origin, evidence link, and independently saved answers were intact.");
    return;
  }

  const source = { ...(await request("/api/opportunities", { url: sourceURL, title: "Synthetic service operations" })), url: sourceURL };
  const target = { ...(await request("/api/opportunities", { url: targetURL, title: "Platform Reliability Engineer" })), url: targetURL };
  await open(source);
  await click("Employer application");
  await click("Capture questions");
  await waitFor(() => evaluate("/application fields observed/i.test(document.querySelector('.execution-summary [role=status]')?.textContent ?? '')"), "application field capture");
  assert.ok((await getQuestions(source)).some(q => q.label === "What project would you like to discuss?"));
  await click("Preparation");
  await waitFor(() => evaluate("Boolean(document.querySelector('.question-select-trigger'))"), "question picker");

  await evaluate("document.querySelector('.question-select-trigger').click()");
  const project = "[...document.querySelectorAll('[role=option]')].find(option => option.textContent.includes('What project would you like to discuss?'))";
  await waitFor(() => evaluate(`Boolean(${project})`), "project question");
  await evaluate(`${project}.click()`);
  await type("#writing-answer", original);
  await click("Save for this application only");
  await text("Saved for this application only.");
  assert.deepEqual(await getLibrary(), []);
  const originalAnswer = (await getQuestions(source)).find(q => q.value === original);
  assert.ok(originalAnswer);
  await click("Keep for future applications");
  await waitFor(() => evaluate(`document.querySelector('#reusable-copy-answer')?.value === ${JSON.stringify(original)}`), "original text in the copy");
  await click("Done");

  const firstCopy = (await getLibrary())[0];
  const copyPath = `/answer-library/${firstCopy.id}`;
  assert.deepEqual((await request(copyPath + "/content")).evidence, []);
  // Establish a link through the existing evidence workflow. Keeping writing
  // alone creates no evidence record; the separate review is explicit.
  await backendFetch(copyPath + "/career-evidence", { method: "POST", body: new URLSearchParams() }).catch(() => {});
  const link = (await request(copyPath + "/content")).evidence[0];
  assert.equal(link.status, "draft");
  const { record } = await request(`/api/career/evidence/${link.id}`);
  await request(`/api/career/evidence/${link.id}/review`, {
    revision: record.revision, confirm_review: "yes",
    title: "Incident response evidence", situation: "Synthetic service outage",
    actions: "Coordinated incident response and service recovery.", outcome: "", outcome_state: "unknown",
    employer_context: "", role_context: "", technologies: "", period: "", source_notes: "",
  });
  await backendFetch(copyPath + "/edit", {
    method: "POST", body: new URLSearchParams({
      revision: String(firstCopy.revision), answer: original, alternatives: "Describe your operations work",
    }),
  }).catch(() => {});
  await click("Keep for future applications");
  await text("Incident response evidence");
  await captureWindow("24-reusable-writing");
  await type("#reusable-copy-answer", reusable);
  await toolbarView.webContents.executeJavaScript("document.querySelector('#fielddesk').click()");
  await waitFor(() => toolbarView.webContents.executeJavaScript("document.querySelector('#status').textContent.includes('Save or discard')"), "library draft guard");
  await click("Save reusable copy");
  await text("Reusable copy saved.");
  await click("Done");
  const stale = await backendFetch(copyPath + "/edit", {
    method: "POST", headers: { Accept: "application/json" },
    body: new URLSearchParams({ revision: String(firstCopy.revision), answer: "Stale change" }),
  });
  assert.equal(stale.status, 409);
  assert.equal((await request(copyPath + "/content")).answer, reusable);
  const libraryPage = await (await backendFetch(copyPath)).text();
  assert.ok(libraryPage.includes("Describe your operations work"));
  const stillOriginal = (await getQuestions(source)).find(q => q.key === originalAnswer.key);
  assert.equal(stillOriginal.value, original);
  assert.equal(stillOriginal.revision, originalAnswer.revision);

  await open(target);
  await click("Review posting");
  await text("Previous writing (1)");
  await click("Preparation");
  await waitFor(() => evaluate("Boolean(document.querySelector('.dedicated-preparation #writing'))"), "target preparation");
  await click("Add question manually");
  await type("#manual-question-text", targetQuestion);
  await click("Add question");
  await click("Employer application");
  await waitFor(() => evaluate(`document.querySelector(".companion-question h3")?.textContent === ${JSON.stringify(targetQuestion)}`), "target question beside employer");
  await waitFor(() => !employer.isLoadingMainFrame(), "target employer page");
  const formTime = await employer.executeJavaScript("performance.timeOrigin");
  await evaluate("document.querySelector('.companion-question .question-source summary').click()");
  await text("Synthetic service operations");
  await click("Prepare this question");
  await waitFor(() => evaluate(`document.querySelector(".writing-editor h3")?.textContent === ${JSON.stringify(targetQuestion)} && document.querySelector("#question-references")?.open`), "same question with sources open in Preparation");
  await click("Preview full text");
  await text(reusable);
  await click("Use as starting draft");
  await waitFor(() => evaluate(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(reusable)}`), "selected draft");
  await type("#writing-answer", adapted);
  await click("Save for this application only");
  await waitFor(async () => (await getQuestions(target)).some(q => q.value === adapted), "adapted answer saved");
  await click("Employer application");
  await waitFor(() => !employer.isLoadingMainFrame(), "employer page after Preparation");
  assert.equal(await employer.executeJavaScript("performance.timeOrigin"), formTime, "Preparation should preserve the employer document");
  await click("Preparation");
  assert.equal((await getLibrary()).length, 1);
  assert.equal((await request(copyPath + "/content")).answer, reusable);
  assert.ok((await getQuestions(source)).some(q => q.value === original && q.revision === originalAnswer.revision));

  // A stale request cannot even retain a copy of a different revision.
  const manual = (await getQuestions(target)).find(q => q.label === targetQuestion);
  const manualPath = `/api/jobs/${target.id}/manual-questions/${manual.key}/library`;
  const staleManual = await backendFetch(manualPath, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: manual.revision - 1 }),
  });
  assert.equal(staleManual.status, 409);
  console.log("PASS: saved original answer, deliberately retained and revised a separate copy, preserved linked evidence and phrasing, surfaced the copy in a second posting review and preparation, and saved an independent adaptation.");
};
