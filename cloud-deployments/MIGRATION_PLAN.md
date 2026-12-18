# Cloud Migration Plan — Totem Beta + Media Stack

Status: **Media site LIVE on DO Droplet** (2026-11-10) — `totemai.xyz` is production on `161.35.21.250` (fra1). **Beta (`beta.totemai.xyz`) LIVE on the same Droplet** (2026-12-17) — `/opt/totem-beta/`, served by the `totem-beta` container with its own named-tunnel runner. See §8 for the beta cutover record + follow-ups.

Locked decisions (Fred, 2026-11-10):
- **Provider:** DigitalOcean
- **Region:** `fra1` (Frankfurt, EU)
- **Media site:** promoted to **production** — `media-dev.totemai.xyz` will be retired, a production domain takes over (see §7 for the name decision). The home box remains the dev environment.
- **Object storage / backups:** DO Spaces (S3-compatible)
- **Budget:** ~$30/mo Phase 1 (Droplet + Spaces)
Scope: migrate everything currently running on the home box (24 vCPU / 62 GB)
to cloud infrastructure. Start small in cost, scale up as we grow.

---

## 1. What's being migrated

| # | Service | Container | Public URL(s) | State | Inference |
|---|---|---|---|---|---|
| 1 | Totem LLM **beta** (`dev-totem`) | `totem-beta` | `beta.totemai.xyz` (CF named tunnel `f2d1f1e1-…`) | **Migrated to Droplet 2026-12-17** — fresh volumes on the droplet (see §8); home's `totem-beta_totem-beta-data` volume holds the last home-side data (19 users) as rollback | Remote: OpenRouter (free tier), Venice, Base RPC |
| 2 | Totem LLM **media** instance | `totem-media` | internal (feeds WP AI-draft pipeline) | `totem-media_totem-media-data` | Remote: OpenRouter, Venice |
| 3 | **WordPress** media platform | `totemai-media-wordpress-1` | `media-dev.totemai.xyz` (dev only — not a production URL yet) | MariaDB `db_data` + `wp_data` volumes (uploads: **16K** — tiny) | None (REST/MCP endpoints called by #2) |
| 4 | Cloudflare tunnel | `totemai-cloudflared` | — | stateless | — |

**Not migrated (intentional):**
- Local Ollama (9B-class model, ~3 GB RAM) — personal dev tooling; beta & media
  instances already route inference to OpenRouter/Venice. Optional later:
  a cheap GPU instance (RunPod/DO) if we ever want in-cloud local inference.
- `totem-venice`, `totem-hosted` (exited 4 weeks ago) — stale, delete.

**Scale reality check:** all three workloads combined currently use
< 1 GB RAM and < 2% CPU on a 62 GB box. This is a *two-to-three small
containers* problem, not a platform problem. The right answer is the
cheapest boring VPS/PaaS that can host Docker Compose + a small DB, with a
clean upgrade path.

---

## 2. Provider comparison (scale & cost perspective)

Pricing as of Nov 2026, list prices, single region. "Scale-up path" is the
deciding factor alongside price.

| Option | Starting cost/mo | Fits our stack? | Scale-up path | Verdict |
|---|---|---|---|---|
| **DigitalOcean (Droplet + optional Managed DB + Spaces)** | **~$24–40** | ✅ Docker Compose runs as-is; managed MySQL for WP; Spaces for media/object storage; App Platform for real auto-scaling later; **we already have DO Terraform in `cloud-deployments/digitalocean/`** | Droplet resize (one click) → split services → DO Managed DB/Postgres → DO App Platform (replicas, auto-scale) → DO Kubernetes | **Recommended** |
| Hetzner (VPS) | **~$7–15** | ✅ Docker Compose as-is; cheapest 4 GB box anywhere | Manual resize; fewer managed services; EU regions (Falkenstein/FSB) — higher latency if our users are US-based | Best if budget is the #1 constraint; weakest ecosystem for "scale up" (no managed DB at parity, no App Platform equivalent) |
| Fly.io | ~$15–25 | ⚠️ Great for the Node apps (per-region machines, auto-scale to replicas); WordPress on Fly is unorthodox (no standard MariaDB offering) | Fly Machines scale-out is best-in-class | Good for the two Totem Node services specifically; awkward for WP |
| Render / Railway | ~$25–40 | ⚠️ Node services easy; MariaDB available but more expensive per GB than DO managed; no GPU; egress fees | Auto-deploys from git | Fine, but less control than a Droplet for the WP stack |
| Managed WP hosts (Kinsta, WP Engine, Cloudways) | $14–35 **for WP alone** | ✅ WP is perfectly handled (staging, backups, WAF) | Plans scale by traffic tier | Overkill at our volume; adds a *second* vendor to coordinate with Totem beta; lock-in |
| AWS / GCP / Azure | $40+ realistic (VPC, LB, egress, S3/Cloud Storage, RDS minimums) | ✅ | Excellent, but | ❌ Complexity + egress billing + IAM overhead are wrong for a 3-container, low-traffic workload at this stage. Revisit only if we go multi-region or need compliance features. |

### Why DigitalOcean wins here

1. **Cheapest path that keeps options open.** A 4 GB Droplet (~$24/mo)
   comfortably runs all three containers (they use ~1 GB total). If we later
   want off-box reliability: DO Managed MySQL (~$15/mo) for the WordPress DB,
   DO Spaces (~$5/mo) for uploads/backup objects.
2. **Same deployment model.** Docker Compose files work unchanged; Cloudflare
   named tunnels keep working — `cloudflared` just runs on the new box (or we
   point the tunnel ingress at the Droplet IP).
3. **Growth path is one vendor:** Droplet → bigger Droplet → split to two
   Droplets (media vs. beta) → DO Managed DB → DO App Platform with replicas
   → DO Kubernetes. No re-platforming at any step.
4. **Terraform already exists in this repo** (`cloud-deployments/digitalocean/terraform/`) — we extend it rather than write new infrastructure code.
5. **Egress is friendly** (1 TB/mo included on most plans) — matters for a
   media site; AWS/GCP would tax us.

**Hetzner fallback:** if we want the absolute minimum bill, a Hetzner AX41
(4 GB, ~$7/mo) runs everything, but we give up managed DB/Spaces parity and
US-region proximity. Recommend only if DO pricing feels steep.

---

## 3. Target architecture (Phase 1 — single Droplet)

```
            ┌───────────── Cloudflare (existing) ─────────────┐
            │  beta.totemai.xyz ── tunnel ──┐                  │
            │  media-dev.totemai.xyz ───────┤  (named tunnels,  │
            │                               │   unchanged)      │
            └───────────────────────────────┼───────────────────┘
                                            ▼
                     ┌──────────── DO Droplet 4 GB / 4 vCPU ────────────┐
                     │  Docker Compose (same files, new .env)           │
                     │  ┌──────────────┐  ┌────────────┐  ┌──────────┐  │
                     │  │ totem-beta   │  │ wordpress  │  │ totem-   │  │
                     │  │ (Node 24)    │  │ (PHP)      │  │ media    │  │
                     │  └──────┬───────┘  └─────┬──────┘  └──────────┘  │
                     │         │                │                        │
                     │   volume: totem-data  volume: mariadb + wp_data  │
                     │  ┌────────────────────────────────────────────┐  │
                     │  │ cloudflared (named tunnels)                │  │
                     │  └────────────────────────────────────────────┘  │
                     └──────────────────────────────────────────────────┘
   Backups: nightly `mysqldump` + tar of data volumes → DO Spaces (or S3-compatible)
```

Sizing math: containers use ~1 GB RAM at idle today. 4 GB leaves 3× headroom
for growth, DB buffer pool, and Docker image builds. CPU: 4 vCPU is 50× what
we currently use.

**Phase 2 (when beta traffic justifies it):** split `totem-beta` onto its
own Droplet (or DO App Platform) so a beta spike can't starve the media
site.

**Phase 3 (serious growth):** WordPress DB → DO Managed MySQL; media
uploads → Spaces with a CDN cache in front of WordPress (Cloudflare
already gives us the cache layer for static assets).

---

## 4. Migration plan (phased, low-downtime)

### Phase 0 — Backup & freeze (Day 1, ~30 min)
- [ ] `docker exec totemai-media-db-1 mysqldump ... > dumps/cloud-migration-YYYYMMDD.sql`
      (or `./scripts/dump.sh` in totemai-media)
- [ ] `docker run --rm -v totem-beta_totem-beta-data:/data -v $PWD:/out alpine tar czf /out/totem-beta-data.tgz -C /data .`
      (repeat for `totem-media_totem-media-data`, `totemai-media_wp_data`)
- [ ] Export the full env for every container:
      `docker inspect <name> --format '{{json .Config.Env}}'` → store in a
      secret manager (1Password/DO Secrets), **not** in git.
- [ ] Verify: `WP_POSTS` count, published stories count, totem user count,
      and a working AI-draft round-trip on dev — so we have a "before"
      baseline to diff against after cutover.
- [ ] Note: `dumps/` and real `.env` are gitignored — confirm they exist
      outside the box too (upload to Spaces before touching anything).

### Phase 1 — Provision (Day 1–2, ~2 h)
- [ ] Create Droplet: Ubuntu 24.04, 4 GB / 4 vCPU, region **`fra1`** (Frankfurt, EU — locked decision).
- [ ] Install Docker + docker compose; add host to Cloudflare DNS for
      `*.totemai.xyz` if we ever want IP-based fallback.
- [ ] Extend `cloud-deployments/digitalocean/terraform/` (or write a new
      `cloud-deployments/totem-stack/` module) so the box is
      reproducible-by-`terraform-apply`.
- [ ] Set up **nightly backups**: cron job → `mysqldump` + volume tars →
      push to DO Spaces with lifecycle delete-90-days. *Do this before
      cutover so the cloud copy is the first thing backed up.*

### Phase 2 — Build & verify on cloud (Day 2–3, ~2 h)
- [ ] `git clone` both repos, copy the data-volume tars back in,
      `docker compose up -d`.
- [ ] Smoke checklist (same on both stacks):
      - WP: wp-admin login, one published post, RankMath, PublishPress
        roles, Wordfence status, WP Super Cache on, `wp plugin list` matches
        `plugins.txt` (incl. `mcp-adapter`).
      - AI pipeline: `POST /wp-json/totemai-ai/v1/drafts` with
        `AI_INGEST_SECRET` → lands as `pending`; MCP `get-review-queue`
        sees it; `publish-story` works at chief-editor role.
      - Beta: login, start a chat (OpenRouter free model), WebSocket agent
        streaming, wallet/payments RPC (Base mainnet unchanged), CORS
        origins correct.
- [ ] Keep home-box instances **running in parallel** — nothing breaks yet
      because the public DNS/ingress still points at home.

### Phase 3 — Cutover (Day 3, ~15 min of actual downtime)
- [ ] Freeze writes (optional: WP maintenance mode; beta: announce
      "redeploying" in chat).
- [ ] In Cloudflare Zero Trust: rotate/reuse the named-tunnel tokens and
      point the tunnel ingress targets at the **new** box (either run
      `cloudflared` there with the same `TUNNEL_TOKEN`, or update the
      ingress route `beta.totemai.xyz → <new-ip>:13000`).
- [ ] Wait for tunnel heartbeat (~30 s), verify URLs resolve to cloud:
      `curl -sI https://beta.totemai.xyz` → check server/latency.
- [ ] Run the Phase-2 smoke checklist against the public URLs.
- [ ] **Rollback path (must exist before we click cutover):** point tunnel
      back at the home-box IP (tunnels can target any host), or re-run
      `docker compose up` at home — the home containers are untouched
      through all of this, so rollback is one command.

## 8. Beta cutover record (2026-12-17) — DONE, with one open follow-up

**What happened:** the `totem-beta` container was moved from the home box to
the existing media Droplet (`161.35.21.250`, fra1) to get a memory cap and a
real backup pipeline. Sequence executed:

1. Compose hardening pushed to `origin/dev-totem` (`d3921e9a1`…`6b456cd7e`):
   loopback-only port publishes, `mem_limit: ${BETA_MEM_LIMIT:-1800m}`,
   conditional `TUNNEL_HOST_PORT` mapping (host-IP field, not a port —
   compose v5 rejects a bare port there).
2. Home DB backed up inside the data volume (`totem-llm.db.bak-migration-*`).
3. Home `totem-beta` stopped → **one runner per tunnel token preserved**.
4. Droplet: `/opt/totem-beta/` = compose + `.env` (tunnel token, WC project
   id, OpenRouter key, `CORS_ORIGIN=https://beta.totemai.xyz`,
   `TUNNEL_HOST_PORT=127.0.0.1`, `HOST_FRONTEND_PORT=13000`) + a shallow
   `dev-totem` clone at `/opt/totem-beta/repo` feeding the build context.
5. `docker compose up -d --build` → image built, deps installed (~14 min cold
   start on 2 vCPU — the 240 s healthcheck start period is too short for a
   cold clone; it self-heals, don't panic at a transient `unhealthy`).
6. Verified: `https://beta.totemai.xyz` → 200, `/api/ping` → `{"online":true}`,
   tunnel registered (fra15/fra03 edges), container healthy, beta peaked
   1.65 GiB / 1.76 GiB cap during install burst, settled ~1.0 GiB; MariaDB
   untouched (212 MB).

**Droplet-local divergence (do not "fix" by re-scp):** the droplet's compose
has `context: /opt/totem-beta/repo` (the repo's `context: ../..` resolves to
`/docker` on the droplet and the build dies). Re-scp-ing the repo compose over
it re-breaks the build until the context is re-patched.

### 8a. OPEN — beta user-data migration (home → droplet): NOT DONE

The droplet booted **fresh volumes**: 0 users / 0 workspaces / 0 chats (the
380 KB seeded DB at `/app/repo/server/storage/totem-llm.db`). Home's stopped
container still holds the real data in `totem-beta_totem-beta-data`
(**19 users, 22 workspaces, 106 threads, 496 chats, 456 credit transactions,
169 MB of per-user sandboxes**, plus `.env` secrets + `comkey/`).

**Decision (Fred, 2026-12-17): beta data is not promised to last forever —
this is a LATER step, not part of the cutover.** When it is done:

- [ ] Stop the droplet `totem-beta` (second brief downtime window).
- [ ] Export home volumes: `totem-beta_totem-beta-data` (~502 MB — DB, secrets,
      comkey, user sandboxes); optionally `totem-beta_totem-beta-work` (3.5 GB —
      skip and let the droplet reinstall deps on next start, ~14 min).
- [ ] scp → extract into the droplet's matching volumes.
- [ ] **Verify the effective `DATABASE_URL` inside the running container before
      placing the DB** — home's DB lives at `/app/totem-storage/totem-llm.db`
      but the droplet's fresh one landed at `/app/repo/server/storage/…`
      (`file:../storage/…` resolves relative to the server cwd; don't assume).
- [ ] Restart, verify counts match home (19/22/106/496) and a wallet login hits
      an EXISTING user (no new welcome-bonus ledger row).
- [ ] Migrating home's `.env` + `comkey/` keeps existing JWT sessions valid;
      leaving them fresh invalidates logged-in sessions.
- [ ] Rollback stays one command: stop the droplet runner, `docker start
      totem-beta` on home — never both runners on one token simultaneously.

### Phase 4 — Decommission home as *host* (Week 1+)
- [ ] Keep the home box as the **development environment** (it already is —
      "this machine is dev only, public DNS never points here" per
      totemai-media README). Add `scripts/dev-vs-cloud.sh` notes: local
      ports 8080/13000 etc. stay free for local runs.
- [ ] Delete stale containers: `totem-venice`, `totem-hosted`, exited
      one-offs (`brave_buck`, `goofy_payne`, …).
- [ ] Optional: stop the local Ollama service if not used, freeing ~3 GB.
- [ ] Update docs: `totemai-media/README.md` "Deploy target: TBD" →
      DigitalOcean Droplet; `docker/beta/docker-compose.yml` header comment
      (tunnel now targets cloud).

### Phase 5 — Scale-up ladder (on demand)
| Trigger | Move |
|---|---|
| Beta CPU spikes / more testers | Beta → own Droplet or DO App Platform (replicas, `TOTEM_*` env in DO secret store) |
| WP traffic grows / need HA DB | WordPress DB → DO Managed MySQL; WP Super Cache + Cloudflare cache covers reads |
| Media uploads > 10 GB | `wp-content/uploads` → Spaces (S3 bucket via WP plugin or FUSE); CDN in front |
| Need GPU inference in-cloud | RunPod/DO GPU for Ollama, pointed at via `OPENROUTER`-style model URL |
| Multi-service chaos | DO Kubernetes (K3s) — last resort, only if >5 long-running services |

---

## 5. Cost summary (Phase 1)

| Item | Mo. cost |
|---|---|
| DO Droplet 4 GB / 4 vCPU | ~$24 |
| DO Spaces 10 GB (backups + media) | ~$5 |
| Cloudflare (existing, tunnel tier) | $0 |
| **Total** | **~$30/mo** |

vs. running on the home box: electricity + ISP bandwidth, but **zero
redundancy** (ISP outage = beta down; box crash = data at risk unless
dumped) and no growth headroom. ~$30/mo buys a real backup pipeline and
an upgrade path — good trade for a hosted beta with real users.

Phase-2/3 additions (only when needed): managed MySQL ~$15, second Droplet
~$24, App Platform usage-based.

---

## 6. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Data loss during volume copy | Phase 0 backups verified (restore test into a scratch container) **before** cutover; backups go to Spaces, a separate physical system |
| Secrets leak (OPENROUTER keys, TUNNEL_TOKEN, DB passwords, Treasury env) | `docker inspect` envs go to secret manager; rotate `TOTEMAI_BOT_TOKEN`, `AI_INGEST_SECRET`, DB passwords at cutover; `.env` never in git |
| DNS/tunnel misrouting | Cutover is a tunnel-redirect, not a DNS change → fast, atomic; tunnel can target old host instantly for rollback |
| WordPress "dev only" becomes production accidentally | **Decided 2026-11-10: promoted to production.** `media-dev.totemai.xyz` is retired; a new production domain is chosen (see §7). Cloudflare 301 redirect `media-dev.* → <chosen>`, WP `Site URL` / `Home URL` updated in `wp_options`, and the new hostname added to the named tunnel before cutover. |
| DO region latency for beta users | **Locked to `fra1`** (EU). Cloudflare tunnel + cache masks most of the cross-region latency. If US beta users dominate later, add a second Droplet in `nyc3` and front both with Cloudflare load-balancing. |

---

## 7. Decisions (locked 2026-11-10)

| # | Question | Decision |
|---|---|---|
| 1 | Region | **`fra1`** (Frankfurt, EU) |
| 2 | Media site status | **Promoted to production.** `media-dev.totemai.xyz` is retired. A new production domain will be chosen (see §7b). Home box stays as dev environment. |
| 3 | Hetzner vs DO | **DO** |
| 4 | Backups to Spaces | **Yes**, DO Spaces (S3-compatible), ~$5/mo |

**New decision (Fred, still open):** what is the production domain for the
media site? Candidates:
- `media.totemai.xyz` — minimal change, drop `-dev`
- `journal.totemai.xyz` — cleaner brand match to "TotemAI Journal"
- `www.totemai.xyz` — take the root domain

We need to pick one before Phase 2, because:
- Cloudflare: new hostname must be added to the named tunnel (or a new
tunnel token issued for it)
- Cloudflare / WP: `Site URL` / `Home URL` in WP options table must match
- 301 redirect: `media-dev.totemai.xyz` → chosen domain (done in Cloudflare)

---

## 7b. What Fred needs to provide to connect Phase 1

| # | Artifact | Where it goes | Notes |
|---|---|---|---|
| 1 | **DO Personal Access Token** | `cloud-deployments/digitalocean/terraform/.env` (gitignored) or `~/.config/digitalocean/config` — **never in git** | Create at DO → Control Panel → API → Tokens. Minimum scopes: **Droplets** (read/write), **Volumes** (read/write), **Spaces** (read/write), **Keys** (read), **Snapshots** (read/write), **Projects** (read). We do *not* need Kubernetes, App Platform, Managed Databases, or Load Balancers until Phase 3+. |
| 2 | **SSH public key** | DO → Control Panel → Account → SSH Keys | Either add Fred's existing key (`~/.ssh/id_*.pub`), or I generate a new keypair and install the public half. The private half stays on this machine only. |
| 3 | **Production media domain** | Decision above | Needed before Phase 2 so we can update WP's Site URL and add the hostname to the Cloudflare tunnel. |
| 4 | **Cloudflare tunnel token** | Stored in the new box's env (gitignored) | Either (a) reuse the existing named-tunnel token for `beta.totemai.xyz` and add the new media hostname to that same tunnel, or (b) issue a new tunnel token scoped to just the media hostname. Reuse is simpler — just add the hostname in CF Zero Trust → Networks → Tunnels. |
| 5 | **Cutover window** | Fred picks a time | ~15 min freeze. EU evening (20:00–22:00 CET) or US morning (08:00–10:00 ET) are the two lowest-traffic windows I can think of. Fred's call. |

---

## 7c. Cutover prep — secrets rotation (do at cutover, not before)

These secrets are currently baked into the home-box containers' env. At the
moment of cutover (Phase 3), **rotate all of them** so the old box can't
keep serving:

| Secret | Where it lives | Rotate to |
|---|---|---|
| `OPENROUTER_API_KEY` | `totem-beta` env, `totem-media` env | New key in OpenRouter dashboard → put in DO Droplet env |
| `PAYMENTS_TREASURY_ADDRESS` | `totem-beta` env | Keep the same address (it's a wallet, not a secret), but **verify** the private key is only on the box that holds it — do not copy it to the new box's env file in plaintext |
| `AI_INGEST_SECRET` | `totem-media` env + WP plugin | New random string → update both |
| `TOTEMAI_BOT_TOKEN` (if any) | `totem-beta` env | New token |
| DB passwords (MariaDB `wordpress` user) | `totemai-media-db-1` env | New password → update WP `wp-config.php` env |
| Cloudflare tunnel token | `totemai-cloudflared` env | Issue a new one for the new box; revoke the old one after cutover succeeds |
| DO Spaces credentials | new box env | Fresh key pair from DO Spaces (not the main DO API token) |
