# Deploy on one server

Status: **prepared, not yet run on a real server.** The Compose file passes `docker compose config`; the images were built earlier (see `docs/operations.md`), but this whole setup has not been started end to end. Treat the first run as a test and fix what you find.

What you get: one Ubuntu server, Docker, the services of `infra/docker-compose.prod.yml` (web, API, worker, PostgreSQL with PostGIS, Valkey, SeaweedFS, Caddy for HTTPS). Only ports 80 and 443 are open.

## Before you start

1. A server (Ubuntu 24.04, 2 vCPU, 4 GB RAM or more) in a US location, and its IP address.
2. A domain with an **A record** (for example `app.example.com`) pointing to that IP.
3. At the sign-in provider (ZITADEL, `docs/dev-setup-zitadel.md`): add `https://app.example.com/auth/callback` as redirect URI and `https://app.example.com/` as post-logout URI.
4. An SMTP account for e-mail (optional at first).

## Steps

```bash
# on the server, as a user with sudo
curl -fsSL https://get.docker.com | sh
sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
git clone https://github.com/pilzerx3-droid/loadlane.git && cd loadlane
cp .env.production.example .env.production
nano .env.production            # fill in every value
nano infra/seaweedfs/s3.json    # replace the development keys, same values as in .env.production
docker compose --env-file .env.production -f infra/docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f infra/docker-compose.prod.yml ps
```

The first build takes several minutes. Then open `https://app.example.com`.

## Check

- `docker compose ... ps` shows every service running, `migrate` exited with code 0.
- The sign-in page loads over HTTPS, and signing in returns to the app.
- Create an organization at `/onboarding`, then a transport. Upload a document to check storage.

## Update

```bash
git pull
docker compose --env-file .env.production -f infra/docker-compose.prod.yml up -d --build
```

Migrations run automatically before the API and worker start. Take a backup first (`docs/operations.md`).

## Not covered yet

- Automatic backups (use the server provider's backup option and the dump command in `docs/operations.md`).
- Monitoring and alerts.
- More than one server, or a managed database.
- The legal texts and retention periods (product owner).
