// The production Worker only relays requests to the RU web container.
// Never send the origin key to a client-selected destination or follow redirects.
export default {
  async fetch(req: Request, env: { WEB_ORIGIN_KEY: string }) {
    const url = new URL(req.url);
    if (url.hostname !== "polivalka.appxpy.com")
      return new Response(null, { status: 404 });
    const api = url.pathname.startsWith("/api/");
    const headers = new Headers();
    for (const key of api
      ? ["authorization", "cookie", "origin", "content-type"]
      : ["accept"]) {
      const value = req.headers.get(key);
      if (value !== null) headers.set(key, value);
    }
    const unavailable = () =>
      Response.json(
        { error: "Сервер недоступен" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    if (!env.WEB_ORIGIN_KEY || env.WEB_ORIGIN_KEY.length < 32)
      return unavailable();
    headers.set("x-polivalka-origin", env.WEB_ORIGIN_KEY);
    try {
      const upstream = await fetch(
        "https://tg.appxpy.com/polivalka/web" + url.pathname + url.search,
        {
          method: req.method,
          headers,
          body: req.body,
          redirect: "manual",
          signal: AbortSignal.timeout(api ? 6000 : 20000),
        },
      );
      return upstream.status >= 300 && upstream.status < 400
        ? unavailable()
        : upstream;
    } catch (err) {
      console.error(err instanceof Error ? err.message : "relay failed");
      return unavailable();
    }
  },
};
