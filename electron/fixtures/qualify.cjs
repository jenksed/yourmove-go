const captureWindow = require("./window-capture.cjs");
const assert = require("node:assert/strict");
const { writeFile } = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function waitFor(check, label = "synthetic workflow") {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

module.exports = async ({ backendFetch, backendURL, appView, employerView, toolbarView, mainWindow }) => {
  const destination = "http://127.0.0.1:47417/Scale%20Army%20Careers/fd35fc9f-8658-4394-94b0-beac551ec9ec";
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
  const listEvidence = async () => {
    const response = await backendFetch("/api/career/evidence");
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result.evidence;
  };
  const evalDesk = (script) => trusted.executeJavaScript(script, true);
  const captureRenderer = async (name) => {
    if (!process.env.YOURMOVE_RENDERER_EVIDENCE_DIR) return;
    const image = await trusted.capturePage();
    await writeFile(path.join(process.env.YOURMOVE_RENDERER_EVIDENCE_DIR, `${name}.png`), image.toPNG());
  };
  const fielddesk = async () => {
    await toolbarView.webContents.executeJavaScript("document.querySelector('#fielddesk').click()");
    await waitFor(() => trusted.getURL() === `${backendURL}/jobs` && !trusted.isLoadingMainFrame(), "Fielddesk");
  };
  const resume = async (title, url) => {
    const link = `[...document.querySelectorAll('.fielddesk-resume a')].find(a => a.getAttribute('aria-label') === ${JSON.stringify("Resume " + title)})`;
    await waitFor(() => evalDesk(`Boolean(${link})`), `Resume ${title}`);
    await evalDesk(`${link}.click()`);
    await waitFor(() => trusted.getURL().includes("/workspace-companion?") && !trusted.isLoadingMainFrame(), "resumed desk");
    await click("Employer application");
    await waitFor(() => employer.getURL() === url && !employer.isLoadingMainFrame(), url);
    await click("Preparation");
  };
  const applicationTitle = "Synthetic Electron opportunity";
  const nextStep = new URL("/application-next-step", destination).href;
  const prompt = "What project would you like to discuss?";
  const outstandingPrompt = "What should happen when this control receives focus?";
  const savedWriting = "I led a synthetic product workflow project to reduce context switching while applicants prepared application answers. I mapped the questions, tested a clearer evidence handoff, and checked that saved answers stayed tied to their intended questions.";
  const workingDraft = `${savedWriting} I coordinated the review and verified the result in the controlled application.`;
  const evidenceExcerpt = "For the question 'What project would you like to discuss?', I mapped related application steps, placed project evidence beside the prompt, and verified applicant-entered text stayed unchanged.";
  const adaptedAnswer = `${workingDraft} ${evidenceExcerpt} I adapted this example to the current question by focusing on how the evidence clarified the applicant's next step.`;
  const preservedAnswer = "Preserve the already entered employer value.";
  const evidenceTitle = "Synthetic application workflow project";
  const button = (label) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && b.checkVisibility() && !b.disabled)`;
  const click = async (label) => {
    const selector = button(label);
    await waitFor(() => evalDesk(`Boolean(${selector})`), label);
    await evalDesk(`${selector}.click()`);
  };
  const withoutVisibleEmployerForm = async (check) => {
    const style = await employer.insertCSS("form { display: none !important; }");
    try {
      assert.equal(await employer.executeJavaScript("document.querySelector('form').checkVisibility()"), false);
      await check();
    } finally {
      await employer.removeInsertedCSS(style);
    }
  };
  const captureFromReview = async (pattern, label) => {
    await click("Capture Questions");
    await waitFor(() => evalDesk(`${pattern}.test(document.querySelector('.posting-capture [role=status]')?.textContent ?? '')`), label);
  };
  const type = async (selector, value) => {
    if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
    await waitFor(() => evalDesk(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), selector);
    await evalDesk(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select()`);
    await trusted.debugger.sendCommand("Input.insertText", { text: value });
  };
  await waitFor(() => trusted.getURL() === `${backendURL}/jobs` && !trusted.isLoadingMainFrame(), "Fielddesk startup");
  if (process.env.YOURMOVE_ELECTRON_RESTART === "1") {
    const { jobs } = await request("/api/opportunities");
    assert.equal(jobs.length, 2);
    const original = jobs.find((job) => (job.displayTitle || job.title) === applicationTitle);
    assert.ok(original);
    await resume(applicationTitle, nextStep);
    await captureWindow("12-resumed-preparation");
    assert.equal(await employer.executeJavaScript("document.cookie"), "yourmove_fixture=continued");
    await waitFor(() => evalDesk("document.body.innerText.includes('synthetic-electron.pdf')"), "recovered résumé");
    await waitFor(() => evalDesk("document.body.innerText.includes('3 local drafts, 0 without a saved draft')"), "saved preparation after restart");
    await waitFor(() => evalDesk(`document.querySelector('#writing-answer')?.value === ${JSON.stringify(adaptedAnswer)}`), "saved answer text after restart");
    await click("Employer application");
    await employer.executeJavaScript("document.querySelector('a').click()", true);
    await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame(), "return to form");
    assert.deepEqual(await employer.executeJavaScript("[document.querySelector('#project').value, document.querySelector('#topic').value, document.querySelector('#resume').files.length, document.querySelector('#attempts').value]"), ["", "", 0, "0"]);
    const job = `/api/jobs/${original.id}`;
    const resumedQuestions = (await request(job + "/questions")).questions;
    assert.ok(resumedQuestions.some(q => q.label === prompt && q.value === adaptedAnswer));
    assert.ok(resumedQuestions.some(q => q.label === "What topic would you like to explore?" && q.value === preservedAnswer));
    assert.ok(resumedQuestions.some(q => q.label === "What else should the team know?" && q.value === "Approved synthetic additional answer"));
    assert.ok(resumedQuestions.some(q => q.label === outstandingPrompt && q.value === ""));
    const library = (await request("/api/answer-library")).entries;
    assert.equal(library.length, 1);
    assert.equal((await request(`/answer-library/${library[0].id}/content`)).answer, savedWriting);
    const evidence = await listEvidence();
    assert.ok(evidence.some(record => record.title === evidenceTitle && record.status === "reviewed" && record.actions === evidenceExcerpt));
    console.log("PASS: fresh Electron process resumed the original destination, shared persistent cookie, selected résumé and saved preparation; employer inputs remained empty and submissions stayed at zero");
    return;
  }
  const { id } = await request("/api/opportunities", { url: destination, title: applicationTitle, focus: true });
  const job = `/api/jobs/${id}`;
  await evalDesk(`location.href = "/jobs/${id}"`);
  await waitFor(() => trusted.getURL().includes("/workspace-companion?") && !trusted.isLoadingMainFrame(), "saved opportunity desk");
  await waitFor(() => evalDesk("document.querySelector('.desk-actions button[aria-pressed=true]')?.textContent === 'Review posting'"), "Review posting selected on entry");
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame(), "employer page alongside Review posting");
  await captureWindow("31-review-posting");
  await withoutVisibleEmployerForm(async () => {
    await captureFromReview(/no application fields are visible.*visible Apply/i, "first capture explains reaching the employer form");
    await click("Prepare Answers");
    await waitFor(() => evalDesk(`Boolean(${button("Add question manually")})`), "manual preparation is available from the empty result");
  });
  await click("Employer application");
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame());
  const input = employer.debugger;
  if (!input.isAttached()) input.attach("1.3");
  await input.sendCommand("Runtime.evaluate", { expression: "document.querySelector('#topic').focus()" });
  await input.sendCommand("Input.insertText", { text: "Existing applicant text" });
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  await toolbarView.webContents.executeJavaScript("document.querySelector('#companion').click()");
  await waitFor(() => employerView.getBounds().width === mainWindow.getContentBounds().width - 54, "full-width employer site");
  await captureWindow("04-employer-reading-mode");
  await toolbarView.webContents.executeJavaScript("document.querySelector('#companion').click()");
  await waitFor(() => appView.getBounds().width > 0, "restored companion");
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  await waitFor(() => trusted.getURL().startsWith(`${backendURL}/workspace-companion?`) && !trusted.isLoadingMainFrame(), "automatic desk opening");
  let companionURL = trusted.getURL();
  assert.equal(new URL(companionURL).searchParams.get("job"), String(id));
  const liveDocument = await employer.executeJavaScript("performance.timeOrigin");
  await captureWindow("26-unified-employer");
  await fielddesk();
  await waitFor(() => evalDesk("Boolean(document.querySelector('.fielddesk-resume'))"), "unfinished application");
  await captureWindow("27-unified-fielddesk");
  const hidden = await backendFetch(job + "/browser", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "observe" }),
  });
  assert.equal((await hidden.json()).ok, false, "a retained background page cannot be observed");
  await toolbarView.webContents.executeJavaScript("document.querySelector('#evidence').click()");
  await waitFor(() => trusted.getURL() === backendURL + "/career-evidence" && !trusted.isLoadingMainFrame(), "Career Evidence");
  await captureWindow("28-unified-career-evidence");
  await fielddesk();
  await resume(applicationTitle, destination);
  await captureWindow("29-unified-preparation");
  await click("Employer application");
  assert.equal(await employer.executeJavaScript("performance.timeOrigin"), liveDocument, "same live document after shell navigation");
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  await captureWindow("30-unified-employer-resumed");
  console.log("PASS: primary navigation to Fielddesk and Career Evidence retained the live employer document and form text; hidden observation refused");
  await click("Review posting");
  await withoutVisibleEmployerForm(async () => {
    const before = await request(job + "/questions");
    await captureFromReview(/no application fields are visible.*visible Apply/i, "empty capture guidance");
    await waitFor(() => evalDesk(`Boolean(${button("Prepare Answers")})`), "manual path after empty capture");
    const after = await request(job + "/questions");
    assert.equal(after.inspection.liveId, before.inspection.liveId, "empty capture leaves the previous inspection intact");
    assert.deepEqual(after.live.map(q => q.key), before.live.map(q => q.key));
    await captureWindow("32-empty-capture");
  });
  const stopped = await request(job + "/browser", { action: "stop" });
  assert.equal(stopped.browser.active, false, "form capture starts without a Go browser session");
  await click("Employer application");
  await click("Capture questions");
  await waitFor(() => evalDesk("/application fields observed/i.test(document.querySelector('.execution-summary [role=status]')?.textContent ?? '')"), "capture directly beside the employer form");
  const capturedQuestions = (await request(job + "/questions")).questions;
  assert.ok(capturedQuestions.some((item) => item.label === outstandingPrompt), JSON.stringify(capturedQuestions.map((item) => item.label)));
  await click("Review posting");
  await captureFromReview(/already captured/i, "unchanged form capture guidance");
  assert.equal(await evalDesk("document.querySelector('#writing-answer')?.checkVisibility() ?? false"), false);
  await captureWindow("00-capture-and-readiness");
  await click("Prepare Answers");
  await waitFor(() => evalDesk("Boolean(document.querySelector('#question-select-value'))"), "Preparation opened from Capture");
  await waitFor(() => appView.getBounds().width === mainWindow.getContentBounds().width - 205, "full-width preparation");
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  const { questions } = await request(job + "/questions");
  assert.ok(questions.some((q) => q.label === "What project would you like to discuss?"), JSON.stringify(questions));
  // Seed one previously saved answer and one reviewed evidence record through
  // their normal Go APIs. The applicant prepares the target answer in the desk.
  const prior = await request("/api/opportunities", {
    url: new URL("/earlier-opportunity", destination).href, title: "Earlier synthetic opportunity",
  });
  const previousPrompt = prompt;
  const { question: previous } = await request(`/api/jobs/${prior.id}/manual-questions`, { question: previousPrompt });
  await request(`/api/jobs/${prior.id}/manual-questions/${previous.key}`, {
    answer: savedWriting, revision: previous.revision, save_to_library: true,
  });
  const topic = questions.find((item) => item.label === "What topic would you like to explore?");
  await request(job + "/answers", {
    destination, answer: preservedAnswer,
    question_key: topic.key, revision: topic.revision,
    reusable: false, reusable_revision: topic.reusableRevision, early: topic.isEarly,
    discovery_source: topic.discoverySource, discovery_fingerprint: topic.discoveryFingerprint,
    source_question_id: topic.sourceQuestionId,
  });
  const draftEvidence = await request("/api/career/evidence", {});
  await request(`/api/career/evidence/${draftEvidence.record.id}/review`, {
    revision: draftEvidence.record.revision, confirm_review: "yes",
    title: evidenceTitle,
    situation: "Applicants lost context between an application question and the project evidence that could answer it.",
    actions: evidenceExcerpt,
    outcome: "The synthetic form retained applicant-entered text and recorded zero submission attempts.",
    outcome_state: "recorded", employer_context: "Synthetic employer", role_context: "Product designer",
    technologies: "Electron, Chromium", period: "Synthetic fixture", source_notes: "Reviewed synthetic source snapshot from the controlled application workflow fixture.",
  });
  const resumeBytes = "%PDF-1.4\nSynthetic Electron fixture document\n%%EOF";
  const form = new FormData();
  form.set("resume", new Blob([resumeBytes], { type: "application/pdf" }), "synthetic-electron.pdf");
  const imported = await backendFetch("/api/resumes/import", { method: "POST", body: form });
  assert.ok(imported.ok, await imported.clone().text());
  const importedResume = await imported.json();
  await request(job + "/resume", { resume_id: importedResume.id });

  await evalDesk(`location.href = '/jobs/${id}?preparation'`);
  await waitFor(() => evalDesk("document.querySelector('.desk-actions button[aria-pressed=true]')?.textContent === 'Preparation'"), "direct Preparation entry");
  companionURL = trusted.getURL();
  await waitFor(() => evalDesk("document.body.innerText.includes('synthetic-electron.pdf')"), "selected résumé");
  await waitFor(() => evalDesk("Boolean(document.querySelector('#question-select-value'))"), "question picker");
  await captureWindow("13-preparation-overview");
  await captureRenderer("preparation-overview");
  // Select the employer prompt from whichever navigator is visible.
  const item = `[...document.querySelectorAll('.preparation-question-list button')].find(e => e.textContent.includes(${JSON.stringify(prompt)}) && e.checkVisibility())`;
  if (await evalDesk(`Boolean(${item})`)) {
    await evalDesk(`${item}.click()`);
  } else {
    await evalDesk("document.querySelector('.question-select-trigger').click()");
    const option = `[...document.querySelectorAll('[role=option]')].find(e => e.textContent.includes(${JSON.stringify(prompt)}))`;
    await waitFor(() => evalDesk(`Boolean(${option})`), "project question option");
    await evalDesk(`${option}.click()`);
  }
  assert.equal(await evalDesk("document.querySelector('#question-select-value').textContent.trim()"), prompt);
  await captureRenderer("selected-question");
  if (!await evalDesk("document.querySelector('.desk-references')?.open")) await click("Find writing and evidence");
  assert.ok(await evalDesk("document.querySelector('.desk-references').open"));
  await click("Browse all");
  await waitFor(() => evalDesk(`document.querySelector('.library-browse')?.innerText.includes(${JSON.stringify(previousPrompt)})`), "manual writing browse");
  await click("Hide browsing");
  await waitFor(() => evalDesk("Boolean(document.querySelector('.writing-suggestions li'))"), "question-local previous writing match");
  await captureRenderer("question-references");
  const writingMatch = await evalDesk("document.querySelector('.writing-suggestions li').innerText");
  assert.match(writingMatch, /Matched|Equivalent question/i);
  await evalDesk("document.querySelector('.writing-suggestions li button').click()");
  await waitFor(() => evalDesk("Boolean(document.querySelector('.writing-preview'))"), "inline previous writing preview");
  await waitFor(() => evalDesk(`document.querySelector('.writing-preview').innerText.includes(${JSON.stringify(savedWriting)})`), "original writing preview");
  await click("Use as starting draft");
  await waitFor(() => evalDesk(`document.querySelector('#writing-answer').value === ${JSON.stringify(savedWriting)}`), "deliberately selected previous writing");
  const appendToDraft = async (value) => {
    await evalDesk("(() => { const editor = document.querySelector('#writing-answer'); editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length); })()");
    if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
    await trusted.debugger.sendCommand("Input.insertText", { text: value });
  };
  await click("Browse evidence");
  await waitFor(() => evalDesk(`document.querySelector('.fielddesk-evidence-browser')?.innerText.includes(${JSON.stringify(evidenceTitle)})`), "manual evidence browse");
  await click("Hide evidence");
  await waitFor(() => evalDesk(`Boolean([...document.querySelectorAll('.fielddesk-evidence-item')].find(item => item.innerText.includes(${JSON.stringify(evidenceTitle)})))`), "question-local evidence match");
  const evidenceMatch = await evalDesk(`document.querySelector('.fielddesk-evidence-item').innerText`);
  assert.match(evidenceMatch, /Matched.*project/i);
  await evalDesk("document.querySelector('.fielddesk-evidence-item button').click()");
  await waitFor(() => evalDesk("Boolean(document.querySelector('[aria-label=\"Full reviewed Career Evidence preview\"]'))"), "inline reviewed evidence source");
  const inspectedEvidence = await evalDesk("document.querySelector('[aria-label=\"Full reviewed Career Evidence preview\"]').innerText");
  assert.ok(inspectedEvidence.includes(evidenceTitle));
  assert.ok(inspectedEvidence.includes("reviewed by you"));
  assert.ok(inspectedEvidence.includes(evidenceExcerpt));
  await evalDesk("document.querySelector('[aria-label=\"Full reviewed Career Evidence preview\"] details summary').click()");
  assert.ok(await evalDesk("document.querySelector('[aria-label=\"Full reviewed Career Evidence preview\"]').innerText.includes('Reviewed synthetic source snapshot')"));
  assert.equal(await evalDesk("document.querySelector('#writing-answer').value"), savedWriting, "inspecting evidence does not change the draft");
  await appendToDraft(" I coordinated the review and verified the result in the controlled application.");
  assert.equal(await evalDesk("document.querySelector('#writing-answer').value"), workingDraft);
  await click("Add action excerpt to draft");
  await waitFor(() => evalDesk(`document.body.innerText.includes(${JSON.stringify(`Added an excerpt from ${evidenceTitle}`)})`), "evidence excerpt appended");
  const excerptedDraft = `${workingDraft}\n\n${evidenceExcerpt}`;
  assert.equal(await evalDesk("document.querySelector('#writing-answer').value"), excerptedDraft, "appending the excerpt preserves the current draft");
  await type("#writing-answer", adaptedAnswer);
  assert.equal(await evalDesk("document.querySelector('#writing-answer').value"), adaptedAnswer);
  const validateLayout = async () => {
    assert.ok(await evalDesk(`(() => {
      const editor = document.querySelector('.writing-editor').getBoundingClientRect();
      const reference = document.querySelector('.desk-references').getBoundingClientRect();
      const textarea = document.querySelector('#writing-answer').getBoundingClientRect();
      return editor.width > 0 && textarea.width > 0 && textarea.right <= editor.right + 1 &&
        (editor.bottom <= reference.top + 1 || editor.right <= reference.left + 1) && reference.right <= innerWidth + 1;
    })()`), "editor and references stay in separate rows within the desk");
  };
  await validateLayout();
  await evalDesk("document.querySelector('.desk-references').scrollIntoView({behavior:'instant'})");
  await captureWindow("03-context-writing-and-evidence");
  assert.equal(await evalDesk(`Boolean(${button("Employer application")})`), false);
  assert.equal(await employer.executeJavaScript("document.querySelector('#project').value"), "");
  await evalDesk("document.querySelector('.desk-references').open = false; window.scrollTo({top:0, behavior:'instant'})");
  await captureWindow("01-answer-preparation");
  mainWindow.setSize(860, 720);
  await waitFor(() => mainWindow.getBounds().width === 860, "constrained window");
  await validateLayout();
  await captureWindow("02-constrained-preparation");
  const constrained = appView.getBounds();
  const reflowWidth = Math.floor(constrained.width / 2);
  trusted.enableDeviceEmulation({
    screenPosition: "desktop", screenSize: { width: 0, height: 0 }, viewPosition: { x: 0, y: 0 },
    deviceScaleFactor: 0, viewSize: { width: reflowWidth, height: Math.floor(constrained.height / 2) }, scale: 2,
  });
  try {
    await waitFor(() => evalDesk(`innerWidth === ${reflowWidth}`), "200% reflow viewport");
    await validateLayout();
  } finally {
    trusted.disableDeviceEmulation();
  }
  mainWindow.setSize(1440, 900);
  await click("Save for this application only");
  await waitFor(async () => (await request(job + "/questions")).questions.some(q => q.label === prompt && q.value === adaptedAnswer), "adapted answer saved for the selected question");
  const savedQuestions = (await request(job + "/questions")).questions;
  assert.ok(savedQuestions.some(q => q.label === "What topic would you like to explore?" && q.value === preservedAnswer));
  assert.ok(savedQuestions.some(q => q.label === outstandingPrompt && q.value === ""));
  const savedPrior = (await request(`/api/jobs/${prior.id}/questions`)).questions.find(q => q.value === savedWriting);
  assert.ok(savedPrior, "original source answer remains unchanged");
  const library = (await request("/api/answer-library")).entries;
  assert.equal(library.length, 1);
  assert.equal((await request(`/answer-library/${library[0].id}/content`)).answer, savedWriting);
  const evidence = await listEvidence();
  assert.ok(evidence.some(record => record.title === evidenceTitle && record.status === "reviewed" && record.actions === evidenceExcerpt));
  await click("Review posting");
  await withoutVisibleEmployerForm(async () => {
    const before = await request(job + "/questions");
    await captureFromReview(/no application fields are visible/i, "empty recapture guidance");
    const after = await request(job + "/questions");
    assert.equal(after.inspection.liveId, before.inspection.liveId);
    assert.deepEqual(after.live.map(q => q.key), before.live.map(q => q.key));
    assert.ok(after.questions.some(q => q.label === prompt && q.value === adaptedAnswer));
    console.log("PASS: an empty recapture preserved the captured question inventory and the saved answer");
  });
  const extra = (await request(job + "/questions")).questions.find((item) => item.label === "What else should the team know?");
  await request(job + "/answers", {
    destination, answer: "Approved synthetic additional answer",
    question_key: extra.key, revision: extra.revision,
    reusable: false, reusable_revision: extra.reusableRevision, early: extra.isEarly,
    discovery_source: extra.discoverySource, discovery_fingerprint: extra.discoveryFingerprint,
    source_question_id: extra.sourceQuestionId,
  });
  await click("Preparation");
  await click("Open employer application");
  await click("Review saved materials for Fill");
  assert.equal(employer.getURL(), destination, "return opens the same employer page");
  assert.equal(await employer.executeJavaScript("document.querySelector('#topic').value"), "Existing applicant text");
  await waitFor(() => evalDesk(`Boolean(${button("Fill Application")})`), "guarded Fill");
  assert.equal(trusted.getURL(), companionURL);
  const before = await employer.executeJavaScript("({ project: document.querySelector('#project').value, files: document.querySelector('#resume').files.length })");
  assert.deepEqual(before, { project: "", files: 0 });
  await captureWindow("05-transfer-review");
  await employer.executeJavaScript(`window.focusAction = 'populate'; document.querySelector('#extra').addEventListener('focus', () => { if (window.focusAction === 'populate') { window.focusAction = ''; document.querySelector('#extra').value = 'Employer focus value'; } }, { once: true });`);
  await trusted.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Fill Application').click()`);
  await waitFor(() => employer.executeJavaScript("document.querySelector('#project').value && document.querySelector('#resume').files.length"));
  const observed = await employer.executeJavaScript(`(async () => ({
    project: document.querySelector('#project').value,
    topic: document.querySelector('#topic').value,
    extra: document.querySelector('#extra').value,
    race: document.querySelector('#race').value,
    bytes: await document.querySelector('#resume').files[0].text(),
    submissions: document.querySelector('#attempts').value,
  }))()`);
  assert.deepEqual(observed, {
    project: adaptedAnswer, topic: "Existing applicant text",
    extra: "Employer focus value", race: "", bytes: resumeBytes, submissions: "0",
  });
  await waitFor(async () => {
    const { browser } = await request(job + "/continuation");
    return browser.answer_outcomes?.some((outcome) => outcome.status === "filled") &&
      ["selected", "present"].includes(browser.resume_status);
  });
  const transferOutcomes = (await request(job + "/continuation")).browser.answer_outcomes;
  assert.ok(transferOutcomes.some((outcome) => outcome.label === "What else should the team know?" && outcome.status === "manual"), JSON.stringify(transferOutcomes));

  await waitFor(() => evalDesk("document.querySelector('#continuation-title')?.textContent !== 'Filling…'"), "settled transfer display");
  console.log("PASS: encoded posting authorized answer and résumé transfer; focus-populated value preserved and reported for manual review; existing text preserved; zero submissions");
  await captureWindow("14-successfully-filled-form");
  await employer.loadURL("data:text/html,<h1>Different destination</h1>");
  const refused = await backendFetch(job + "/browser", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "observe" }),
  });
  assert.equal((await refused.json()).ok, false);
  await click("Employer application");
  await click("Review saved materials for Fill");
  await waitFor(() => evalDesk("document.querySelector('.companion-error[role=alert]')?.innerText.includes('Could not inspect')"), "visible transfer refusal");
  await captureWindow("15-transfer-refusal");
  await employer.loadURL(destination);
  await employer.executeJavaScript("document.cookie = 'yourmove_fixture=continued; Max-Age=3600; Path=/'");
  await employer.executeJavaScript("document.querySelector('a').click()", true);
  await waitFor(() => employer.getURL() === nextStep && !employer.isLoadingMainFrame());
  await toolbarView.webContents.executeJavaScript("document.querySelector('#back').click()");
  await waitFor(() => employer.getURL() === destination && !employer.isLoadingMainFrame(), "browser Back");
  await toolbarView.webContents.executeJavaScript("document.querySelector('#forward').click()");
  await waitFor(() => employer.getURL() === nextStep && !employer.isLoadingMainFrame(), "browser Forward");
  await click("Preparation");
  await waitFor(() => evalDesk("Boolean(document.querySelector('#writing-answer'))"));
  if (!trusted.debugger.isAttached()) trusted.debugger.attach("1.3");
  await evalDesk("document.querySelector('#writing-answer').focus()");
  await trusted.debugger.sendCommand("Input.insertText", { text: " Unsaved draft." });
  await waitFor(() => evalDesk("document.body.innerText.includes('Unsaved edits')"));
  await toolbarView.webContents.executeJavaScript("document.querySelector('#fielddesk').click()");
  await waitFor(() => toolbarView.webContents.executeJavaScript("document.querySelector('#status').textContent.includes('Save or discard')"), "draft navigation guard");
  const draftNoticeBounds = () => toolbarView.webContents.executeJavaScript(
    "(() => { const notice = document.querySelector('#status'); return { visible: notice.checkVisibility(), bottom: notice.getBoundingClientRect().bottom, height: visualViewport.height, innerHeight }; })()"
  );
  await waitFor(async () => {
    const bounds = await draftNoticeBounds();
    return toolbarView.getVisible() && bounds.visible && bounds.bottom <= bounds.height;
  }, "draft notice fits toolbar").catch(async (error) => {
    throw new Error(`${error.message}: ${JSON.stringify({ ...await draftNoticeBounds(), toolbar: toolbarView.getBounds() })}`);
  });
  await evalDesk("document.querySelector('.preparation-document-link').click()");
  assert.equal(trusted.getURL(), companionURL);
  mainWindow.close();
  assert.equal(mainWindow.isDestroyed(), false);
  assert.equal(trusted.getURL(), companionURL);
  assert.ok(await evalDesk("document.querySelector('#writing-answer').value.includes('Unsaved draft.')"));
  await evalDesk("document.querySelector('.fielddesk-answer-more summary').click()");
  await click("Discard edits");
  await fielddesk();
  const secondDestination = new URL("/earlier-opportunity", destination).href;
  const wasVisibleWhenSwitchStarted = new Promise((resolve) => {
    const observe = (_event, url, _inPlace, isMainFrame) => {
      if (!isMainFrame || url !== secondDestination) return;
      employer.removeListener("did-start-navigation", observe);
      resolve(mainWindow.contentView.children.includes(employerView));
    };
    employer.on("did-start-navigation", observe);
  });
  await evalDesk(`location.href = '/jobs/${prior.id}'`);
  await waitFor(() => trusted.getURL().includes("/workspace-companion?") && !trusted.isLoadingMainFrame(), "second preparation");
  await click("Employer application");
  const detachedAtSwitch = await Promise.race([
    wasVisibleWhenSwitchStarted,
    delay(5000).then(() => { throw new Error("Timed out waiting for second employer navigation"); }),
  ]);
  assert.equal(detachedAtSwitch, false, "previous employer stays detached when the second employer starts loading");
  await waitFor(() => employer.getURL() === secondDestination && !employer.isLoadingMainFrame(), "second opportunity");
  await waitFor(() => trusted.getURL().includes("/workspace-companion?") && !trusted.isLoadingMainFrame(), "second desk");
  // Navigate within YourMove as well as through the toolbar.
  await evalDesk("location.href = '/resumes'");
  await waitFor(() => trusted.getURL() === `${backendURL}/resumes` && !trusted.isLoadingMainFrame(), "document library");
  await fielddesk();
  await resume(applicationTitle, nextStep);
  await waitFor(() => evalDesk(`(() => {
    const status = document.querySelector(".preparation-status")?.innerText ?? "";
    return status.includes("3 local drafts, 0 without a saved draft") &&
      status.includes("1 to check on the employer site");
  })()`), "switch-back question progress and manual item");
  const returned = await request(job + "/questions");
  assert.deepEqual(returned.progress, { saved: 3, open: 0, manual: 1 });
  assert.ok(returned.questions.some(q => q.label === outstandingPrompt && q.value === ""));
  if (process.env.YOURMOVE_SCREENSHOT_DIR) {
    await toolbarView.webContents.executeJavaScript("document.querySelector('#fielddesk').click()");
    await waitFor(() => trusted.getURL() === `${backendURL}/jobs` && !trusted.isLoadingMainFrame());
    await waitFor(() => evalDesk("document.querySelector('.fielddesk-resume')?.innerText.includes('saved')"));
    await captureWindow("06-fielddesk");
    await evalDesk(`const appearance = document.querySelector('select[aria-label="Appearance"]');
      appearance.value = "light";
      appearance.dispatchEvent(new Event("change", { bubbles: true }));`);
    await waitFor(() => toolbarView.webContents.executeJavaScript("document.documentElement.dataset.theme === 'light'"), "light toolbar");
    await captureWindow("06b-fielddesk-light");
    await trusted.loadURL(`${backendURL}/answer-library`);
    await waitFor(() => evalDesk("document.querySelector('.library-detail')?.innerText.length > 20"));
    await captureWindow("08-previous-writing");
    await trusted.loadURL(`${backendURL}/career-evidence`);
    await waitFor(() => evalDesk("document.body.innerText.includes('Synthetic integration evidence')"));
    await captureWindow("09-career-evidence");
    await trusted.loadURL(`${backendURL}/resumes`);
    await waitFor(() => evalDesk("document.body.innerText.includes('synthetic-electron.pdf')"), "document library populated");
    await captureWindow("16-document-library");
    await request(job + "/letters/manual", { body: "Dear hiring team, I would bring practical browser workflow experience to this opportunity. Thank you for your consideration." });
    await evalDesk(`location.href = '/jobs/${id}?materials#documents'`);
    await waitFor(() => evalDesk("document.body.innerText.includes('synthetic-electron.pdf') && document.body.innerText.includes('Cover letter')"), "application materials");
    await captureWindow("17-application-materials");
    await click("Change résumé");
    await waitFor(() => evalDesk("Boolean(document.querySelector('dialog[open] .chooser-row'))"), "résumé selector");
    await captureWindow("25-résumé-selection");
    await click("Close");
    await evalDesk("document.querySelector('.heading-actions a[href$=\"?preparation\"]').click()");
    await waitFor(() => evalDesk("document.querySelector('.desk-actions button[aria-pressed=true]')?.textContent === 'Preparation'"), "document library returns directly to Preparation");
  }
  console.log("PASS: companion preparation and guarded Fill; exact résumé bytes, preserved employer text, foreign destination refusal, zero submits; draft protected during Fielddesk navigation and window close; two opportunities and document library switch-back");
};
