# The relay

A Cloudflare Worker that posts to the one Discord channel. It keeps the webhook secret, signs people in with Discord, and remembers the last 7 days.

| Who | Mentioned | Posted |
| --- | --- | --- |
| Owner | The role and the owner; only the owner when de-routed | Every time |
| Signed in | That person | Every time, up to `USER_CAP` a day |
| Not signed in | Nobody | Never: anyone could make up such a report |

The first routing of a class after 7 days in which nobody was routed in it has the title "A new model has entered testing!".

The role is pinged once per class (Opus, Sonnet, ...) in 7 days, and once for classes routed within 10 minutes of each other. People with the same news within a minute share a message. The same news about the same person is posted once, however many of their computers report it. Claude Code on the web is news of its own. Its sessions forget everything, so the relay remembers what they last reported (`GET /v1/state`). The terminal asks for it too, when it sees a routing ID come or go on the web.

Each computer checks in once an hour with `PUT /v1/connect?watch=auto` and is told whether it does the person's background checks. The first one that asks does, until `?watch=here` moves them or `?watch=all` lets each do its own. If that computer is silent for two hours, the others are told to take over; once it has signed out, the next one that asks takes its place.

With `?profile=main` a place says which of a person's Claude accounts it uses. Repeats, the web's memory and the computer that does the checks are then kept per profile; the daily limit stays per person. A web key gets the profile of the place that made it. What belongs to a profile is deleted with the last place that uses it.

## Set up

1. Create an application at [discord.com/developers](https://discord.com/developers/applications). Under OAuth2, add the redirect `https://<your worker>/connect/callback`, and put the client ID in `wrangler.jsonc`.
2. Deploy, then set the three secrets:

   ```
   npm install
   npm run deploy
   npx wrangler secret put DISCORD_WEBHOOK
   npx wrangler secret put DISCORD_CLIENT_SECRET
   npx wrangler secret put OWNER_KEY
   ```

3. Put the same owner key in `~/.claude/routing-status/owner-key` on your own machine, and the worker's address in `RELAY` in `hooks/relay.ts`. `ROUTING_STATUS_RELAY` overrides that address for a local test.
4. Run `/routing setup` yourself, then `/routing test` for a test alert. It looks like a real one and pings you, but not the role. `/routing stats` tells you how many people are signed in (`GET /v1/stats`, with the owner key): numbers only.

A sign-in is deleted when its computer disconnects or removes the mod, and when it hasn't checked in for 30 days. Messages in Discord are never deleted.

## Release a new version of the mod

The relay also hands out the mod. Raise `version` in `.claude-plugin/plugin.json`, then `npm run deploy`: it packs the mod's own files into a zip and lists it in `marketplace.json`, both in `public/`. `routing-status.zip` is always the latest, for uploading to claude.ai by hand.

People on the web get the mod from this repository itself, as a marketplace. So push to `main` together with a deploy: a new version number there is a release too. Without a new version number, nobody gets the update.

## Change

`wrangler.jsonc` holds the role, the limits and `PUBLIC_MODE`. If something goes wrong, set it to `post` (nobody but you is pinged) or `off`, then deploy again.

`npm run images` draws the alert pictures into `public/`; `npm run deploy` does it for you. Their time zone is `TIME_ZONE` in `art/pictures.ts`. The worker only stamps the routing ID and the time into them (`src/stamp.ts`). The models are listed in `src/message.ts`; for any other model the alert shows the same words as text.

Tests: `npm test`
