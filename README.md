# CareRide

CareRide helps organization staff arrange rides for clients and volunteer drivers claim ride requests.

![MIT License](https://badgen.net/badge/license/MIT/blue)
![Discover](https://badgen.net/badge/stage/discover/orange)

<!--
Other 4D cycle badges
![Discern](https://badgen.net/badge/stage/discern/gray)
![Develop](https://badgen.net/badge/stage/develop/blue)
![Demonstrate](https://badgen.net/badge/stage/demonstrate/green)
-->

The repository contains an Express API in `backend/`, a React/Vite frontend in
`react-web-careride/`, and shared API contracts in `packages/api-contracts/`.

## 📋 Requirements

- Node.js **26.1.0** and npm **11.13.0** (the versions used in CI).
- Docker with its engine running for the local PostgreSQL/PostGIS container below.
  You can also use an existing local PostgreSQL installation with PostGIS available.
- Available local ports: **5432** for PostgreSQL, **3000** for the API, and
  **5173** for the frontend.

## 🚀 Getting Started

Run the following commands from the repository root unless noted otherwise.
Local development uses PostgreSQL configured through `.env`; no Google Cloud SQL
instance, cloud credentials, or Cloud SQL Auth Proxy is needed.

### 1. Install the workspace dependencies

```sh
npm ci
```

This installs the locked dependencies for all workspaces.

### 2. Start local PostgreSQL with PostGIS

#### Option: Docker image
The schema requires both the `postgis` and `pgcrypto` extensions. A plain
PostgreSQL image without PostGIS is not sufficient. This uses the same image as
the database integration tests:

```sh
docker run --name careride-postgres \
  --platform linux/amd64 \
  -e POSTGRES_USER=careride \
  -e POSTGRES_PASSWORD=careride \
  -e POSTGRES_DB=careride \
  -p 127.0.0.1:5432:5432 \
  -v careride-postgres-data:/var/lib/postgresql \
  -d postgis/postgis:18-3.6
```

The credentials above are for this local development database. The named volume
preserves data when the container stops. On Apple Silicon, Docker must support
amd64 emulation for this image.

Check readiness before initializing the schema; repeat until it reports
`accepting connections`:

```sh
docker exec careride-postgres pg_isready -U careride -d careride
```

#### Option:Local Postgres installation
If PostgreSQL is already installed locally, create a `careride` database and user
instead, and make sure that user can create the `postgis` and `pgcrypto`
extensions. Use its connection details in the next step.

### 3. Configure the backend in the root `.env`

For a fresh checkout, copy the example file. If `.env` already exists, edit it
instead of overwriting it:

```sh
cp .env.example .env
```

Set these values in the repository-root `.env`:

```dotenv
DATABASE_URL=postgres://careride:careride@localhost:5432/careride
PORT=3000
JWT_SECRET=replace-with-a-generated-local-secret
```

The general form of `DATABASE_URL` is:

```dotenv
DATABASE_URL=postgres://<username>:<password>@<host>:<port>/<database>
```

Replace each placeholder (including the angle brackets):

- `<username>`: the PostgreSQL user, such as `careride`.
- `<password>`: that user's password.
- `<host>`: the database hostname or IP address, such as `localhost`.
- `<port>`: the PostgreSQL port, usually `5432`.
- `<database>`: the database name, such as `careride`.

URL-encode special characters in the username and password, such as `@` as `%40`
and `#` as `%23`.

Generate a local JWT secret and paste the output as the `JWT_SECRET` value:

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

The backend and database setup command load the root `.env` automatically.
Keep `INSTANCE_CONNECTION_NAME` unset and remove any `/cloudsql/...` values from
`POSTGRES_HOST` or `DB_HOST` in your environment files and shell; Cloud SQL socket
settings take priority over `DATABASE_URL`. Keep local backend settings in the
root `.env` to avoid conflicting values in `backend/.env` or exported shell
variables. The `.env` files are ignored by Git; keep secrets out of commits.

### 4. Connect the frontend to the local API

Create or edit `react-web-careride/.env.local` with:

```dotenv
VITE_API_URL=http://localhost:3000
```

Vite reads this file from the frontend workspace. Without `VITE_API_URL`, the
frontend uses in-browser demo data rather than the API and PostgreSQL. If you
change the backend port, update this URL too. Restart the dev servers after
changing environment files. Only put browser-visible configuration in `VITE_*`
variables; database credentials and the JWT secret belong in the root `.env`.

### 5. Initialize the database and demo accounts

```sh
npm run db:setup --workspace=backend
```

This applies `backend/db/001_schema.sql` to a fresh database and seeds Belkin
Communities of Hope, staff, drivers, clients, addresses, and a completed ride.
It skips the initial schema if the organizations table already exists and skips
seeding if any organization exists; it does not migrate an older schema.

Use either of these seeded accounts to sign in, with password `CareRideDemo1`:

- Staff: `alvin.demo@careride.local`
- Driver: `olive.demo@careride.local`

### 6. Run the development servers

```sh
npx --no-install turbo run dev
```

Open the frontend at [http://localhost:5173](http://localhost:5173) (or the URL
printed by Vite if that port is occupied). The API runs at
[http://localhost:3000](http://localhost:3000). Both servers watch for code changes.

Verify that the API can reach PostgreSQL:

```sh
curl http://localhost:3000/health
```

A healthy response is `{"status":"ok","database":"ok"}`. This checks database
connectivity; signing in with a seeded account also checks the initialized schema
and the frontend-to-API connection.

To run only one workspace, use either command:

```sh
npx --no-install turbo run dev --filter=backend
npx --no-install turbo run dev --filter=react-web-careride
```

Stop the dev servers with **Ctrl+C**. Stop and restart the existing database
container without recreating it:

```sh
docker stop careride-postgres
docker start careride-postgres
```

On subsequent sessions, start the existing container and run the dev servers;
dependency installation and database initialization are only needed when relevant
dependencies or setup change.

### Development checks

```sh
# Default fast test suites
npm test

# Database integration tests (Docker must be running)
npm run test:integration
```

Integration tests create isolated PostGIS containers; they do not use or require
the development database configured in `.env`. See
[PostgreSQL documentation](docs/POSTGRES.md#database-integration-tests) for details.

### [Code of Conduct][code]

We have adopted a Code of Conduct that we expect project participants to adhere to.
Please read the [full text][code] so that you can understand what actions will and will not be tolerated.

[code]: https://github.com/FaithTechGlobalLabs/.github/blob/main/CODE_OF_CONDUCT.md


## 📄 License
Project is MIT licensed, as found in the [LICENSE][license] file.

[license]: ./LICENSE
