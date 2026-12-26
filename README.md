# NINA

A training simulation of RAYEN, the clinical record system of Chilean primary
care: patients, agenda, encounters, odontogram, immunizations and pharmacy. It
is for practice with **simulated patients only**, and it runs on your own
machine at `https://localhost:3001`.

| Part            | What it is                                                  |
| --------------- | ----------------------------------------------------------- |
| `apps/api`      | NestJS API on PostgreSQL and Redis. It also serves the app. |
| `apps/frontend` | Next.js app, built as static files                          |
| `packages/`     | Shared UI and lint and TypeScript settings                  |

## Requirements

- Node.js 24 (what CI uses) and npm 11
- Docker with Compose
- OpenSSL
- Linux with bash: the commands below assume it

## Quick start

Run everything from the repository root.

### 1. Install

```sh
npm ci
```

### 2. Keys and settings

Keep them outside the repository. This writes them once to `~/.config/nina`:

```sh
mkdir -p ~/.config/nina && chmod 700 ~/.config/nina

# The certificate of https://localhost:3001 and its key
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout ~/.config/nina/tls-key.pem -out ~/.config/nina/tls-cert.pem

# The key that signs sessions; it must not be the certificate's key
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 \
  -out ~/.config/nina/signing-key.pem

cat > ~/.config/nina/env.sh <<EOF
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export RABBITMQ_DEFAULT_PASS=$(openssl rand -hex 24)
export DATABASE_URL="postgresql://nina_admin:\$POSTGRES_PASSWORD@127.0.0.1:5432/nina_db?schema=public"
export NINA_TLS_CERT_FILE="$HOME/.config/nina/tls-cert.pem"
export NINA_TLS_KEY_FILE="$HOME/.config/nina/tls-key.pem"
export NINA_SIGNING_KEY_FILE="$HOME/.config/nina/signing-key.pem"
export NINA_AUTH_ISSUER=nina-local
export NINA_AUTH_AUDIENCE=nina-browser
export NINA_AUTH_ACCESS_SECONDS=900
export NINA_AUTH_REFRESH_SECONDS=2592000
export NINA_AUTH_JSON_MAX_BYTES=4096
export NINA_AUTH_JSON_TIMEOUT_MS=5000
export NINA_AUTH_ATTEMPT_WINDOW_MS=60000
export NINA_AUTH_ATTEMPTS_PER_USER=10
export NINA_AUTH_ATTEMPTS_GLOBAL=100
export NINA_AUTH_TRACKED_USERS=100
EOF
```

Load them in every terminal you use for NINA:

```sh
source ~/.config/nina/env.sh
```

### 3. Database and Redis

```sh
docker compose up -d --wait postgres redis
npm --workspace @nina/api exec -- prisma generate --schema prisma/schema.prisma
npm --workspace @nina/api exec -- prisma migrate deploy --schema prisma/schema.prisma
```

If port 5432 is taken (a PostgreSQL installed on the machine, for example),
change the left side of the `postgres` port in `docker-compose.yml`, and the port
of `DATABASE_URL` to match.

### 4. Build

```sh
npm --workspace @nina/api run build
npm --workspace @nina/frontend run build:static
```

### 5. Create the first account

NINA has no screen or command to create accounts yet, so write the first one
into the database. The password needs 15 to 128 characters; the role is `ADMIN`,
`INSTRUCTOR` or `STUDENT`.

```sh
read -rsp 'Password: ' NINA_PASSWORD && echo
(cd apps/api && NINA_PASSWORD="$NINA_PASSWORD" NINA_USERNAME=admin NINA_ROLE=ADMIN node -e '
  const { PrismaClient } = require("@prisma/client");
  const { hashPassword } = require("./dist/modules/auth/password-hash");
  const { canonicalizeUsername } = require("./dist/modules/auth/username");
  (async () => {
    const prisma = new PrismaClient();
    const { username, role } = await prisma.user.create({
      data: {
        username: canonicalizeUsername(process.env.NINA_USERNAME),
        passwordHash: await hashPassword(process.env.NINA_PASSWORD),
        role: process.env.NINA_ROLE,
      },
    });
    console.log(`Created ${role} ${username}`);
    await prisma.$disconnect();
  })();
')
unset NINA_PASSWORD
```

### 6. Start

```sh
npm --workspace @nina/api run start:prod
```

Open <https://localhost:3001/app/patients> and sign in. The other screens are
`/app/agenda` and `/app/pharmacy`.

## Demonstration data

Optional. It fills an empty database with families, patients, appointments,
encounters, medications and prescriptions, with `admin` as the professional:

```sh
npm --workspace @nina/api run seed -- --professional admin \
  --anchor "$(date -d 'next monday -7 days' +%F)"
```

`--anchor` puts the upcoming agenda on this week. The options and what the seed
refuses are in [the API README](apps/api/README.md#synthetic-population-seed).

## Trust the certificate

Without this the browser warns on every visit. For Chromium and Chrome on Linux,
with `certutil` (package `nss` or `libnss3-tools`):

```sh
mkdir -p ~/.pki/nssdb
certutil -d sql:$HOME/.pki/nssdb -A -n nina-localhost -t "C,," \
  -i ~/.config/nina/tls-cert.pem
```

Restart the browser. To undo it:
`certutil -d sql:$HOME/.pki/nssdb -D -n nina-localhost`.

## Day to day

| To                | Run                                                             |
| ----------------- | --------------------------------------------------------------- |
| Start again       | `source ~/.config/nina/env.sh`, then steps 3 (first line) and 6 |
| Apply new changes | `npm ci`, the two `prisma` lines of step 3, then steps 4 and 6  |
| Stop the services | `docker compose stop` (the data stays)                          |
| Delete all data   | `docker compose down -v` (cannot be undone)                     |

Publishing dispensing events to RabbitMQ is optional and the app works without
it: see [prescription-dispensed events](docs/prescription-dispensed-events.md).

## Verify a change

| What              | Commands                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| API               | `npm --workspace @nina/api test`, `npm --workspace @nina/api run lint`, `npm --workspace @nina/api run build`                       |
| Frontend          | `npm --workspace @nina/frontend test`, `npm --workspace @nina/frontend run lint`, `npm --workspace @nina/frontend run build:static` |
| In a real browser | `node apps/api/scripts/verify-odontogram-postgres.cjs --suite=simulation-real`, after both builds                                   |

The browser test needs Chromium, `certutil`, the `postgres:15-alpine` image
(`docker pull postgres:15-alpine`) and a free port 3001. It uses its own
database, keys and browser profile.

The database specs are skipped unless asked for. **Point them at a database you
can throw away**: they write rows, and some cannot be deleted.

```sh
export DATABASE_URL='postgresql://nina:nina@127.0.0.1:55432/nina_db_specs?schema=public'
docker run -d --rm --name nina-specs -e POSTGRES_USER=nina -e POSTGRES_PASSWORD=nina \
  -e POSTGRES_DB=nina_db_specs -p 127.0.0.1:55432:5432 postgres:15-alpine
until docker exec nina-specs pg_isready -h 127.0.0.1 -U nina; do sleep 1; done
npm --workspace @nina/api exec -- prisma migrate deploy --schema prisma/schema.prisma
NINA_APPOINTMENTS_LIVE_TESTS=1 NINA_APPOINTMENTS_TEST_DATABASE_URL="$DATABASE_URL" \
  npm --workspace @nina/api test -- --runInBand '\.db\.spec\.ts$' 'appointments\.live\.spec\.ts$'
docker stop nina-specs
```

Redis must be running (step 3). Run this in its own terminal, so the
`DATABASE_URL` of the specs does not stay in the one you start NINA from.

## When it does not start

| Message                                      | Check                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Invalid local authentication configuration` | `env.sh` is loaded, the certificate is current and names `localhost`, and the signing key is not the certificate's |
| `prisma migrate deploy` answers `P1000`      | The database keeps the password it was first created with: put that one in `env.sh`                                |
| `Local API cannot reach the database`        | `docker compose ps` shows `postgres` healthy, on the port of `DATABASE_URL`                                        |
| `Local HTTPS API port is already in use`     | Nothing else listens on 3001                                                                                       |
| A page answers that it is unavailable        | The frontend was built with `build:static`, not `build`                                                            |

## More

- [API README](apps/api/README.md): routes, access rules and the history of each decision
- [`docs/`](docs/): one document per feature, with the rules and the assumptions
