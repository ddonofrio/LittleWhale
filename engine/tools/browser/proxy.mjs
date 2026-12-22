// The proxy the agent's browser sends all its traffic to: a request for one of the local origins the user named
// (`browserLocalOrigins`), or for a loopback port one of the run's own servers listens on at that moment, goes straight
// to it; every other request is handed, byte for byte, to network-egress's
// egress proxy in `public-only` mode, which resolves the host itself and refuses loopback, private, link-local, and
// metadata addresses. Chrome cannot bypass its proxy for one port of a host, and its PAC scripts never see loopback
// addresses, so the named origins are told apart here. Redirects, subresources, and a page's own requests all pass
// it, which Playwright's request routing does not see.
import { connect, createServer } from "node:net";
import { HEAD_LIMIT, HEAD_TIMEOUT_MS, readHead, replyText, startProxy } from "../../features/network-egress/proxy.mjs";

/**
 * The `host:port` keys of the named origins, as a request names them.
 * @param {string[]} origins  normalized origins
 * @returns {Set<string>}
 */
export function directKeys(origins) {
  return new Set(origins.map((origin) => {
    const url = new URL(origin);
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    return `${url.hostname.replace(/^\[|\]$/g, "").toLowerCase()}:${port}`;
  }));
}

/**
 * Start the browser's proxy and the egress proxy behind it.
 * @param {{ origins: string[], serves?: (url: string) => Promise<boolean>, onRefused?: (host: string, reason: string) => void }} input
 *   serves: whether one of the run's own servers serves an address now, asked for each connection
 * @returns {Promise<{ url: string, port: number, close: () => Promise<void> }>}
 */
export async function startBrowserProxy({ origins, serves = async () => false, onRefused }) {
  const egress = await startProxy({ mode: "public-only", allowedHosts: [], ...(onRefused ? { onRefused } : {}) });
  const direct = directKeys(origins);
  const sockets = new Set();
  const track = (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    return socket;
  };
  const server = createServer((client) => {
    track(client);
    client.setTimeout(HEAD_TIMEOUT_MS, () => client.destroy());
    let buffer = Buffer.alloc(0);
    const onData = async (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) {
        if (buffer.length > HEAD_LIMIT) client.end(replyText("400 Bad Request", "request head too large"));
        return;
      }
      client.off("data", onData);
      client.pause();
      client.setTimeout(0);
      let request;
      try {
        request = readHead(buffer.subarray(0, end).toString("latin1"));
      } catch (error) {
        client.end(replyText("400 Bad Request", error.message));
        return;
      }
      const host = request.host.includes(":") ? `[${request.host}]` : request.host;
      const named = direct.has(`${request.host.toLowerCase()}:${request.port}`) || (await serves(`http://${host}:${request.port}/`));
      if (client.destroyed) return;
      const upstream = track(named ? connect({ host: request.host, port: request.port }) : connect({ host: "127.0.0.1", port: egress.port }));
      upstream.on("error", () => client.destroy());
      upstream.on("close", () => client.destroy());
      client.on("close", () => upstream.destroy());
      upstream.once("connect", () => {
        if (!named) upstream.write(buffer);
        else if (request.forward === null) {
          client.write("HTTP/1.1 200 Connection established\r\n\r\n");
          upstream.write(buffer.subarray(end + 4));
        } else upstream.write(Buffer.concat([Buffer.from(request.forward, "latin1"), buffer.subarray(end + 4)]));
        client.pipe(upstream);
        upstream.pipe(client);
      });
    };
    client.on("data", onData);
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address();
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => server.close(() => done()));
      await egress.close();
    },
  };
}
