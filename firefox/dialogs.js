/* Extension-owned dialogs use the same locale as the rest of the sidebar. */
(() => {
  const dialog = document.getElementById("messageDialog");
  const text = document.getElementById("messageDialogText");
  const cancel = document.getElementById("messageDialogCancel");
  const confirm = document.getElementById("messageDialogConfirm");
  let pending = null;

  dialog.addEventListener("cancel", () => {
    // Escape must cancel even after a previous successful confirmation.
    dialog.returnValue = "cancel";
  });
  dialog.addEventListener("close", () => {
    const resolve = pending;
    pending = null;
    resolve?.(dialog.returnValue === "confirm");
  });

  function show(message, alertOnly = false) {
    // A second action must never inherit approval from an open dialog.
    if (pending) return Promise.resolve(false);
    text.textContent = message;
    cancel.hidden = alertOnly;
    dialog.returnValue = "cancel";
    return new Promise(resolve => {
      pending = resolve;
      try {
        dialog.showModal();
        (alertOnly ? confirm : cancel).focus();
      } catch {
        pending = null;
        resolve(false);
      }
    });
  }
  globalThis.SidebarDialogs = Object.freeze({
    confirm: message => show(message),
    alert: message => show(message, true)
  });
})();
