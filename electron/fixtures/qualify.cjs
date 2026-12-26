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

module.exports = async ({ backendFetch, backendURL, appView, employerView }) => {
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
  await request(job + "/browser", { action: "start" });
  await request(job + "/browser", { action: "observe" });
  const { questions } = await request(job + "/questions");
  assert.ok(questions.some((q) => q.label === "What project would you like to discuss?"), JSON.stringify(questions));
  trusted.reload();
  await waitFor(() => trusted.executeJavaScript("document.body.innerText.includes('What project would you like to discuss?')").catch(() => false));
  console.log("PASS: embedded typing, Go Capture, persisted question, React Questions, and protected localhost");
};
