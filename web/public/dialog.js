// A yes-or-no question in a modal dialog over the desktop, with an optional checkbox under the question.

/**
 * Ask a yes-or-no question; resolves to null when the answer is no, otherwise to {checked}, whether the optional
 * checkbox (`check`: its label, unticked by default) was ticked.
 */
export function confirmDialog({ title, text, items = [], check, confirm, cancel }) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "lw-dialog";
    dialog.innerHTML = `
      <form method="dialog">
        <h3></h3>
        <p></p>
        <dl></dl>
        <div class="provider-form-buttons">
          <button class="form-button" value="cancel"></button>
          <button class="form-button primary" value="confirm"></button>
        </div>
      </form>`;
    dialog.querySelector("h3").textContent = title;
    dialog.querySelector("p").textContent = text;
    for (const { label, detail } of items) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = detail;
      dialog.querySelector("dl").append(dt, dd);
    }
    if (!items.length) dialog.querySelector("dl").remove();
    if (check) {
      const label = document.createElement("label");
      label.className = "lw-dialog-check";
      label.innerHTML = `<input type="checkbox"><span></span>`;
      label.querySelector("span").textContent = check;
      dialog.querySelector(".provider-form-buttons").before(label);
    }
    dialog.querySelector('[value="cancel"]').textContent = cancel;
    dialog.querySelector('[value="confirm"]').textContent = confirm;
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm" ? { checked: Boolean(dialog.querySelector(".lw-dialog-check input")?.checked) } : null);
    });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('[value="confirm"]').focus();
  });
}
