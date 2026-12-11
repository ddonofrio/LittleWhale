// Two sections of a harness's form (harnesses.js): the models it uses for jobs that are not chat (embeddings,
// images, video, speech, transcription), each a provider and a model or none, with what each enables; and its MCP
// servers, each a local command or a remote address, the agents given its tools, and its secrets. Secrets are sent
// to the server, which keeps them apart from the harness and says only which are set. See web/README.md, "Harnesses".
import { MCP_NAME } from "/harness.js";

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function smallButton(text, label, action) {
  const button = element("button", "harness-small-button", text);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", action);
  return button;
}

function labeled(text, control) {
  const label = element("label", "harness-tool-field");
  label.append(element("span", "", text), control);
  return label;
}

/**
 * The Models for other jobs section. `state.services` is changed in place.
 * @param {{ services: Record<string, { providerId: string, modelId: string }> }} state
 * @param {{ id: string, title: string, summary: string, tools: string[] }[]} services  the engine's services
 * @param {{ id: string, name: string }[]} providers  the saved providers
 * @param {Record<string, string[]>} models  provider id → the model ids it lists
 */
export function servicesSection(state, services, providers, models, onChange = () => {}) {
  const box = element("div", "harness-services");
  for (const service of services) {
    const row = element("div", "harness-service");
    row.dataset.service = service.id;
    const provider = element("select");
    provider.setAttribute("aria-label", `${service.title}: provider`);
    provider.add(new Option("None", ""));
    for (const item of providers) provider.add(new Option(item.name, item.id));
    const model = element("input");
    model.autocomplete = "off";
    model.placeholder = "Model id";
    model.setAttribute("aria-label", `${service.title}: model`);
    const list = element("datalist");
    list.id = `harness-service-models-${service.id}-${Math.random().toString(36).slice(2, 8)}`;
    model.setAttribute("list", list.id);
    const current = state.services[service.id];
    provider.value = current && providers.some((item) => item.id === current.providerId) ? current.providerId : "";
    model.value = current?.modelId ?? "";
    const fill = () => {
      list.replaceChildren(...(models[provider.value] ?? []).map((id) => new Option(id)));
      model.disabled = !provider.value;
    };
    const write = () => {
      if (provider.value && model.value.trim()) state.services[service.id] = { ...(state.services[service.id] ?? {}), providerId: provider.value, modelId: model.value.trim() };
      else delete state.services[service.id];
      onChange();
    };
    provider.addEventListener("change", () => {
      fill();
      write();
    });
    model.addEventListener("input", write);
    fill();
    const head = element("div", "harness-service-head");
    head.append(element("strong", "", service.title), provider, model, list);
    const enables = service.tools.length ? ` Tools that need it: ${service.tools.join(", ")}.` : "";
    row.append(head, element("p", "harness-help", `${service.summary}${enables}`));
    box.append(row);
  }
  return box;
}

/**
 * The MCP servers section. `state.mcpServers` is changed in place; each server keeps `secretRows`, the secrets as
 * the form edits them: `[{ kind: "env" | "headers", name, value, saved }]`, an empty value keeping a saved one.
 * @param {{ mcpServers: object[] }} state
 * @param {() => { id: string, name: string }[]} agentsOf  the agents of the harness's swarms now
 */
export function mcpSection(state, agentsOf, onChange = () => {}) {
  const box = element("div", "harness-mcp");
  const draw = (focusLast = false) => {
    const list = element("div", "harness-mcp-list");
    state.mcpServers.forEach((server, index) => list.append(serverBlock(server, index)));
    if (!state.mcpServers.length) list.append(element("p", "provider-form-note", "No MCP server. Add one to give the agents its tools."));
    const add = smallButton("Add MCP server", "Add an MCP server", () => {
      let n = state.mcpServers.length + 1;
      while (state.mcpServers.some((server) => server.name === `server${n}`)) n += 1;
      state.mcpServers.push({ name: `server${n}`, title: "", transport: "stdio", command: "", args: [], cwd: "", url: "", enabled: true, agentIds: null, secretRows: [] });
      onChange();
      draw(true);
    });
    box.replaceChildren(list, add);
    if (focusLast) list.lastElementChild?.querySelector("input")?.focus();
  };

  function serverBlock(server, index) {
    const block = element("section", "harness-mcp-server");
    block.dataset.server = server.name;
    const change = () => onChange();
    const name = element("input");
    name.value = server.name;
    name.maxLength = 32;
    name.autocomplete = "off";
    name.addEventListener("input", () => {
      const ok = MCP_NAME.test(name.value) && !state.mcpServers.some((other, at) => at !== index && other.name === name.value);
      name.setCustomValidity(ok ? "" : "Letters, digits, - and _, at most 32, unlike the other servers' names.");
      if (ok) {
        server.name = name.value;
        change();
      }
    });
    const title = element("input");
    title.value = server.title;
    title.maxLength = 80;
    title.placeholder = "Shown before its tools' descriptions";
    title.addEventListener("input", () => {
      server.title = title.value;
      change();
    });
    const transport = element("select");
    transport.add(new Option("Local command", "stdio"));
    transport.add(new Option("Remote address", "http"));
    transport.value = server.transport;
    const command = element("input");
    command.value = server.command;
    command.placeholder = "npx";
    command.addEventListener("input", () => {
      server.command = command.value;
      change();
    });
    const args = element("textarea");
    args.rows = 2;
    args.value = server.args.join("\n");
    args.placeholder = "One argument per line";
    args.addEventListener("input", () => {
      server.args = args.value.split("\n").map((line) => line.trim()).filter(Boolean);
      change();
    });
    const cwd = element("input");
    cwd.value = server.cwd;
    cwd.placeholder = "The environment's folder";
    cwd.addEventListener("input", () => {
      server.cwd = cwd.value;
      change();
    });
    const url = element("input");
    url.value = server.url;
    url.placeholder = "https://example.com/mcp";
    url.addEventListener("input", () => {
      server.url = url.value;
      change();
    });
    const local = [labeled("Command", command), labeled("Arguments", args), labeled("Folder", cwd)];
    const remote = [labeled("Address", url)];
    const showTransport = () => {
      for (const part of local) part.hidden = transport.value !== "stdio";
      for (const part of remote) part.hidden = transport.value !== "http";
      secretsHead.textContent = transport.value === "http" ? "Headers sent with every request" : "Environment variables";
      drawSecrets();
    };
    transport.addEventListener("change", () => {
      server.transport = transport.value;
      change();
      showTransport();
    });
    const enabled = element("label", "swarm-check");
    enabled.innerHTML = `<input type="checkbox"><span>On</span>`;
    enabled.querySelector("input").checked = server.enabled;
    enabled.querySelector("input").addEventListener("change", (event) => {
      server.enabled = event.target.checked;
      change();
    });

    // Which agents are given its tools: all by default.
    const agentsBox = element("div", "harness-mcp-agents");
    const drawAgents = () => {
      const all = element("label", "swarm-check");
      all.innerHTML = `<input type="checkbox"><span>Every agent</span>`;
      const allBox = all.querySelector("input");
      allBox.checked = server.agentIds === null;
      allBox.addEventListener("change", () => {
        server.agentIds = allBox.checked ? null : agentsOf().map((agent) => agent.id);
        change();
        drawAgents();
      });
      const items = agentsOf().map((agent) => {
        const label = element("label", "swarm-check");
        label.innerHTML = `<input type="checkbox"><span></span>`;
        label.querySelector("span").textContent = agent.name;
        const check = label.querySelector("input");
        check.checked = server.agentIds === null || server.agentIds.includes(agent.id);
        check.disabled = server.agentIds === null;
        check.addEventListener("change", () => {
          server.agentIds = check.checked ? [...new Set([...(server.agentIds ?? []), agent.id])] : (server.agentIds ?? []).filter((id) => id !== agent.id);
          change();
        });
        return label;
      });
      agentsBox.replaceChildren(all, ...items);
    };
    drawAgents();

    // Its secrets: a name and a value each; a saved one shows as set, and stays unless a new value is typed.
    const secretsHead = element("span", "harness-mcp-secrets-head");
    const secrets = element("div", "harness-mcp-secrets");
    const kind = () => (server.transport === "http" ? "headers" : "env");
    function drawSecrets() {
      const rows = server.secretRows.filter((row) => row.kind === kind());
      const list = element("ul");
      for (const row of rows) {
        const li = element("li");
        const key = element("input");
        key.value = row.name;
        key.placeholder = kind() === "env" ? "NAME" : "Authorization";
        key.setAttribute("aria-label", "Name");
        key.addEventListener("input", () => {
          row.name = key.value.trim();
          change();
        });
        const value = element("input");
        value.type = "password";
        value.autocomplete = "off";
        value.placeholder = row.saved ? "Set; type to replace" : "Value";
        value.setAttribute("aria-label", `Value of ${row.name || "this secret"}`);
        value.addEventListener("input", () => {
          row.value = value.value;
          change();
        });
        li.append(key, value, smallButton("Remove", "Remove this secret", () => {
          server.secretRows = server.secretRows.filter((item) => item !== row);
          change();
          drawSecrets();
        }));
        list.append(li);
      }
      secrets.replaceChildren(list, smallButton("Add", "Add a secret", () => {
        server.secretRows.push({ kind: kind(), name: "", value: "", saved: false });
        change();
        drawSecrets();
        secrets.querySelector("li:last-child input")?.focus();
      }));
    }

    const head = element("div", "harness-mcp-head");
    head.append(labeled("Name", name), labeled("Title", title), labeled("Runs as", transport), enabled, smallButton("Remove", `Remove the MCP server ${server.name}`, () => {
      state.mcpServers.splice(index, 1);
      change();
      draw();
    }));
    const agentsField = element("div", "harness-tool-field");
    agentsField.append(element("span", "", "Given to"), agentsBox);
    const secretsField = element("div", "harness-tool-field");
    secretsField.append(secretsHead, secrets, element("p", "harness-help", "Kept apart from the harness, like providers' keys; never shown again once saved."));
    block.append(head, ...local, ...remote, agentsField, secretsField);
    showTransport();
    return block;
  }

  draw();
  return { element: box, redraw: () => draw() };
}

/** A server as the form edits it, from the server as the API gives it. */
export function editableServer(server) {
  const rows = [
    ...(server.secrets?.env ?? []).map((name) => ({ kind: "env", name, value: "", saved: true })),
    ...(server.secrets?.headers ?? []).map((name) => ({ kind: "headers", name, value: "", saved: true })),
  ];
  const { secrets, ...rest } = server;
  return { ...structuredClone(rest), secretRows: rows };
}

/** A server as the API takes it: its fields, and its secrets by name, an empty value keeping a saved one. */
export function savedServer(server) {
  const { secretRows = [], ...rest } = server;
  const of = (kind) => Object.fromEntries(secretRows.filter((row) => row.kind === kind && row.name && (row.value || row.saved)).map((row) => [row.name, row.value]));
  return { ...rest, env: rest.transport === "stdio" ? of("env") : {}, headers: rest.transport === "http" ? of("headers") : {} };
}
