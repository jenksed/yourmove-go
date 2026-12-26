const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

module.exports = async ({ backendFetch, backendURL, appView, employerView, toolbarView }) => {
  const employerOrigin = "http://127.0.0.1:47417";
  const platform = employerOrigin + "/opportunity-platform";
  const logistics = employerOrigin + "/opportunity-logistics";
  const trusted = appView.webContents;
  const employer = employerView.webContents;
  const evaluate = (script) => trusted.executeJavaScript(script, true);
  const waitFor = async (check, label) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await check()) return;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const text = (value) => waitFor(
    () => evaluate(`document.body.innerText.includes(${JSON.stringify(value)})`), value,
  );
  const button = async (label) => {
    const selector = `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)} && b.checkVisibility() && !b.disabled)`;
    await waitFor(() => evaluate(`Boolean(${selector})`), label);
    await evaluate(`${selector}.click()`);
  };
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
  const addEvidence = async (title, situation, actions, reviewed = true) => {
    const { record } = await request("/api/career/evidence", {});
    await request(`/api/career/evidence/${record.id}/${reviewed ? "review" : "save"}`, {
      revision: record.revision, confirm_review: reviewed ? "yes" : "",
      title, situation, actions, outcome: "", outcome_state: "unknown",
      employer_context: "", role_context: "", technologies: "", period: "", source_notes: "",
    });
    return record.id;
  };

  const reviewedIncident = await addEvidence(
    "Incident response rotation", "Production service recovery", "Coordinated incident response and service recovery.",
  );
  await addEvidence("Inventory audit program", "Warehouse stock reconciliation", "Ran inventory audits and stock reconciliation.");
  await addEvidence("Unreviewed security clearance note", "Active security clearance", "Security clearance project.", false);

  const historical = await request("/api/opportunities", {
    url: employerOrigin + "/earlier-opportunity", title: "Earlier synthetic role",
  });
  const question = await request(`/api/jobs/${historical.id}/manual-questions`, {
    question: "Describe incident response and service recovery work",
  });
  await request(`/api/jobs/${historical.id}/manual-questions/${question.question.key}`, {
    answer: "I coordinated incident response and service recovery with the on-call team.",
    revision: question.question.revision, save_to_library: true,
  });

  await backendFetch("/families", {
    method: "POST", redirect: "manual",
    body: new URLSearchParams({ name: "Platform reliability", title_terms: "platform reliability engineer", context_terms: "incident response" }),
  // This route completes a successful create with an HTML redirect.
  }).catch(() => null);
  const { families } = await request("/api/resumes");
  assert.equal(families.length, 1);
  const form = new FormData();
  form.set("resume", new Blob(["%PDF-1.4\nSynthetic platform résumé\n%%EOF"], { type: "application/pdf" }), "platform-reliability.pdf");
  const imported = await backendFetch("/api/resumes/import", { method: "POST", body: form });
  assert.ok(imported.ok, await imported.clone().text());
  const resume = await imported.json();
  await request(`/api/resumes/${resume.id}/family`, { family_id: families[0].id, primary: true });

  await waitFor(() => trusted.getURL() === backendURL + "/jobs" && !trusted.isLoadingMainFrame(), "Fielddesk");
  await toolbarView.webContents.executeJavaScript(`document.querySelector('#address').value = ${JSON.stringify(platform)};
    document.querySelector('#address-form').requestSubmit();`, true);
  await waitFor(() => employer.getURL() === platform && !employer.isLoadingMainFrame(), "platform employer page");
  await button("Read posting");
  await text("Employer posting data");
  await text("Improve incident response for production services.");
  await text("Incident response rotation");
  await text("Previous writing (1)");
  await text("platform-reliability.pdf");
  await text("1 excerpt to investigate");
  assert.equal(await evaluate("document.body.innerText.includes('Unreviewed security clearance note')"), false);
  await evaluate(`document.querySelector('#posting-evidence-${reviewedIncident} details').open = true`);
  await text("Coordinated incident response and service recovery.");
  assert.equal(await evaluate(`document.querySelector('#posting-evidence-${reviewedIncident} a').getAttribute('href')`), `/career-evidence/${reviewedIncident}`);
  await button("Add to opportunities");
  await text("Application preparation");
  const { jobs } = await request("/api/opportunities");
  const kept = jobs.find((job) => job.url === platform);
  assert.equal(kept.displayTitle, "Platform Reliability Engineer");
  assert.equal(kept.attention, "saved");
  assert.equal(kept.selectedResumeId, 0);
  await button("Review posting");
  await text("Incident response rotation");
  assert.ok(employerView.getBounds().width > appView.getBounds().width);
  await button("Application preparation");
  await text("Manage documents");

  // Open a retained posting with no usable publisher metadata. Selection
  // supplies only applicant-chosen employer text, then uses the same review.
  const second = await request("/api/opportunities", { url: logistics, title: "Warehouse Operations Coordinator" });
  await toolbarView.webContents.executeJavaScript("document.querySelector('#fielddesk').click()", true);
  await waitFor(() => trusted.getURL() === backendURL + "/jobs" && !trusted.isLoadingMainFrame(), "return to Fielddesk");
  await waitFor(() => evaluate("Boolean(document.querySelector('.attention-tabs button:nth-child(2)'))"), "Saved for Later");
  await evaluate("document.querySelector('.attention-tabs button:nth-child(2)').click()");
  const savedLink = `document.querySelector('.job-title[href="/jobs/${second.id}"]')`;
  await waitFor(() => evaluate(`Boolean(${savedLink})`), "saved warehouse opportunity");
  await evaluate(`${savedLink}.click()`);
  await waitFor(() => employer.getURL() === logistics && !employer.isLoadingMainFrame(), "warehouse employer page");
  await button("Review posting");
  await text("No posting description available");
  await employer.executeJavaScript(`const range = document.createRange();
    range.selectNodeContents(document.querySelector('main'));
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);`, true);
  await button("Review selected text");
  await text("Text you selected on the employer page");
  await text("Inventory audit program");
  await text("No related previous writing surfaced.");
  await text("No résumé suggestion from your routing rules.");
  await text("2 excerpts to investigate");
  assert.equal(await evaluate("document.body.innerText.includes('Incident response rotation')"), false);
  await button("Application preparation");
  await text("Manage documents");
  const { browser, submissionCount } = await request(`/api/jobs/${second.id}/continuation`);
  assert.equal(browser.active, false);
  assert.equal(submissionCount, 0);
  console.log("PASS: two Electron posting reviews. Platform: reviewed incident evidence, previous writing, routed résumé, clearance open, retained from the browser. Warehouse: missing metadata, selected-text recovery, reviewed audit evidence, forklift and weekend requirements open, no writing or résumé suggestion. Preparation accessible for both; no capture, Fill, or submission triggered by review.");
};
