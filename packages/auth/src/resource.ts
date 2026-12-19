export function resourceUnauthorized(message = "Unauthorized"): Response {
  return new Response(message, { status: 401 });
}

export function resourceForbidden(message = "Forbidden"): Response {
  return new Response(message, { status: 403 });
}

export function resourceNotFound(message = "Not found", headers?: Headers): Response {
  return new Response(message, { status: 404, headers });
}
