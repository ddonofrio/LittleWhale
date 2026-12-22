import { desktop } from "/desktops.js";
import { request } from "/api.js";
import { DEFAULT_FAVORITES, LOCATION_GROUPS, readFavorites } from "/favorites.js";
import { makeReorderable } from "/finder-items.js";
import { openMenu } from "/menu.js";

// Keep edits in gesture order, including when the window closes and opens during a save.
let pending = Promise.resolve();
function desktopRequest(method, path, body) {
  const result = pending.then(() => request(method, path, body));
  pending = result.catch(() => {});
  return result;
}

export function setupWorkspaceSidebar(body, locations, icons, openLocation) {
  const sidebar = body.querySelector(".sidebar");
  const sections = sidebar.querySelector(".sidebar-sections");
  const notice = sidebar.querySelector(".favorite-error");
  const switcher = body.querySelector(".location-switcher");
  const byId = new Map(locations.map((location) => [location.id, location]));
  let favorites = [];
  let selected;

  function group(label, open = false) {
    const section = document.createElement("details");
    section.open = open;
    const summary = document.createElement("summary");
    summary.className = "sidebar-heading";
    summary.textContent = label;
    const list = document.createElement("ul");
    list.className = "sidebar-list";
    section.append(summary, list);
    sections.append(section);
    return list;
  }

  function locationButton(id) {
    const location = byId.get(id);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sidebar-item";
    button.dataset.location = id;
    button.innerHTML = `<svg class="location-icon" viewBox="0 0 16 16" aria-hidden="true">${icons[location.icon]}</svg><span></span>`;
    button.lastElementChild.textContent = location.label;
    button.onclick = () => select(button);
    button.draggable = id !== "workspace";
    return button;
  }

  sidebar.prepend(locationButton("workspace"));
  const favoriteList = group("Favorites", true);
  const loading = document.createElement("li");
  loading.className = "favorites-empty";
  loading.textContent = "Loading favorites…";
  favoriteList.append(loading);
  for (const { label, ids } of LOCATION_GROUPS) {
    const list = group(label);
    for (const id of ids) {
      const li = document.createElement("li");
      const star = document.createElement("button");
      star.type = "button";
      star.className = "favorite-star";
      star.dataset.id = id;
      star.disabled = true;
      star.onclick = () => save(favorites.includes(id) ? "DELETE" : "PUT", id);
      li.append(locationButton(id), star);
      list.append(li);
    }
  }

  function findLocation(id) {
    return sidebar.querySelector(`.sidebar-item[data-location="${CSS.escape(id)}"]`);
  }

  function drawFavorites(ids) {
    favorites = ids;
    const focus = document.activeElement;
    const focusId = favoriteList.contains(focus) ? focus.closest("li")?.dataset.id : null;
    favoriteList.replaceChildren();
    for (const id of ids) {
      const li = document.createElement("li");
      li.dataset.id = id;
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "favorite-handle";
      handle.dataset.id = id;
      handle.textContent = "⠿";
      handle.title = `Drag to reorder · Options for ${byId.get(id).label}`;
      handle.setAttribute("aria-label", `Favorite options for ${byId.get(id).label}`);
      handle.setAttribute("aria-haspopup", "menu");
      handle.onclick = () => {
        const rect = handle.getBoundingClientRect();
        favoriteMenu(id, { x: rect.left, y: rect.bottom });
      };
      li.append(locationButton(id), handle);
      favoriteList.append(li);
      makeReorderable(handle, li, ".favorite-handle", (order) => {
        save("PUT", id, order[order.indexOf(id) + 1] ?? null);
      });
    }
    if (!ids.length) {
      const empty = document.createElement("li");
      empty.className = "favorites-empty";
      empty.textContent = "Star a location below or drag it here.";
      favoriteList.append(empty);
    }
    for (const star of sidebar.querySelectorAll(".favorite-star")) {
      const id = star.dataset.id;
      const pinned = ids.includes(id);
      star.disabled = false;
      star.textContent = pinned ? "★" : "☆";
      star.setAttribute("aria-pressed", String(pinned));
      star.title = pinned ? `Remove ${byId.get(id).label} from Favorites` : `Add ${byId.get(id).label} to Favorites`;
      star.setAttribute("aria-label", star.title);
    }
    if (selected && !sidebar.contains(selected)) {
      selected = findLocation(selected.dataset.location);
      selected.setAttribute("aria-current", "page");
    }
    if (focusId && body.isConnected) {
      const next = favoriteList.querySelector(`li[data-id="${CSS.escape(focusId)}"]`);
      const control = focus.classList.contains("favorite-handle") ? ".favorite-handle" : ".sidebar-item";
      (next?.querySelector(control) ?? favoriteList.previousElementSibling).focus({ preventScroll: true });
    }
  }

  async function save(method, id, before) {
    try {
      const payload = method === "PUT" ? { before } : undefined;
      const result = await desktopRequest(method, `/api/desktop/favorites/${encodeURIComponent(id)}`, payload);
      drawFavorites(result.favorites);
      notice.hidden = true;
    } catch (error) {
      drawFavorites(favorites);
      notice.textContent = `Could not save Favorites. ${error.message}`;
      notice.hidden = false;
    }
  }

  function favoriteMenu(id, at) {
    const index = favorites.indexOf(id);
    const items = [];
    if (index > 0) items.push({ label: "Move Up", action: () => save("PUT", id, favorites[index - 1]) });
    if (index >= 0 && index < favorites.length - 1) items.push({ label: "Move Down", action: () => save("PUT", id, favorites[index + 2] ?? null) });
    items.push(index < 0
      ? { label: "Add to Favorites", action: () => save("PUT", id) }
      : { label: "Remove from Favorites", action: () => save("DELETE", id) });
    openMenu({ host: desktop(), at, items });
  }
  sidebar.addEventListener("contextmenu", (event) => {
    const button = event.target.closest("[data-location]");
    if (!button?.draggable) return;
    event.preventDefault();
    favoriteMenu(button.dataset.location, { x: event.clientX, y: event.clientY });
  });
  enableFavoriteDrops(sidebar, favoriteList, (id, before) => save("PUT", id, before));

  function toggleNavigation(open) {
    switcher.setAttribute("aria-expanded", String(open));
    if (!open && switcher.getClientRects().length) switcher.focus({ preventScroll: true });
  }
  switcher.onclick = () => toggleNavigation(switcher.getAttribute("aria-expanded") !== "true");
  body.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && switcher.getClientRects().length && switcher.getAttribute("aria-expanded") === "true") {
      event.stopPropagation();
      toggleNavigation(false);
    }
  });
  sidebar.addEventListener("keydown", (event) => {
    if (!event.target.matches(".sidebar-item") || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const rows = [...sidebar.querySelectorAll(".sidebar-item")].filter((item) => !item.closest("details:not([open])"));
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = rows[(rows.indexOf(event.target) + step + rows.length) % rows.length];
    next.focus();
    if (switcher.getAttribute("aria-expanded") !== "true") select(next);
  });

  function select(button, itemId) {
    selected?.removeAttribute("aria-current");
    selected = button;
    selected.setAttribute("aria-current", "page");
    const section = selected.closest("details");
    if (section) section.open = true;
    const location = byId.get(selected.dataset.location);
    switcher.querySelector("strong").textContent = location.label;
    if (switcher.getAttribute("aria-expanded") === "true") toggleNavigation(false);
    openLocation(location, itemId);
  }

  desktopRequest("GET", "/api/desktop").then(({ favorites: saved }) => {
    drawFavorites(readFavorites(saved));
  }).catch((error) => {
    drawFavorites(DEFAULT_FAVORITES);
    notice.textContent = `Could not load Favorites. ${error.message}`;
    notice.hidden = false;
  });
  return (id, itemId) => {
    const button = findLocation(id);
    if (button) select(button, itemId);
  };
}

/** Drop a location from any group into Favorites. The insertion line follows the pointer. */
function enableFavoriteDrops(sidebar, list, place) {
  const section = list.closest("details");
  let dragged;
  let marker;
  function clearMarker() {
    marker?.classList.remove("drop-before", "drop-after");
    marker = null;
    section.classList.remove("favorite-drop");
  }
  sidebar.addEventListener("dragstart", (event) => {
    const button = event.target.closest(".sidebar-item[draggable=true]");
    if (!button) return;
    dragged = button.dataset.location;
    event.dataTransfer.setData("text/plain", dragged);
    event.dataTransfer.effectAllowed = "copyMove";
  });
  function target(event) {
    const row = event.target.closest("li[data-id]");
    if (!row || !list.contains(row)) return { before: null };
    const rect = row.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    return { row, after, before: after ? row.nextElementSibling?.dataset.id ?? null : row.dataset.id };
  }
  section.addEventListener("dragover", (event) => {
    if (!dragged) return;
    event.preventDefault();
    clearMarker();
    section.classList.add("favorite-drop");
    const { row, after } = target(event);
    marker = row;
    marker?.classList.add(after ? "drop-after" : "drop-before");
  });
  section.addEventListener("dragleave", (event) => {
    if (!section.contains(event.relatedTarget)) clearMarker();
  });
  section.addEventListener("drop", (event) => {
    if (!dragged) return;
    event.preventDefault();
    const { before } = target(event);
    section.open = true;
    place(dragged, before);
    dragged = null;
    clearMarker();
  });
  sidebar.addEventListener("dragend", () => { dragged = null; clearMarker(); });
}
