# Day 09: Webhooks → Payment Processor

Part of my series **21 Days of Advanced Backend & System Design**.

A fake payment provider and a merchant shop, as two separate services. The provider calls the shop when a payment changes, and keeps trying until the shop confirms. You can break the shop with buttons and watch each order still get paid exactly once.

> **Everything here is simulated.** No real money, no real cards, no real payment company.

<!-- ====== PUT YOUR VIDEO LINK HERE ====== -->
**Video:** _coming soon_

<!-- ====== PUT YOUR SCREENSHOTS HERE: save them in docs/images/, then replace the line below with
![Dashboard](docs/images/dashboard.png)
![Shop is down, retries](docs/images/retries.png)
====== -->
**Screenshots:** _coming soon_

## Architecture

```mermaid
flowchart LR
    You([Browser: dashboard])

    subgraph Provider["Provider (simulated)"]
        PAPI[Payment API]
        PDB[(events, deliveries,<br/>attempts)]
        PW[Delivery worker:<br/>sign, send, retry]
        PAPI --> PDB
        PDB <--> PW
    end

    subgraph Shop["Shop"]
        SAPI[Orders API]
        SR[Webhook receiver:<br/>verify, save, reply 200]
        SDB[(inbox, orders,<br/>ledger)]
        SP[Background processor]
        SAPI --> SDB
        SR --> SDB
        SDB <--> SP
    end

    You --> SAPI
    You --> PAPI
    SAPI -->|1. create payment| PAPI
    PW ==>|2. signed webhook, repeated until 2xx| SR
```

| Part | Technology | Why |
|---|---|---|
| Provider, Shop | Node.js 26 (LTS), TypeScript, Express 5 | Node 26 runs `.ts` files directly, so there is no build step |
| Database | PostgreSQL 18, one database per service | Safe job claiming (`SKIP LOCKED`) and a primary key that stops duplicates |
| Dashboard | React 19, Vite 8, served by nginx | One address for the page and both APIs |

## Run it

You need only [Docker](https://docs.docker.com/get-started/get-docker/) with Docker Compose v2. The commands are the same on every system.

- **Windows:** install Docker Desktop (it uses WSL 2), start it, and use PowerShell.
- **macOS:** install Docker Desktop, start it, and use Terminal.
- **Linux:** install Docker Engine and the Compose plugin.

```bash
git clone https://github.com/Tejas-lab-source/day9-advancedbackend-systemdesign.git
```

```bash
cd day9-advancedbackend-systemdesign
```

```bash
docker compose up --build
```

Open **http://localhost:3009**.

The first start creates a random webhook secret and a random database password in a private Docker volume. They are never printed and never in git. You do not need a `.env` file. To change the port or the retry times, copy `.env.example` to `.env`.

Stop with `Ctrl+C`. To delete the containers, the data and the secrets too:

```bash
docker compose down -v
```

## Try the failure demo

**With the buttons** (see [docs/DEMO.md](docs/DEMO.md) for the recording plan):

| Button | What really happens | What you should see |
|---|---|---|
| **Shop is down** | The shop closes its webhook port | `connection refused`, longer waits, then 200 after you click **Shop is up** |
| **Shop is slow** | The shop saves the event but replies after 5 s. The provider waits only 3 s | A timeout, then the same event again. The order is still marked paid 1× |
| **Send duplicate ×3** | 3 more signed copies of the last successful payment, at the same moment | "Duplicates ignored" goes up, "marked paid" stays 1× |
| **Send tampered event** | A simulated attacker changes `failed` to `succeeded` and reuses the old signature | 401. The order stays "not paid". Needs one **New payment that fails** first |

If you keep the shop down for 5 failed attempts (about 15 to 30 seconds), the event goes to the **dead letter list**. Click **Shop is up**, then **Replay**.

**With one command** (the project must be running). It does the four cases and checks the results:

```bash
docker compose run --rm demo
```

Follow the story in the logs:

```bash
docker compose logs -f provider shop
```

## Tests

In Docker, with nothing else installed:

```bash
docker compose run --rm tests
```

There are 13 unit tests (signature, timestamp, backoff) and 11 failure tests. The failure tests use real HTTP and a real PostgreSQL. GitHub Actions runs them on each push, and also starts the containers and runs the failure demo.

Health checks: `http://localhost:3009/api/provider/health` and `http://localhost:3009/api/shop/health`.

## Folder structure

```text
services/provider/src/   the simulated payment company
  payments.ts            create, finish, refund; saves the event together with the payment
  deliveries.ts          claim a job, send it, plan the retry, dead letter, replay
  worker.ts              the loop that looks for work
  backoff.ts             how long to wait before the next try
  signature.ts           signs each webhook
  demo.ts                duplicate and tampered events (simulated trouble)
  server.ts              HTTP routes
services/shop/src/       the merchant
  receiver.ts            the webhook endpoint: verify, save, reply 200; also "down" and "slow"
  verify.ts              checks the signature and the timestamp
  inbox.ts               saves each event once
  processor.ts           background work: changes the order
  orders.ts              create orders, ask for refunds, numbers for the page
  server.ts              HTTP routes for the page
both services            index.ts starts it, config.ts reads settings, db.ts has the tables, log.ts prints
dashboard/               the React page and the nginx config
scripts/                 secret setup, and the failure demo as one command
tests/                   both services together, with failures
db/init.sql              creates the two databases
docs/                    CONCEPT, SPEECH, DEMO, LINKEDIN_POST
```

The two services share no code on purpose. In real life they belong to two different companies.

## Known limits

- One shop and one webhook address. A real provider has many, and lets each merchant register its own.
- No login. The shop and the dashboard call the provider without an API key. The page is only reachable from your own computer.
- Webhooks travel over plain HTTP inside the Docker network. On the internet, use HTTPS.
- Retry times are short, to fit in a video. Real providers retry for hours or days.
- Old events are never deleted. A real system removes them after some weeks.
- If the shop's own call to the provider fails, the order stays "pending". A real shop also has a job that asks the provider about old pending orders.
- The provider does not pause a shop that fails all the time (circuit breaker).

## Docs

- [CONCEPT.md](docs/CONCEPT.md): webhooks from zero
- [SPEECH.md](docs/SPEECH.md): what I say in the video
- [DEMO.md](docs/DEMO.md): recording plan
- [LINKEDIN_POST.md](docs/LINKEDIN_POST.md): the post
