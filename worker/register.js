// Register the /brief command once: DISCORD_APP_ID=… DISCORD_BOT_TOKEN=… node worker/register.js
const { DISCORD_APP_ID: app, DISCORD_BOT_TOKEN: token } = process.env;
if (!app || !token) {
  console.error('Set DISCORD_APP_ID and DISCORD_BOT_TOKEN.');
  process.exit(1);
}

const SUBCOMMAND = 1;
const STRING = 3;

const COMMANDS = [
  {
    name: 'brief',
    description: "Ask Sugar's Pet for a brief",
    // Manage Messages by default, so the channel can't be spammed; server admins can change it.
    default_member_permissions: String(1 << 13),
    options: [
      { type: SUBCOMMAND, name: 'now', description: 'Post a brief with whatever is new' },
      { type: SUBCOMMAND, name: 'week', description: 'Post the week in review' },
      {
        type: SUBCOMMAND,
        name: 'topic',
        description: 'Post a brief about one topic (last 3 days)',
        options: [{ type: STRING, name: 'query', description: 'e.g. rust, claude, security', required: true, max_length: 50 }],
      },
    ],
  },
];

const res = await fetch(`https://discord.com/api/v10/applications/${app}/commands`, {
  method: 'PUT',
  headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify(COMMANDS),
});
console.log(res.ok ? '✓ /brief registered' : `✗ ${res.status} ${await res.text()}`);
