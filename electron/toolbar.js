const api = window.yourmoveBrowser;
const address = document.querySelector("#address");
const opportunity = document.querySelector("#opportunity");
const status = document.querySelector("#status");
const companion = document.querySelector("#companion");
companion.addEventListener("click", () => api.command("companion"));
const back = document.querySelector("#back");
const forward = document.querySelector("#forward");

address.addEventListener("focus", () => address.select());

document.querySelector("#address-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const destination = address.value;
  address.blur();
  api.command("navigate", destination);
});
document.querySelector("#fielddesk").addEventListener("click", () => api.command("fielddesk"));
back.addEventListener("click", () => api.command("back"));
forward.addEventListener("click", () => api.command("forward"));
document.querySelector("#reload").addEventListener("click", () => api.command("reload"));

api.onState((state) => {
  if (document.activeElement !== address) address.value = state.browserVisible ? state.url || "" : "";
  companion.hidden = !state.browserVisible;
  companion.textContent = state.opportunity ? "Preparation desk" : "Companion";
  back.disabled = !state.browserVisible || !state.canGoBack;
  forward.disabled = !state.browserVisible || !state.canGoForward;
  document.querySelector("#reload").disabled = !state.browserVisible;
  opportunity.textContent = state.opportunity
    ? state.opportunity.title
    : "";
  opportunity.parentElement.hidden = !state.opportunity;
  opportunity.title = state.opportunity?.url || "";
  status.textContent = state.error || "";
  status.hidden = !state.error;
});
api.ready();
