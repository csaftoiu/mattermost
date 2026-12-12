const ssoPlugin = "/plugins/org.osaidefense.sso";
const readerPlugin = "/plugins/org.osaidefense.public-reader";

function redirect(location) {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

function unavailable() {
  return new Response("Mattermost temporarily unavailable", {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": "5" },
  });
}

export async function routeRequest(request, env, forward) {
  const url = new URL(request.url);
  if (url.origin !== env.OSAI_MM_ORIGIN && url.origin !== env.OSAI_MM_LEGACY_ORIGIN) {
    return new Response(null, { status: 421 });
  }
  if (!env.OSAI_MM_CONFIG_JSON) {
    return unavailable();
  }
  const headers = new Headers(request.headers);
  const browserRead = request.method === "GET" || request.method === "HEAD";
  if (url.pathname === "/" && browserRead) {
    const cookie = (headers.get("Cookie") ?? "").split(/;\s*/);
    if (cookie.includes("osai_signout=1")) {
      return redirect("/sso/signout");
    }
    if (!cookie.some((part) => part.startsWith("MMAUTHTOKEN=") && part.length > "MMAUTHTOKEN=".length)) {
      return redirect("/public/");
    }
  }

  if (url.pathname.startsWith("/sso/")) {
    url.pathname = ssoPlugin + url.pathname.slice("/sso".length);
  } else if (url.pathname === "/public" || url.pathname.startsWith("/public/")) {
    url.pathname = readerPlugin + (url.pathname.slice("/public".length) || "/");
  }

  const clientIp = headers.get("CF-Connecting-IP");
  for (const header of [
    "CF-Connecting-IP", "CF-Container-Target-Port", "Forwarded", "Host", "X-Forwarded-For",
    "X-Forwarded-Host", "X-Forwarded-Port", "X-Forwarded-Proto", "X-Real-IP",
  ]) {
    headers.delete(header);
  }
  if (clientIp) {
    headers.set("X-Real-IP", clientIp);
    headers.set("X-Forwarded-For", clientIp);
  }
  headers.set("X-Forwarded-Proto", "https");
  headers.set("Accept-Encoding", "identity");
  if (headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    headers.delete("Connection");
    headers.delete("Upgrade");
  }

  // A nonstandard response body wrapper would discard a WebSocket upgrade.
  try {
    const forwarded = new Request(url, request);
    const response = await forward(new Request(forwarded, { headers }));
    if (browserRead && response.headers.get("Content-Type")?.startsWith("text/html")) {
      return new HTMLRewriter().on("head", {
        element(head) {
          head.append('<link rel="stylesheet" href="/sso/theme.css">', { html: true });
        },
      }).transform(response);
    }
    return response;
  } catch {
    return unavailable();
  }
}
