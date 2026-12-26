const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

async function waitFor(check, label = "synthetic workflow") {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

module.exports = async ({ backendFetch, backendURL, appView, employerView, toolbarView }) => {
  const destination = "http://127.0.0.1:47417/kan17-synthetic-application";
  const trusted = appView.webContents;
  const employer = employerView.webContents;
  assert.equal((await fetch(backendURL)).status, 403);
  const request = async (path, body) => {
    const response = await backendFetch(path, body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.ok(response.ok && result.ok !== false, JSON.stringify(result));
    return result;
  };
  const { id } = await request("/api/opportunities", { url: destination, title: "Synthetic Electron opportunity", focus: true });
  const job = `/api/jobs/${id}`;
  await trusted.loadURL(`${backendURL}/jobs/${id}`);
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame());
  const input = employer.debugger;
  input.attach("1.3");
  await input.sendCommand("Runtime.evaluate", { expression: "document.querySelector('#topic').focus()" });
  await input.sendCommand("Input.insertText", { text: "Existing applicant text" });
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  await waitFor(() => trusted.getURL().startsWith(`${backendURL}/workspace-companion?`) && !trusted.isLoadingMainFrame(), "automatic desk opening");
  const companionURL = trusted.getURL();
  assert.equal(new URL(companionURL).searchParams.get("job"), String(id));
  const captureButton = "[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Capture questions')";
  await waitFor(() => trusted.executeJavaScript(`Boolean(${captureButton})`));
  await trusted.executeJavaScript(`${captureButton}.click()`);
  await waitFor(() => trusted.executeJavaScript("document.body.innerText.includes('Questions refreshed from the open application.')"));
  const { questions } = await request(job + "/questions");
  assert.ok(questions.some((q) => q.label === "What project would you like to discuss?"), JSON.stringify(questions));
  // Seed one previously saved answer and one reviewed evidence record through
  // their normal Go APIs. The applicant prepares the target answer in the desk.
  const prior = await request("/api/opportunities", {
    url: new URL("/earlier-opportunity", destination).href, title: "Earlier synthetic opportunity",
  });
  const previousPrompt = "Describe a project you would discuss in an interview";
  const savedWriting = "I built a synthetic Electron integration project.";
  const { question: previous } = await request(`/api/jobs/${prior.id}/manual-questions`, { question: previousPrompt });
  await request(`/api/jobs/${prior.id}/manual-questions/${previous.key}`, {
    answer: savedWriting, revision: previous.revision, save_to_library: true,
  });
  const topic = questions.find((item) => item.label === "What topic would you like to explore?");
  await request(job + "/answers", {
    destination, answer: "Preserve the already entered employer value.",
    question_key: topic.key, revision: topic.revision,
    reusable: false, reusable_revision: topic.reusableRevision, early: topic.isEarly,
    discovery_source: topic.discoverySource, discovery_fingerprint: topic.discoveryFingerprint,
    source_question_id: topic.sourceQuestionId,
  });
  const draftEvidence = await request("/api/career/evidence", {});
  await request(`/api/career/evidence/${draftEvidence.record.id}/review`, {
    revision: draftEvidence.record.revision, confirm_review: "yes",
    title: "Synthetic integration evidence", situation: "A browser workflow needed validation.",
    actions: "Checked the result in the embedded Chromium view.",
    outcome: "", outcome_state: "unknown", employer_context: "", role_context: "",
    technologies: "", period: "", source_notes: "",
  });
  const evalDesk = (script) => trusted.executeJavaScript(script, true);
  const button = (label) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`;
  const click = async (label) => {
    const selector = button(label);
    await waitFor(() => evalDesk(`Boolean(${selector})`), label);
    await evalDesk(`${selector}.click()`);
  };
  const prompt = "What project would you like to discuss?";
  const resumeBytes = "%PDF-1.4\nSynthetic Electron fixture document\n%%EOF";
  const form = new FormData();
  form.set("resume", new Blob([resumeBytes], { type: "application/pdf" }), "synthetic-electron.pdf");
  const imported = await backendFetch("/api/resumes/import", { method: "POST", body: form });
  assert.ok(imported.ok, await imported.clone().text());
  const resume = await imported.json();
  await request(job + "/resume", { resume_id: resume.id });

  await trusted.loadURL(companionURL);
  await waitFor(() => evalDesk("document.body.innerText.includes('synthetic-electron.pdf')"), "selected résumé");
  await waitFor(() => evalDesk("Boolean(document.querySelector('#question-select-value'))"), "question picker");
  // Select the employer prompt in the actual question picker.
  await evalDesk("document.querySelector('.question-select-trigger').click()");
  const option = `[...document.querySelectorAll('[role=option]')].find(e => e.textContent.includes(${JSON.stringify(prompt)}))`;
  await waitFor(() => evalDesk(`Boolean(${option})`), "project question option");
  await evalDesk(`${option}.click()`);
  assert.equal(await evalDesk("document.querySelector('#question-select-value').textContent.trim()"), prompt);
  await click("Browse evidence");
  await waitFor(() => evalDesk("document.body.innerText.includes('Synthetic integration evidence')"), "reviewed evidence");
  await evalDesk("[...document.querySelectorAll('.fielddesk-evidence-record summary')].find(e => e.textContent.includes('Synthetic integration evidence')).click()");
  assert.ok(await evalDesk("document.body.innerText.includes('Checked the result in the embedded Chromium view.')"));
  await click("Browse all");
  await waitFor(() => evalDesk("document.querySelector('.library-browse')?.innerText.includes('Describe a project you would discuss in an interview')"), "previous writing");
  await evalDesk("[...document.querySelectorAll('.library-browse button')].find(b => b.textContent === 'Preview full text').click()");
  await click("Use as starting draft");
  await waitFor(() => evalDesk(`document.querySelector('#writing-answer').value === ${JSON.stringify(savedWriting)}`), "reused draft");
  assert.equal(await evalDesk(`Boolean(${button("Review and fill")})`), false);
  assert.equal(await employer.executeJavaScript("document.querySelector('#project').value"), "");
  await click("Save for this application only");
  await waitFor(async () => (await request(job + "/questions")).questions.some(q => q.label === prompt && q.value === savedWriting), "persisted answer");
  await click("Review and fill");
  await waitFor(() => evalDesk(`Boolean(${button("Fill Application")})`), "guarded Fill");
  assert.equal(trusted.getURL(), companionURL);
  const before = await employer.executeJavaScript("({ project: document.querySelector('#project').value, files: document.querySelector('#resume').files.length })");
  assert.deepEqual(before, { project: "", files: 0 });
  await trusted.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Fill Application').click()`);
  await waitFor(() => employer.executeJavaScript("document.querySelector('#project').value && document.querySelector('#resume').files.length"));
  const observed = await employer.executeJavaScript(`(async () => ({
    project: document.querySelector('#project').value,
    topic: document.querySelector('#topic').value,
    extra: document.querySelector('#extra').value,
    bytes: await document.querySelector('#resume').files[0].text(),
    submissions: document.querySelector('#attempts').value,
  }))()`);
  assert.deepEqual(observed, {
    project: savedWriting, topic: "Existing applicant text",
    extra: "", bytes: resumeBytes, submissions: "0",
  });
  await waitFor(async () => {
    const { browser } = await request(job + "/continuation");
    return browser.answer_outcomes?.some((outcome) => outcome.status === "filled") &&
      ["selected", "present"].includes(browser.resume_status);
  });

  await employer.loadURL("data:text/html,<h1>Different destination</h1>");
  const refused = await backendFetch(job + "/browser", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "observe" }),
  });
  assert.equal((await refused.json()).ok, false);
  await toolbarView.webContents.executeJavaScript("document.querySelector('#fielddesk').click()");
  await waitFor(() => trusted.getURL() === `${backendURL}/jobs` && !trusted.isLoadingMainFrame());
  assert.ok(await trusted.executeJavaScript("document.body.innerText.includes('Synthetic Electron opportunity')"));
  console.log("PASS: companion question selection, reviewed evidence, previous writing reuse, save and in-place guarded Fill, exact résumé bytes, preserved text, foreign destination refusal, zero submissions");
};
