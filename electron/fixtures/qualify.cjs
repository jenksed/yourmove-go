const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out waiting for the synthetic workflow");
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
  await trusted.loadURL(`${backendURL}/jobs/${id}#questions`);
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame());
  const input = employer.debugger;
  input.attach("1.3");
  await input.sendCommand("Runtime.evaluate", { expression: "document.querySelector('#topic').focus()" });
  await input.sendCommand("Input.insertText", { text: "Existing applicant text" });
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  const companionURL = `${backendURL}/workspace-companion?job=${id}&current=${encodeURIComponent(destination)}`;
  await trusted.loadURL(companionURL);
  const captureButton = "[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Capture questions')";
  await waitFor(() => trusted.executeJavaScript(`Boolean(${captureButton})`));
  await trusted.executeJavaScript(`${captureButton}.click()`);
  await waitFor(() => trusted.executeJavaScript("document.body.innerText.includes('Questions refreshed from the open application.')"));
  const { questions } = await request(job + "/questions");
  assert.ok(questions.some((q) => q.label === "What project would you like to discuss?"), JSON.stringify(questions));
  await trusted.loadURL(`${backendURL}/jobs/${id}#questions`);
  await waitFor(() => trusted.executeJavaScript("document.body.innerText.includes('What project would you like to discuss?')").catch(() => false));
  for (const [prompt, answer] of [
    ["What project would you like to discuss?", "A synthetic Electron integration project"],
    ["What topic would you like to explore?", "This saved text must not replace the live value"],
  ]) {
    const question = questions.find((item) => item.label === prompt);
    assert.ok(question?.editable, JSON.stringify(question));
    await request(job + "/answers", {
      destination, answer, question_key: question.key, revision: question.revision,
      reusable: false, reusable_revision: question.reusableRevision, early: question.isEarly,
      discovery_source: question.discoverySource, discovery_fingerprint: question.discoveryFingerprint,
      source_question_id: question.sourceQuestionId,
    });
  }
  const resumeBytes = "%PDF-1.4\nSynthetic Electron fixture document\n%%EOF";
  const form = new FormData();
  form.set("resume", new Blob([resumeBytes], { type: "application/pdf" }), "synthetic-electron.pdf");
  const imported = await backendFetch("/api/resumes/import", { method: "POST", body: form });
  assert.ok(imported.ok, await imported.clone().text());
  const resume = await imported.json();
  await request(job + "/resume", { resume_id: resume.id });

  await trusted.loadURL(companionURL);
  await waitFor(() => trusted.executeJavaScript("document.body.innerText.includes('questions need answers')"));
  await waitFor(() => trusted.executeJavaScript("document.body.innerText.includes('synthetic-electron.pdf')"));
  await trusted.executeJavaScript("[...document.querySelectorAll('a')].find(a => a.textContent === 'Review and fill').click()");
  await waitFor(() => trusted.executeJavaScript(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Fill Application' && !b.disabled)`).catch(() => false));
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
    project: "A synthetic Electron integration project", topic: "Existing applicant text",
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
  console.log("PASS: embedded Capture, React companion, authorized Fill, exact résumé bytes, preserved text, foreign destination refusal, zero submissions");
};
