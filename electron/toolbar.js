const api = window.yourmoveBrowser;
const address = document.querySelector("#address");
const status = document.querySelector("#status");
const statusMessage = document.querySelector("#status-message");
const workspaceRetry = document.querySelector("#workspace-retry");
const companion = document.querySelector("#companion");
const browse = document.querySelector("#browse");
const controls = document.querySelector("#browser-controls");
const navigation = document.querySelector(".navigation");
const opportunity = document.querySelector("#opportunity");
const sections = document.querySelectorAll("[data-section]");
const tools = document.querySelector("#tools");
const back = document.querySelector("#back");
const forward = document.querySelector("#forward");
let browserVisible = false;
let addressOpen = false;

browse.addEventListener("click", () => {
  if (browserVisible) address.focus();
  else api.command("address", !addressOpen);
});
address.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || browserVisible) return;
  api.command("address", false);
  browse.focus();
});
address.addEventListener("focus", () => address.select());
document.querySelector("#address-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const destination = address.value;
  address.blur();
  api.command("navigate", destination);
});
for (const section of sections) {
  section.addEventListener("click", () => api.command("section", section.dataset.section));
}
tools.addEventListener("change", () => {
  if (tools.value) api.command("section", tools.value);
  tools.value = "";
});
for (const site of ["indeed", "linkedin"]) {
  document.querySelector(`#${site}`).addEventListener("click", () => api.command("discovery", site));
}
companion.addEventListener("click", () => api.command("companion"));
back.addEventListener("click", () => api.command("back"));
forward.addEventListener("click", () => api.command("forward"));
document.querySelector("#reload").addEventListener("click", () => api.command("reload"));
workspaceRetry.addEventListener("click", () => api.command("retry-workspace"));

api.onState((state) => {
  const focusAddress = state.addressOpen && !addressOpen;
  const openedBrowser = state.browserVisible && !browserVisible;
  browserVisible = state.browserVisible;
  addressOpen = state.addressOpen;
  controls.hidden = !browserVisible && !addressOpen;
  navigation.hidden = !browserVisible;
  document.querySelector("#discovery-sites").hidden = browserVisible || !addressOpen;
  browse.setAttribute("aria-expanded", String(!controls.hidden));
  for (const section of sections) {
    const selected = !browserVisible && !addressOpen && section.dataset.section === state.currentSection;
    if (selected) section.setAttribute("aria-current", "page");
    else section.removeAttribute("aria-current");
  }
  browse.classList.toggle("is-active", addressOpen || (browserVisible && !state.opportunityTitle));
  if (openedBrowser || document.activeElement !== address) address.value = browserVisible ? state.url || "" : "";
  if (focusAddress) address.focus();
  opportunity.textContent = state.opportunityTitle;
  opportunity.title = state.opportunityTitle;
  opportunity.hidden = !browserVisible || state.companionVisible || !state.opportunityTitle;
  companion.hidden = !state.employerViewAttached;
  document.querySelector("#reload").disabled = !state.employerViewAttached;
  companion.textContent = state.companionVisible ? "Hide workspace" : "Show workspace";
  companion.setAttribute("aria-pressed", String(state.companionVisible));
  document.documentElement.dataset.theme = state.appearance;
  back.disabled = !browserVisible || !state.canGoBack;
  forward.disabled = !browserVisible || !state.canGoForward;
  const workspaceUnavailable = state.workspaceUnavailable === true;
  statusMessage.textContent = workspaceUnavailable ? state.workspaceMessage : state.error || "";
  status.hidden = !workspaceUnavailable && !state.error;
  status.setAttribute("role", workspaceUnavailable ? "alert" : "status");
  status.setAttribute("aria-live", workspaceUnavailable ? "assertive" : "polite");
  workspaceRetry.hidden = !workspaceUnavailable;
  workspaceRetry.disabled = state.workspaceRetrying === true;
  workspaceRetry.textContent = state.workspaceRetrying ? "Retrying…" : state.workspaceRetryLabel || "Retry";
});
api.onFocusAddress(() => address.focus());
api.ready();
