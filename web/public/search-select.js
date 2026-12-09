// A searchable selector: the chosen options as chips, then a search box whose matches list below it, grouped.
// Typing filters the options (every word must match); arrows move through the matches, Enter or a click picks
// one (after a pick in a multiple choice, the search is selected so typing starts a new one), and Escape closes
// the list. With `multiple`, picking toggles an option; otherwise picking replaces the
// choice. Options load the first time the box is focused, or at once when something is already chosen, so the
// chips of saved choices show what the options call them.

const SHOWN = 150; // the most matches listed at once; a search narrows the rest

/**
 * @typedef {{ id: string, label: string, detail?: string, group?: string, keywords?: string, title?: string, value?: unknown }} Option
 * @param {{ placeholder: string, load: () => Promise<Option[]>, selected?: Option[], multiple?: boolean,
 *   ordered?: boolean, emptyText?: string, onChange?: (selected: Option[]) => void,
 *   below?: (option: Option) => HTMLElement | null }} options
 *   `ordered` numbers the chips and lets a chip move up, for choices whose order matters.
 *   `below` gives what to show under a chosen option's chip; the chips then stack one per line.
 *   `emptyText` is shown when there is nothing to choose from.
 * @returns {{ element: HTMLElement, readonly value: Option[], redraw: () => void }}
 *   `redraw` draws the chips again, for what `below` shows.
 */
export function createSearchSelect({ placeholder, load, selected = [], multiple = false, ordered = false, emptyText = "Nothing to choose from.", onChange, below }) {
  let chosen = [...selected];
  let options = null;
  let loading = null;
  let matches = [];
  let active = -1;

  const element = document.createElement("div");
  element.className = "search-select";
  element.innerHTML = `
    <ul class="chips"></ul>
    <input class="provider-search" type="search" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-autocomplete="list">
    <div class="search-select-list" role="listbox" hidden></div>`;
  const chips = element.querySelector(".chips");
  const input = element.querySelector("input");
  const listbox = element.querySelector(".search-select-list");
  input.placeholder = placeholder;
  input.setAttribute("aria-label", placeholder);

  input.addEventListener("focus", open);
  input.addEventListener("click", open);
  input.addEventListener("input", () => {
    active = 0;
    open();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !listbox.hidden) {
      // Escape closes the list, not the window.
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (listbox.hidden) open();
      if (!matches.length) return;
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      showActive();
      return;
    }
    if (event.key === "Enter") {
      // Enter picks; it never submits the form. Pressed while the options load, it picks once they have.
      event.preventDefault();
      if (listbox.hidden) return;
      if (options) {
        if (matches[active]) pick(matches[active]);
        return;
      }
      loadOptions().then(() => {
        if (listbox.hidden || document.activeElement !== input) return;
        drawList();
        if (matches[active]) pick(matches[active]);
      });
      return;
    }
    if (event.key === "Backspace" && !input.value && chosen.length) {
      chosen = chosen.slice(0, -1);
      changed();
    }
  });
  element.addEventListener("focusout", (event) => {
    if (!element.contains(event.relatedTarget)) close();
  });
  // Pressing an option keeps the focus in the search box.
  listbox.addEventListener("mousedown", (event) => event.preventDefault());

  drawChips();
  if (chosen.length) loadOptions();
  return {
    element,
    get value() {
      return [...chosen];
    },
    redraw: drawChips,
  };

  function open() {
    listbox.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (options) {
      drawList();
      return;
    }
    listbox.innerHTML = `<p class="search-select-note">Loading…</p>`;
    loadOptions().then(() => {
      if (!listbox.hidden) drawList();
    });
  }

  /** Load the options once; chosen options take the label and details the loaded ones give them. */
  function loadOptions() {
    loading ??= load()
      .then((loaded) => {
        options = loaded;
        const byId = new Map(options.map((option) => [option.id, option]));
        chosen = chosen.map((item) => byId.get(item.id) ?? item);
        drawChips();
      })
      .catch((error) => {
        console.warn("LittleWhale: could not load the options.", error);
        options = [];
        emptyText = "Could not load the options.";
      });
    return loading;
  }

  function close() {
    listbox.hidden = true;
    input.setAttribute("aria-expanded", "false");
    active = -1;
  }

  function pick(option) {
    const index = chosen.findIndex((item) => item.id === option.id);
    if (!multiple) {
      chosen = [option];
      input.value = "";
      close();
    } else if (index === -1) {
      chosen = [...chosen, option];
      // The search stays, selected, so the next pick from it is a click away and typing starts a new search.
      input.select();
    } else {
      chosen = chosen.filter((item) => item.id !== option.id);
    }
    changed();
    if (!listbox.hidden) drawList();
  }

  function changed() {
    drawChips();
    onChange?.([...chosen]);
  }

  function drawList() {
    if (!options.length) {
      matches = [];
      listbox.innerHTML = "";
      note(emptyText);
      return;
    }
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = options.filter((option) => {
      const haystack = `${option.label} ${option.detail ?? ""} ${option.group ?? ""} ${option.keywords ?? ""}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
    matches = all.slice(0, SHOWN);
    active = Math.min(Math.max(active, 0), matches.length - 1);
    listbox.replaceChildren();
    if (!matches.length) {
      note("Nothing matches.");
      return;
    }
    let group = null;
    matches.forEach((option, i) => {
      if (option.group && option.group !== group) {
        group = option.group;
        const heading = document.createElement("p");
        heading.className = "search-select-group";
        heading.textContent = group;
        listbox.append(heading);
      }
      const row = document.createElement("div");
      row.className = "search-select-option";
      row.id = `${element.dataset.uid ??= Math.random().toString(36).slice(2)}-${i}`;
      row.setAttribute("role", "option");
      const isChosen = chosen.some((item) => item.id === option.id);
      row.setAttribute("aria-selected", String(isChosen));
      row.innerHTML = `<span class="search-select-check" aria-hidden="true"></span><span class="search-select-label"></span><span class="search-select-detail"></span>`;
      row.querySelector(".search-select-label").textContent = option.label;
      row.querySelector(".search-select-detail").textContent = option.detail ?? "";
      if (option.title) row.title = option.title;
      row.addEventListener("click", () => {
        active = i;
        pick(option);
      });
      row.addEventListener("mousemove", () => {
        if (active === i) return;
        active = i;
        showActive(false);
      });
      listbox.append(row);
    });
    if (all.length > matches.length) note(`${all.length - matches.length} more; type to narrow the list.`);
    showActive();
  }

  function note(text) {
    const p = document.createElement("p");
    p.className = "search-select-note";
    p.textContent = text;
    listbox.append(p);
  }

  function showActive(scroll = true) {
    const rows = listbox.querySelectorAll(".search-select-option");
    rows.forEach((row, i) => row.classList.toggle("active", i === active));
    const row = rows[active];
    if (row) {
      input.setAttribute("aria-activedescendant", row.id);
      if (scroll) row.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function drawChips() {
    chips.replaceChildren(
      ...chosen.map((option, i) => {
        const chip = document.createElement(below ? "div" : "li");
        chip.className = "chip";
        if (option.title) chip.title = option.title;
        chip.innerHTML = `<span class="chip-order"></span><span class="chip-label"></span><span class="chip-detail"></span>`;
        if (ordered && multiple) chip.querySelector(".chip-order").textContent = String(i + 1);
        else chip.querySelector(".chip-order").remove();
        chip.querySelector(".chip-label").textContent = option.label;
        const detail = chip.querySelector(".chip-detail");
        if (option.detail) detail.textContent = option.detail;
        else detail.remove();
        if (ordered && multiple && i > 0) {
          chip.append(chipButton("↑", `Move ${option.label} up`, () => {
            chosen.splice(i - 1, 2, chosen[i], chosen[i - 1]);
            changed();
          }));
        }
        chip.append(chipButton("×", `Remove ${option.label}`, () => {
          chosen = chosen.filter((item) => item !== option);
          changed();
          if (!listbox.hidden) drawList();
        }));
        if (!below) return chip;
        const stack = document.createElement("li");
        stack.className = "chip-stack";
        stack.append(chip);
        const extra = below(option);
        if (extra) stack.append(extra);
        return stack;
      }),
    );
    chips.classList.toggle("chips-stacked", Boolean(below));
    chips.hidden = !chosen.length;
  }

  function chipButton(text, label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip-button";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    button.title = label;
    button.addEventListener("click", action);
    return button;
  }
}
