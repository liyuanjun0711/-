const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*"
};

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...JSON_HEADERS,
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "content-type"
        }
      });
    }

    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return json(200, {
        ok: false,
        mode: "failed",
        adapterConfigured: false,
        message: "real market data adapter is not configured"
      });
    }

    if (!env?.MARKET_DATA_ADAPTER_URL) {
      return json(501, {
        ok: false,
        mode: "failed",
        adapterConfigured: false,
        message: "real market data adapter is not configured"
      });
    }

    return json(501, {
      ok: false,
      mode: "failed",
      adapterConfigured: true,
      message: "adapter forwarding is intentionally not implemented in this skeleton"
    });
  }
};

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: JSON_HEADERS
  });
}
