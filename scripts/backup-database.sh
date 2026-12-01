#!/usr/bin/env bash
# Writes an encrypted custom-format dump of DATABASE_URL to the path given as the only
# argument. It encrypts to the public key in BACKUP_PUBLIC_KEY_FILE, so the machine taking
# backups can never read one. Runbook: docs/BACKUPS.md.
set -euo pipefail

if [ "$#" -ne 1 ]; then
	echo "Usage: DATABASE_URL=... BACKUP_PUBLIC_KEY_FILE=... $0 <output.dump.gpg>" >&2
	exit 2
fi
: "${DATABASE_URL:?DATABASE_URL must be set}"
: "${BACKUP_PUBLIC_KEY_FILE:?BACKUP_PUBLIC_KEY_FILE must be set}"

output_file="$1"
work_directory="$(mktemp -d)"
trap 'rm -rf "$work_directory"' EXIT
dump_file="$work_directory/database.dump"

pg_dump --format=custom --dbname="$DATABASE_URL" --file="$dump_file"
# A dump pg_restore cannot list would only be discovered during a restore.
pg_restore --list "$dump_file" > /dev/null
gpg --batch --yes --trust-model always --recipient-file "$BACKUP_PUBLIC_KEY_FILE" \
	--output "$output_file" --encrypt "$dump_file"
