# Backups

`.github/workflows/backup.yml` runs nightly (and on manual dispatch) and writes to the private R2 bucket `prejemesi-backups`:

| Prefix | Content | Retention |
| --- | --- | --- |
| `database/YYYY/MM/<timestamp>.dump.gpg` | `pg_dump` custom-format dump of production, GPG-encrypted | Locked for 30 days, then expired (bucket lock and lifecycle rules) |
| `images/` | Copy of `prejemesi-images`, synced without deletions | Kept, so deleted images stay recoverable |

Neon's own instant restore covers only the Free plan's short history window; these backups are the copy that survives a bad change noticed later or the loss of the Neon project. The workflow can neither change production nor erase recent backups: it dumps with a read-only database role, reads images with a read-only token, and a bucket lock keeps each dump for 30 days. Only the public key is in GitHub and the private key is kept offline, so neither GitHub nor a leaked token can read a dump.

The workflow fails if any setting is missing, the dump cannot be listed by `pg_restore`, or an upload fails; GitHub emails the failure, but nothing alerts on a run that never starts. GitHub disables scheduled workflows of a public repository after 60 days without activity, and a private repository on the Free plan ignores environment secrets (as for the production deploy), so recheck the Actions tab after either change.

## One-time setup

1. **Encryption key** (on your computer; keep the private key in your password manager, never in the repository or GitHub):

    ```bash
    gpg --quick-gen-key 'prejemesi backups' default default never
    gpg --armor --export 'prejemesi backups' > backup-public.asc
    gpg --armor --export-secret-keys 'prejemesi backups' > backup-private.asc
    ```

2. **Read-only database role**: in the Neon SQL editor of the production database, with a long random password:

    ```sql
    CREATE ROLE prejemesi_backup WITH LOGIN PASSWORD '<password>';
    GRANT pg_read_all_data TO prejemesi_backup;
    ```

    Its direct (non-`-pooler`) URL is `postgresql://prejemesi_backup:<password>@<direct host>/<database>?sslmode=require`.

3. **Bucket and retention**:

    ```bash
    pnpm exec wrangler r2 bucket create prejemesi-backups
    pnpm exec wrangler r2 bucket lock add prejemesi-backups keep-database-dumps database/ --retention-days 30
    pnpm exec wrangler r2 bucket lifecycle add prejemesi-backups expire-database-dumps database/ --expire-days 31
    ```

    Then in Cloudflare → R2 → Manage API tokens, create two tokens: **Object Read & Write** limited to `prejemesi-backups`, and **Object Read only** limited to `prejemesi-images`.

4. **GitHub `backup` environment**, admitting only `dev`, where scheduled runs execute:

    ```bash
    gh api -X PUT repos/MartinoPolo/prejemesi/environments/backup --input .github/deployment-environment.json
    gh api -X POST repos/MartinoPolo/prejemesi/environments/backup/deployment-branch-policies -f name=dev -f type=branch
    gh secret set BACKUP_DATABASE_URL --env backup --repo MartinoPolo/prejemesi
    gh secret set BACKUP_R2_ACCESS_KEY_ID --env backup --repo MartinoPolo/prejemesi
    gh secret set BACKUP_R2_SECRET_ACCESS_KEY --env backup --repo MartinoPolo/prejemesi
    gh secret set IMAGES_R2_ACCESS_KEY_ID --env backup --repo MartinoPolo/prejemesi
    gh secret set IMAGES_R2_SECRET_ACCESS_KEY --env backup --repo MartinoPolo/prejemesi
    gh variable set BACKUP_PUBLIC_KEY --env backup --repo MartinoPolo/prejemesi < backup-public.asc
    ```

    The workflow also reads the existing `CLOUDFLARE_ACCOUNT_ID` repository variable.

5. Run **Backup (production)** from the Actions tab, then do the restore drill below. Delete `backup-public.asc` and `backup-private.asc` once the private key is stored.

When production moves to a newer PostgreSQL major version, raise `POSTGRES_CLIENT_MAJOR_VERSION` in the workflow; `pg_dump` refuses a newer server.

## Restore drill

Do this after setup and occasionally afterwards. It restores into the local Docker database (`pnpm db:start`), using its PostgreSQL 17 tools.

1. Take the newest key from the latest run's summary, or from R2 → `prejemesi-backups` → `database/`:

    ```bash
    pnpm exec wrangler r2 object get prejemesi-backups/<key> --remote --file backup.dump.gpg
    gpg --import backup-private.asc   # only on a machine without the key
    gpg --decrypt --output backup.dump backup.dump.gpg
    ```

2. Restore into a scratch database and compare row counts with production (for example `user`, `wishlist`, `gift`, `reservation` in the Neon SQL editor):

    ```bash
    docker compose --project-name prejemesi exec -T db createdb -U root restore_check
    docker compose --project-name prejemesi exec -T db pg_restore -U root --no-owner --no-privileges --exit-on-error --dbname=restore_check < backup.dump
    docker compose --project-name prejemesi exec -T db psql -U root -d restore_check -c 'select (select count(*) from "user") as users, (select count(*) from wishlist) as wishlists, (select count(*) from gift) as gifts'
    docker compose --project-name prejemesi exec -T db dropdb -U root restore_check
    ```

3. Delete `backup.dump` and `backup.dump.gpg`: they hold real user data.

## Restoring production

1. Within Neon's restore window, prefer Neon's instant restore (console → Backup & Restore).
2. Otherwise create a new Neon branch or database and restore the decrypted dump into it with a `pg_restore` at least as new as the dump (for example `docker run --rm -i postgres:17 pg_restore …` reading the dump from standard input), `--no-owner --no-privileges --exit-on-error --dbname=<direct owner URL>`. Point production at it: `pnpm exec wrangler hyperdrive update <production Hyperdrive id> --connection-string=<direct URL>`, the `PRODUCTION_DATABASE_URL` secret ([DEPLOYMENT.md](DEPLOYMENT.md#the-production-environment)), the target fingerprint pinned in `scripts/migrate-prod.ts`, and `BACKUP_DATABASE_URL` after re-creating the backup role there.
3. Restore images by copying `prejemesi-backups/images/` back into `prejemesi-images` (`aws s3 sync` through a local directory, or `rclone`), with a temporary token that can write to the image bucket.
