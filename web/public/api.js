// Requests to the LittleWhale server's JSON API.

/** Send a request and return its JSON answer; an answer that is not 2xx throws. */
export async function request(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    keepalive: method !== "GET",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
