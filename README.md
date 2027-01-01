# <img src="relay/art/avatar-round.svg" width="48" height="48" align="center" alt=""> routing-status

A Claude Code mod that shows when Anthropic routes you to a different model variant, and mentions you on Discord when it happens.

![Opus 5.5 is routing to faeb107f](relay/art/example.png)

## A routing ID is not proof

Claude Code sometimes gets a routing ID for your model. Many of these IDs still lead to the standard model: 5 of the first 10 we saw did.

So the mod runs an **effort test**. It asks the model for its reasoning effort number at `xhigh`, with the routing ID and without it. Each model has its own normal number. For Opus 5.5, it was 40:

| With the ID | Without it | Result |
| --- | --- | --- |
| 25 | 40 | **Routed.** A different variant is answering. |
| 40 | 40 | **Not routed.** No alert. |

The same answer has to come back twice. The test runs only for a model that has a routing ID, again every 6 hours, and usually takes four tiny requests (about 500 tokens in all).

## Install

1. Join the **Dev Mode** Discord server, where the alerts are posted: [discord.gg/devmode](https://discord.gg/devmode)
2. On [claude.ai](https://claude.ai/customize/plugins), open **Customize > Plugins**, choose **Add > Add marketplace**, enter `Legit4K/routing-status` and turn on the mod. It then works on the web and in every terminal where you are signed in, and updates itself.
3. Start Claude Code, run `/routing setup` and sign in with Discord. You will be mentioned whenever you are routed or de-routed. If the command isn't there yet, start one more session.

You can skip step 3. Claude Code says `routed to Opus Next` or `not routed to Opus Next` either way. The sign-in is once per computer.

### Claude Code on the web

The web is routed separately from the terminal, and alerts from there say "Claude Code Web". It needs two settings, both in your cloud environment:

- **Network access:** allow the domain `routing-status.voxelbench.workers.dev`.
- **Environment variables:** save the key that `/routing setup` gives you there, so that later sessions stay connected.

Type the commands in full, since the web doesn't suggest them. Without the sign-in, nothing is posted about your web sessions.

### In the terminal only

If you use an API key or don't want the mod on claude.ai, install it in Claude Code instead:

```
/plugin install routing-status --marketplace https://routing-status.voxelbench.workers.dev/marketplace.json
```

It doesn't update itself then. To turn that on, once, type `/plugin`, go to the **Marketplaces** tab with the → key, choose `legit-mods` and **Turn on auto-update**.

## Commands

| Command | What it does |
| --- | --- |
| `/routing` | Shows the routing of each model |
| `/routing setup` | Connects your Discord |
| `/routing disconnect` | Undoes that. Removing the mod does too |

## What is sent to us

**The mod reports routings to a channel in Dev Mode, and this cannot be turned off.** A report holds the model, the routing ID and the two effort numbers. It never holds your prompts, your code or your Claude account.

- **Signed in with Discord:** the channel mentions you by name, each time you are routed or de-routed. We keep your Discord ID and your last alert for each model, and nothing else of your account. Both are deleted when you disconnect, remove the mod or turn it off, and after 30 days without using it. To know that, the mod checks in with our relay once a day. Alerts already posted stay in the channel.
- **Not signed in:** you appear as "Public user", and only for the terminal. The mod tells you this on first run and sends nothing for the next 10 minutes.

Our relay runs on Cloudflare, which sees your IP address as any website would; we don't store it. If you don't want any of this, uninstall the mod.

## Good to know

- Opus, Fable and Sonnet are all checked, once a minute, while Claude Code is open. The status line is about the model you have selected.
- Haiku isn't covered, because it doesn't state its effort number.
- This is an unofficial project and not affiliated with Anthropic.

## License

Free to use, also at work. You may read the code, but not change it or pass on copies, so this is not open source. The terms are in [LICENSE](LICENSE): PolyForm Strict 1.0.0 with an extra permission for commercial use.
