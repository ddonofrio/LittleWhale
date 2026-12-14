// The workspace button is pinned. The locations below it can be added to Favorites.
export const DEFAULT_FAVORITES = ["providers", "models", "prompts", "tools", "agents", "swarms", "harnesses", "workflows", "runs", "kanban", "logs"];

export const LOCATION_GROUPS = [
  { label: "Build", ids: ["workflows", "kanban", "training", "agents", "swarms", "harnesses"] },
  { label: "Library", ids: ["prompts", "tools"] },
  { label: "Connections", ids: ["providers", "models"] },
  { label: "Activity", ids: ["runs", "schedules", "logs"] },
];

const locations = new Set(LOCATION_GROUPS.flatMap((group) => group.ids));
export const isFavoriteLocation = (id) => locations.has(id);

export function readFavorites(saved) {
  return Array.isArray(saved) ? [...new Set(saved.filter(isFavoriteLocation))] : [...DEFAULT_FAVORITES];
}

/** Adding an existing favorite keeps its position. An explicit before (or null for last) moves it. */
export function placeFavorite(favorites, id, before) {
  if (before === id || (before === undefined && favorites.includes(id))) return favorites;
  const result = favorites.filter((favorite) => favorite !== id);
  const index = result.indexOf(before);
  result.splice(index < 0 ? result.length : index, 0, id);
  return result;
}
