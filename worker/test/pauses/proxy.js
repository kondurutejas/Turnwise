// Local only: lets the check use the cloud AI.
export default { async fetch(r, env) { try { const [m, i] = await r.json(); return Response.json(await env.AI.run(m, i)); } catch (e) { return Response.json({ error: e.message }); } } };
