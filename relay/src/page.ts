// The few pages a person sees while signing in.

import { INVITE } from '../../hooks/alert.ts'

const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}): Response {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · routing-status</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #121314; color: #c9cdd1; font: 17px/1.55 system-ui, sans-serif }
  main { max-width: 40rem; padding: 2rem 1.5rem; text-align: center; text-wrap: balance }
  h1 { margin: 0 0 1rem; color: #f4f5f5; font-size: 1.7rem; line-height: 1.25 }
  .code { display: block; margin: 1.25rem 0; color: #10b981; font: 700 2.4rem/1 ui-monospace, monospace; letter-spacing: .18em; text-indent: .18em }
  a.button { display: inline-block; margin-top: .75rem; padding: .7rem 1.2rem; border-radius: .6rem; background: #10b981; color: #06281d; font-weight: 600; text-decoration: none }
  a.button:focus-visible { outline: 3px solid #f4f5f5; outline-offset: 3px }
  small { display: block; max-width: 28rem; margin: 1.5rem auto 0; color: #9ba1a7 }
</style>
<main>
<h1>${title}</h1>
${body}
</main>
</html>`

  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

const join = `<a class="button" href="https://${INVITE}">Join Dev Mode</a>`

/** The code ties this page to the person's own terminal: a link sent by someone else shows another one. */
export const askPage = (code: string, next: string, cookie: string) =>
  page(
    'Connect your Discord',
    `<p>Your Claude Code should show this code:</p>
<strong class="code">${escape(code)}</strong>
<p>If it shows another one, or you didn't run <b>/routing setup</b>, close this page.</p>
<a class="button" href="${escape(next)}">Continue with Discord</a>
<small>When you are routed or de-routed, you will be mentioned publicly in the Dev Mode server. Of your account we keep only the Discord ID, until you disconnect, remove the mod or don't use it for 30 days.</small>`,
    200,
    { 'set-cookie': cookie },
  )

export const donePage = (name: string) =>
  page('You are connected', `<p>Hi <b>@${escape(name)}</b>! Go back to Claude Code, it knows already.</p>
<p>Your alerts are posted in Dev Mode, so join it to see them.</p>
${join}`)

export const declinedPage = () => page('Not connected', '<p>Nothing was saved. You can close this page, or run <b>/routing setup</b> to try again.</p>')

export const expiredPage = () => page('This link no longer works', '<p>Run <b>/routing setup</b> in Claude Code for a new one.</p>', 410)

export const failedPage = () => page('Discord did not answer', '<p>Run <b>/routing setup</b> in Claude Code to try again.</p>', 502)
