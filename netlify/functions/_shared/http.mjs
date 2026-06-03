export function json(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

export function methodNotAllowed() {
  return json({ error: "Method not allowed" }, 405);
}

export async function readJsonRequest(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  return JSON.parse(text);
}

export function errorResponse(error, status = 500) {
  const message = error instanceof Error ? error.message : String(error);
  return json({ error: message }, status);
}

