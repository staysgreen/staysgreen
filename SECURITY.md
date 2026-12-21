# Security Policy

## Supported versions

StaysGreen is pre-1.0. Security fixes are applied to the latest release on
`main`; older tags are not maintained. Self-hosters should track `main` or the
latest release.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/staysgreen/staysgreen/security/advisories/new)
or by e-mail to **security@staysgreen.com**. Include:

- A description of the issue and its impact
- Steps to reproduce (proof of concept if possible)
- Affected version or commit
- Any suggested fix or mitigation

You can expect an acknowledgement within a few business days. We will
investigate, keep you informed, and credit you in the advisory unless you ask
us not to. Please give us a reasonable window to release a fix before any
public disclosure.

## Scope

In scope:

- Authentication and session handling (JWT, cookies, OAuth, invites, MCP tokens, TOTP two-factor auth, recovery codes and pending login challenges)
- Workspace isolation and authorization bypasses
- SQL injection, XSS, SSRF and command injection
- Secret leakage, unsafe defaults and Docker image issues
- Status-page data exposure

Out of scope:

- Vulnerabilities in dependencies without a demonstrated impact on StaysGreen
  (report them upstream; we still appreciate a heads-up)
- Denial of service through intentionally expensive monitor configurations
- Issues that require a compromised host, database or SMTP server
- Missing security headers on deployments that are not behind a reverse proxy
  (see the self-hosting guide)

## Hardening checklist for self-hosters

- Set a strong, unique `JWT_SECRET` (at least 32 random bytes).
- Use a strong `POSTGRES_PASSWORD`; do not expose PostgreSQL or Redis ports
  publicly.
- Terminate TLS at a reverse proxy and set `COOKIE_SECURE=true` (the default
  in production).
- Keep `STATUSPAGE_PUBLIC_URL` on HTTPS.
- Restrict `PRIMARY_STATUSPAGE_DOMAINS` to hosts you control.
- Back up the database and test restores. TOTP secrets are stored in the
  database so recovery codes/challenges are hash-only; restrict database access
  and protect backups.
- Encourage users to enable two-factor authentication (Account → Security) and
  store recovery codes offline. Recovery codes are single-use; pending login
  challenges expire after 5 minutes and lock after 5 failed attempts.
- Password reset uses single-use hashed e-mail tokens, revokes every session
  and never issues a session or disables 2FA — signing in again still requires
  the 2FA challenge. Password changes require an authenticated session and
  likewise never bypass or disable 2FA.
- If exposing the API directly, consider reverse-proxy rate limiting on
  `/v1/auth/*` (in particular `/v1/auth/2fa/verify` and `/v1/auth/login`) for
  multi-instance deployments.
- Keep the images and dependencies up to date.
- If MCP is enabled: serve `MCP_PUBLIC_URL` over HTTPS, create least-privilege
  tokens (avoid `danger:write`/`secrets:read` unless needed), review and revoke
  tokens/connected apps in Settings, and rate-limit `/mcp` and `/oauth/*` at
  the reverse proxy for multi-instance deployments.
