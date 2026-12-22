// What Mini Coder's chat needs before its first message (mini-coder.js): which workflow it runs, which provider and
// model its footer shows, and what is still missing. The provider and the model are LittleWhale's own: the saved
// providers, what they list, and the workflow's kept Model option. Shared by the browser and the tests.
import { isActive, userRuns } from "./run.js";

/** The predefined workflow Mini Coder's chats are runs of (workflows/littlewhale/). */
export const MINI_CODER_WORKFLOW = "1e0a0140-0000-4000-8000-000000000001";

/** The user's chat in progress: their run of the workflow that has not ended, or null. */
export const activeChat = (runs, workflowId = MINI_CODER_WORKFLOW) => userRuns(runs).find((run) => run.workflowId === workflowId && isActive(run)) ?? null;

/**
 * The models a provider serves that Mini Coder can run on, from `GET /api/models`' vendors, each `{ model, entry }`:
 * the model as listed, and the entry a workflow keeps. `toolless` counts those left out because the provider says
 * they do not call tools, without which no file is written.
 */
export function servedModels(vendors, providerId) {
  const models = [];
  let toolless = 0;
  for (const { vendor, models: listed } of vendors) {
    for (const model of listed) {
      for (const serving of model.providers.filter((item) => item.id === providerId)) {
        if (model.tools === false) toolless++;
        else models.push({ model, entry: { providerId, modelId: serving.modelId, name: model.name, vendor, providerName: serving.name, effort: null } });
      }
    }
  }
  return { models, toolless };
}

/**
 * Where the chat's set-up is. `step` is what is missing: "provider" (none is saved), "checking" (the providers have
 * not answered yet), "offline" (`reason` says why), "model" (none chosen, or the kept one is not served: `lost` names
 * it), "folder" (the folder chosen for the chats cannot be used, `folderLost`), or "ready". `provider` is the one shown: the one just picked, else the kept model's, else the first online.
 * @param {{ providers: object[], status: object | null, vendors: object[], kept: object | null, picked: string | null, folderLost?: boolean }} state
 *   `status` and `vendors` as `GET /api/providers/status` and `GET /api/models` answer; `status` null while asked
 */
export function chatSetup({ providers, status, vendors, kept, picked, folderLost = false }) {
  const byId = (id) => providers.find((item) => item.id === id);
  const provider = byId(picked) ?? byId(kept?.providerId) ?? providers.find((item) => status?.[item.id]?.online) ?? providers[0] ?? null;
  const own = kept && kept.providerId === provider?.id ? kept : null;
  const setup = { step: "provider", provider, model: null, listed: null, models: [], toolless: 0, reason: null, lost: null };
  if (!provider) return setup;
  const state = status?.[provider.id];
  if (!state) return { ...setup, step: "checking", model: own };
  if (!state.online) return { ...setup, step: "offline", model: own, reason: state.reason ?? null };
  const served = { ...setup, ...servedModels(vendors, provider.id) };
  const found = own && served.models.find((item) => item.entry.modelId === own.modelId);
  return found ? { ...served, step: folderLost ? "folder" : "ready", model: own, listed: found.model } : { ...served, step: "model", lost: own?.name ?? null };
}

/**
 * The environment a chat is launched in, as `POST /api/runs` takes one: a new one named for the chat when no folder is
 * chosen; else the one saved for that folder, or a first one named as the folder.
 */
export function launchPlace(folder, environments, chatName) {
  if (!folder) return { name: chatName };
  const saved = environments.find((item) => item.folder === folder);
  return saved ? { id: saved.id } : { name: folder.split("/").filter(Boolean).at(-1) ?? folder, folder };
}

/** Whether the next chat works elsewhere than one in `current`; `root` is where the chats' own new folders are. */
export const folderChanges = (folder, current, root) => (folder ? folder !== current : !current.startsWith(`${root}/`));
