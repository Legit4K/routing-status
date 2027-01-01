# <img src="relay/art/avatar-round.svg" width="48" height="48" align="center" alt=""> routing-status

A Claude Code mod that shows when Anthropic routes you to a new model checkpoint, and mentions you on Discord when it happens.

![Opus 5.5 is routing to faeb107f](relay/art/example.png)

## A routing ID is not proof

Claude Code sometimes gets a routing ID for your model. Many of these IDs still lead to the standard model: 5 of the first 10 we saw did.

So the mod runs an **effort test**. It asks the model for its reasoning effort number at `xhigh`, with the routing ID and without it. Each model has its own normal number. For Opus 5.5, it was 40:

| With the ID | Without it | Result |
| --- | --- | --- |
| 25 | 40 | **Routed.** A new checkpoint is answering. |
| 40 | 40 | **Not routed.** No alert. |

The same answer has to come back twice. The test runs only for a model that has a routing ID, again every 6 hours, and usually takes four tiny requests (about 500 tokens in all).

## Install

1. Join the **Dev Mode** Discord server, where the alerts are posted: [discord.gg/devmode](https://discord.gg/devmode)
2. On [claude.ai](https://claude.ai/customize/plugins), open **Customize > Plugins**, choose **Add > Add marketplace**, enter `Legit4K/routing-status` and turn on the mod
3. Start Claude Code, run `/routing setup` and sign in with Discord.

You will be mentioned whenever you are routed or de-routed. If the command isn't there yet, start one more session.

You can skip step 3. Claude Code still says `routed to Opus Next` or `not routed to Opus Next` (on the web just `not routed`), but no alerts are posted about you. The sign-in is once per computer, and the web can share it.

### Claude Code on the web

The web is routed separately from the terminal, and alerts from there say "Claude Code Web". After you sign in, `/routing setup` offers a key for it. On [claude.ai/code](https://claude.ai/code), click **Cloud > Edit environment** below the chatbox and save two things once:

- **Environment variables:** the key.
- **Network access:** allow the domain `routing-status.voxelbench.workers.dev`.

Once you are signed in, the terminal watches the web too. It tells you when a new routing ID shows up there, and posts when a routing has ended. To confirm a new ID, open a web session.

`/routing web` gives you the key again. On the web, type the commands in full, since it doesn't suggest them.

### More than one Claude account

You can use the same Discord for all of them. Give each account a name of up to 6 characters, such as `main`. Its alerts then say `Legit (main)`, and everything is kept apart from your other accounts.

- **On each computer:** sign in with `/routing setup`, then run `/routing profile main` with the name of the account you use there.
- **On the web:** each account needs its own key. Run `/routing web` on the computer that uses the same account, or sign in from a web session of that account and name it there.

### In the terminal only (CLI)

If you use an API key or don't want the mod on claude.ai, install it in Claude Code instead:

```
/plugin install routing-status --marketplace Legit4K/routing-status
```

To enable Auto updates, type `/plugin`, go to **Marketplaces** tab with → key, choose `legit-mods` and **Turn on auto-update**.

## Commands

| Command | What it does |
| --- | --- |
| `/routing` | Shows the routing of each model |
| `/routing setup` | Connects your Discord |
| `/routing web` | Gives you the key for the web |
| `/routing watch here` | Moves the background checks to this computer. With `all` instead of `here`, each computer does its own |
| `/routing profile main` | Names the Claude account you use here. `off` removes the name |
| `/routing disconnect` | Signs you out, here or everywhere. Removing the mod does too, for that computer |

## What is sent to us

**Nothing, unless you sign in with Discord.** If you do, the mod reports your routings. A report holds the model, the routing ID and the two effort numbers. It never holds your prompts, your code or your Claude account.

The **#routing** channel then mentions you by name, each time you are routed or de-routed. We keep your Discord ID and display name, your profile names, your last alert for each model and which of your computers does the checks. We keep nothing else of your account. All of it is deleted once you have disconnected or removed the mod everywhere, and after 30 days without using it. The web key counts separately; `/routing disconnect all` covers everything. To know that, the mod checks in with our relay, at most once an hour. Alerts already posted stay in the channel.

Our relay runs on Cloudflare, which sees your IP address as any website would; we don't store it.

## Good to know

- Opus, Fable and Sonnet are all checked, once a minute, while Claude Code is open.
- Several computers? The first one you sign in on does the checks. The others only look at the model you use there, and take over if the first is silent for two hours.
- Haiku isn't covered, because it doesn't state its effort number.
- This is an unofficial project and not affiliated with Anthropic.

## License

Free to use, also at work. You may read the code, but not change it or pass on copies, so this is not open source. The terms are in [LICENSE](LICENSE): PolyForm Strict 1.0.0 with an extra permission for commercial use.
