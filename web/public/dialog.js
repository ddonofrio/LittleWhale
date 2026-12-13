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

/**
 * Ask for a few lines of text in a modal dialog: `fields` are `{ name, label, multiline?, required?, maxLength? }`.
 * Resolves to null when cancelled, otherwise to an object of each field's text. Confirm stays disabled while a
 * required field is empty.
 */
export function formDialog({ title, text, fields, confirm, cancel = "Cancel" }) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "lw-dialog lw-form-dialog";
    dialog.innerHTML = `
      <form method="dialog">
        <h3></h3>
        <p></p>
        <div class="lw-dialog-fields"></div>
        <div class="provider-form-buttons">
          <button class="form-button" value="cancel" formnovalidate></button>
          <button class="form-button primary" value="confirm"></button>
        </div>
      </form>`;
    dialog.querySelector("h3").textContent = title;
    if (text) dialog.querySelector("p").textContent = text;
    else dialog.querySelector("p").remove();
    const inputs = fields.map((field) => {
      const label = document.createElement("label");
      label.className = "lw-dialog-field";
      const input = document.createElement(field.multiline ? "textarea" : "input");
      input.name = field.name;
      if (field.multiline) input.rows = 5;
      if (field.maxLength) input.maxLength = field.maxLength;
      input.required = Boolean(field.required);
      input.autocomplete = "off";
      label.append(Object.assign(document.createElement("span"), { textContent: field.label }), input);
      dialog.querySelector(".lw-dialog-fields").append(label);
      return input;
    });
    const confirmButton = dialog.querySelector('[value="confirm"]');
    const check = () => (confirmButton.disabled = inputs.some((input) => input.required && !input.value.trim()));
    for (const input of inputs) input.addEventListener("input", check);
    // Enter in a one-line field confirms; the form's first button is Cancel, which a plain submit would press.
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
      event.preventDefault();
      if (!confirmButton.disabled) confirmButton.click();
    });
    check();
    dialog.querySelector('[value="cancel"]').textContent = cancel;
    confirmButton.textContent = confirm;
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm" ? Object.fromEntries(inputs.map((input) => [input.name, input.value])) : null);
    });
    document.body.append(dialog);
    dialog.showModal();
    inputs[0]?.focus();
  });
}
