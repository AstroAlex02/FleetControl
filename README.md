# Fleet Control

Self-hostable Bitcoin ASIC management and time-limited user rental/control portal supporting **Braiins OS v22, v23, and v25**.

## Supported Braiins OS API Protocols

| Braiins OS Version | Primary Protocol | Default Port | Capabilities |
| :--- | :--- | :--- | :--- |
| **v22** | BOSminer CGMiner TCP JSON + GraphQL | `4028` / `80` | `summary`, `devs`, `pools`, `tunerstatus`, `pause`, `resume`, `addpool`, `switchpool` |
| **v23** | Public API v1 (gRPC) | `50051` | `AuthenticationService/Login`, `MinerService`, `ActionsService`, `PerformanceService`, `PoolService` |
| **v25** | Public API v1 (HTTP REST `/api/v1` + gRPC fallback) | `80` / `50051` | `/api/v1/auth/login`, `/api/v1/miner/stats`, `/api/v1/actions/*`, `/api/v1/pools/*`, `/api/v1/performance/power-target` |

Each miner can also run in **Simulator Mode** for testing workflows without physical ASIC hardware on the network.

## Deployment Option 1: Docker Compose (Recommended)

```bash
git clone <YOUR_REPO_URL> braiins-fleet
cd braiins-fleet
cp .env.example .env
# Optional: set SESSION_SECRET and ADMIN_PASSWORD in .env
docker compose up -d --build
```

Open `http://<SERVER-IP>:3000`. If `ADMIN_PASSWORD` is left empty, the UI will prompt you to create the initial Admin account on first launch.

> **Linux LAN Note:** `docker-compose.yml` uses `network_mode: host` so the container can reach ASIC miners directly on your local subnet (`192.168.x.x` / `10.x.x.x`) over TCP `4028` and gRPC `50051`. On Docker Desktop (macOS/Windows), comment out `network_mode: host` and uncomment `ports: ["3000:3000"]`.

## Deployment Option 2: Direct Node.js 22+

```bash
git clone <YOUR_REPO_URL> braiins-fleet
cd braiins-fleet
npm install
npm run build
npm start
```
