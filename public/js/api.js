// Calls to our own server. Errors carry `status`; 0 means it couldn't be reached.
export async function api(path, { method = "GET", json, body, type, raw, keepalive } = {}) {
  const fail = (status, message) => Object.assign(new Error(message), { status });
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      keepalive,
      credentials: "same-origin",
      headers: json ? { "Content-Type": "application/json" } : type ? { "Content-Type": type } : {},
      body: json ? JSON.stringify(json) : body,
    });
  } catch {
    throw fail(0, "Can't reach the server. Check your connection and try again.");
  }
  if (res.ok && raw) return res.blob();
  const data = await res.json().catch(() => null);
  if (!res.ok) throw fail(res.status, data?.error || "Something went wrong on the server.");
  if (!data) throw fail(0, "Can't reach the server. Check your connection and try again.");
  return data;
}
