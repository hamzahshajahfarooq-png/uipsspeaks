const form = document.querySelector("#setup");
const status = document.querySelector("#setup-status");
const fragment = new URLSearchParams(location.hash.slice(1));
const token = fragment.get("access_token");
const setupToken = fragment.get("setup_token");
history.replaceState(null, "", "/setup");

if (setupToken || (token && ["invite", "recovery"].includes(fragment.get("type")))) form.hidden = false;
else status.textContent = "This setup link is unavailable. Request a new link from Staff Sign In.";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { password, confirm } = Object.fromEntries(new FormData(form));
  if (password !== confirm) {
    status.textContent = "The passwords do not match.";
    return;
  }
  event.submitter.disabled = true;
  try {
    const response = await fetch("/api/staff/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, setupToken, password }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    form.reset();
    form.hidden = true;
    status.textContent = "Password saved. Open Staff Sign In to continue.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    event.submitter.disabled = false;
  }
});
