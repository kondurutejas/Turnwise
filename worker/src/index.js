// Public entry point. Everything stateful lives in one Durable Object (Hub).
export { Hub } from './hub.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Passwords must never travel unencrypted. Only local testing may use http.
    if (url.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) {
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/')) return new Response('Use https.', { status: 403 });
      url.protocol = 'https:';
      return Response.redirect(url.href, 308);
    }
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/v1/')) {
      return env.ASSETS.fetch(request);
    }
    const hub = env.HUB.get(env.HUB.idFromName('main'), { locationHint: 'apac' });
    return hub.fetch(request);
  },
};
