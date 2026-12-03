// Cloudflare Worker that answers Discord slash commands and starts the
// GitHub workflow, so /brief works without a server.
//   /brief now            → post a brief with whatever is new
//   /brief week           → post the week-in-review recap
//   /brief topic <query>  → post a brief about one topic (last 3 days)
// Secrets: DISCORD_PUBLIC_KEY, GITHUB_TOKEN (fine-grained, Actions: write on this repo).
// Vars: GITHUB_REPO (e.g. Mosugar/sugars-pet).

const PING = 1;
const COMMAND = 2;
const PONG = 1;
const REPLY = 4;
const EPHEMERAL = 1 << 6;

const hex = (s) => new Uint8Array(s.match(/../g).map((b) => parseInt(b, 16)));

export async function verifyDiscord(request, publicKey) {
  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  const body = await request.text();
  if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature)) return null;
  const key = await crypto.subtle.importKey('raw', hex(publicKey), { name: 'Ed25519' }, false, ['verify']);
  const ok = await crypto.subtle.verify('Ed25519', key, hex(signature), new TextEncoder().encode(timestamp + body));
  return ok ? JSON.parse(body) : null;
}

const reply = (content) => Response.json({ type: REPLY, data: { content, flags: EPHEMERAL } });

// Turn "/brief topic rust" into workflow inputs.
export function workflowInputs(interaction) {
  const sub = interaction.data?.options?.[0];
  if (sub?.name === 'week') return { mode: 'weekly' };
  if (sub?.name === 'topic') {
    const topic = String(sub.options?.find((o) => o.name === 'query')?.value ?? '').trim().slice(0, 50);
    return topic ? { mode: 'daily', topic } : null;
  }
  if (sub?.name === 'now') return { mode: 'daily' };
  return null;
}

async function dispatch(env, inputs, fetchImpl) {
  const res = await fetchImpl(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/daily-brief.yml/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'sugars-pet-worker',
    },
    body: JSON.stringify({ ref: 'main', inputs }),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
}

export async function handle(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return new Response("Sugar's Pet 🐾", { status: 200 });
  const interaction = await verifyDiscord(request, env.DISCORD_PUBLIC_KEY);
  if (!interaction) return new Response('Bad signature', { status: 401 });
  if (interaction.type === PING) return Response.json({ type: PONG });
  if (interaction.type !== COMMAND || interaction.data?.name !== 'brief') return reply('Unknown command.');

  const inputs = workflowInputs(interaction);
  if (!inputs) return reply('Try `/brief now`, `/brief week` or `/brief topic rust`.');
  try {
    await dispatch(env, inputs, fetchImpl);
  } catch (err) {
    console.error(err);
    return reply("🐾 I couldn't start the brief (GitHub said no). Check the worker's GITHUB_TOKEN.");
  }
  const what = inputs.topic ? `a brief about **${inputs.topic}**` : inputs.mode === 'weekly' ? 'the week in review' : 'a fresh brief';
  return reply(`🐾 On it! ${what} will land in the channel in about a minute.`);
}

export default { fetch: (request, env) => handle(request, env) };
