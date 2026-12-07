import React, { useState } from 'react';
import { Check, Copy, Network, RefreshCw, Server, ShieldCheck, Terminal } from 'lucide-react';

interface CodeBlockProps {
  title: string;
  code: string;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ title, code }) => {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted HTTP contexts
    }
  }

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800 bg-slate-900/90 text-xs">
        <span className="font-medium text-slate-300">{title}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              <span>Kopiert</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>Kopieren</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto font-mono text-xs leading-relaxed text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const ProxmoxInstallGuide: React.FC = () => {
  return (
    <div className="space-y-6">
      {/* Intro Banner */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-start gap-3">
          <Terminal className="h-5 w-5 text-amber-600 dark:text-sky-400 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Proxmox Installation, Updates & Lokaler Miner-Netzwerkzugriff
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Schritt-für-Schritt-Anleitung für den Eigenbetrieb per Docker Compose auf einem Proxmox VE Server inklusive Update-Ablauf ohne Datenbankverlust und LAN-Freigaben für Braiins OS v22, v23 und v25.
            </p>
          </div>
        </div>
      </section>

      {/* Step 1: Proxmox Host / VM / LXC */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            1. Proxmox VM oder LXC-Container vorbereiten
          </h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-300">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Option A (Empfohlen): Debian 12 / Ubuntu 24.04 VM
            </div>
            <ul className="list-disc pl-4 space-y-1">
              <li>2 vCPU, 2 GB RAM, 16 GB Speicher reichen problemlos aus.</li>
              <li>
                Netzwerk-Bridge <code className="font-mono text-amber-700 dark:text-sky-300">vmbr0</code> im selben Subnetz bzw. VLAN wie die ASIC-Miner wählen (z. B. <code className="font-mono">192.168.10.0/24</code>).
              </li>
              <li>Keine speziellen Kernel-Flags nötig – Docker läuft vollständig isoliert und stabil.</li>
            </ul>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Option B: Proxmox LXC-Container (Debian 12)
            </div>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                Für Docker im LXC muss auf dem Proxmox-Host zwingend <strong>Nesting</strong> aktiviert sein (in der GUI unter <em>Optionen → Features → nesting=1</em>).
              </li>
              <li>
                Netzwerk auf <code className="font-mono text-amber-700 dark:text-sky-300">vmbr0</code> mit statischer LAN-IP setzen (z. B. <code className="font-mono">192.168.10.20/24</code>).
              </li>
              <li>Proxmox-Shell Befehl zum Aktivieren der Features für Container-ID (z. B. 105):</li>
            </ul>
            <pre className="mt-2 rounded bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-100 overflow-x-auto">
              pct set 105 -features nesting=1,keyctl=1
            </pre>
          </div>
        </div>
      </section>

      {/* Step 2: Initial Installation */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            2. Erstinstallation auf dem Server (GitHub + Docker Compose)
          </h3>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400">
          Verbinden Sie sich per SSH mit Ihrer Proxmox-VM bzw. Ihrem LXC-Container und installieren Sie Docker sowie das Repository:
        </p>

        <CodeBlock
          title="Docker installieren & Fleet Control starten"
          code={`# 1. Docker & Git installieren (Debian / Ubuntu)
sudo apt update && sudo apt install -y git curl ca-certificates
curl -fsSL https://get.docker.com | sudo sh

# 2. Repository klonen
git clone https://github.com/<DEIN-USER>/<DEIN-REPO>.git /opt/braiins-fleet
cd /opt/braiins-fleet

# 3. Umgebungsvariablen anlegen
cp .env.example .env
# Optional: SESSION_SECRET (64 Hex-Zeichen) und ADMIN_PASSWORD in .env setzen:
# echo "SESSION_SECRET=$(openssl rand -hex 32)" >> .env

# 4. Persistenten Datenordner anlegen & Container bauen/starten
mkdir -p ./data
docker compose up -d --build`}
        />

        <p className="text-xs text-slate-600 dark:text-slate-400">
          Danach ist die Oberfläche unter <code className="font-mono text-amber-700 dark:text-sky-300">http://&lt;PROXMOX-VM-IP&gt;:3000</code> erreichbar. Sofern kein <code className="font-mono">ADMIN_PASSWORD</code> in <code className="font-mono">.env</code> gesetzt wurde, erscheint beim ersten Aufruf automatisch das Admin-Ersteinrichtungsformular.
        </p>
      </section>

      {/* Step 3: Updating without losing SQLite data */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            3. App aktualisieren (Update ohne Datenverlust)
          </h3>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400">
          Alle Miner, Benutzer, Zuweisungen, Logs und Default-Einstellungen liegen in der SQLite-Datenbank unter <code className="font-mono">./data/miner-control.db</code> (als Host-Volume in den Container gemountet). Beim Update bleiben sämtliche Daten erhalten.
        </p>

        <CodeBlock
          title="Sicheres Update auf Proxmox (mit SQLite-Backup)"
          code={`cd /opt/braiins-fleet

# 1. Kurz-Backup der SQLite-Datenbank anlegen
cp ./data/miner-control.db "./data/miner-control.db.bak-$(date +%F-%H%M)"

# 2. Neuesten Code von GitHub ziehen
git pull origin main

# 3. Image neu bauen & laufenden Container nahtlos ersetzen
docker compose up -d --build

# 4. (Optional) Alte ungenutzte Docker-Images bereinigen
docker image prune -f`}
        />
      </section>

      {/* Step 4: Network & Firewall for LAN Miner Access */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            4. Spezielle Netzwerk- & Firewall-Einstellungen für lokalen Miner-Zugriff
          </h3>
        </div>

        <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
          <div className="rounded-lg border border-amber-200 dark:border-sky-800/70 bg-amber-50/70 dark:bg-sky-950/40 p-4">
            <div className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Wichtig: <code className="font-mono">network_mode: host</code> in <code className="font-mono">docker-compose.yml</code>
            </div>
            <p>
              Standard-Docker-Bridge-Netze maskieren Pakete per NAT und verhindern häufig direkte TCP/gRPC-Antworten oder IP-ACLs von ASIC-Minern. Die mitgelieferte <code className="font-mono">docker-compose.yml</code> nutzt daher bereits <code className="font-mono font-semibold">network_mode: host</code>, sodass die App direkt mit der LAN-IP Ihrer Proxmox-VM bzw. Ihres LXC-Containers kommuniziert.
            </p>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Port / Protokoll</th>
                  <th className="px-4 py-2.5">Richtung</th>
                  <th className="px-4 py-2.5">Verwendung</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">TCP 3000</td>
                  <td className="px-4 py-2.5">Eingehend → Proxmox VM/LXC</td>
                  <td className="px-4 py-2.5">Fleet Control Web-Oberfläche (oder Reverse Proxy wie Nginx/Caddy auf 80/443)</td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">TCP 4028</td>
                  <td className="px-4 py-2.5">Ausgehend → ASIC-Miner</td>
                  <td className="px-4 py-2.5">Braiins OS <strong>v22</strong> (BOSminer CGMiner TCP JSON API)</td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">TCP 50051</td>
                  <td className="px-4 py-2.5">Ausgehend → ASIC-Miner</td>
                  <td className="px-4 py-2.5">Braiins OS <strong>v23 &amp; v25</strong> Public API v1 (gRPC)</td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">TCP 80</td>
                  <td className="px-4 py-2.5">Ausgehend → ASIC-Miner</td>
                  <td className="px-4 py-2.5">Braiins OS <strong>v25</strong> HTTP REST API (<code className="font-mono">/api/v1/*</code>) &amp; direkte Weboberfläche</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-sky-400" aria-hidden="true" />
              <span>Dual-NIC im LXC (Empfohlen für getrennte Netze)</span>
            </div>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Adapter 1 (<code className="font-mono">eth0</code>):</strong> Externes / Management-Netz (oder DMZ-VLAN) für den Zugriff auf die Weboberfläche (Port <code className="font-mono">3000</code> / Reverse Proxy). <strong>Nur hier das Default-Gateway eintragen.</strong>
              </li>
              <li>
                <strong>Adapter 2 (<code className="font-mono">eth1</code>):</strong> Internes Miner-Netz / VLAN mit statischer IP (z. B. <code className="font-mono">192.168.50.20/24</code>), <strong>ohne</strong> Gateway-Eintrag.
              </li>
              <li>
                Dank <code className="font-mono">network_mode: host</code> nutzt der Docker-Container beide Interfaces automatisch: Miner-APIs (<code className="font-mono">80, 4028, 50051</code>) laufen direkt über <code className="font-mono">eth1</code>.
              </li>
            </ul>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Braiins OS v22 API-Freigabe (<code className="font-mono">/etc/bosminer.toml</code>)
            </div>
            <p>
              Ältere BOSminer-v22-Images akzeptieren auf Port 4028 manchmal nur lokale Anfragen. Falls „Verbindung testen“ bei v22 abgelehnt wird, auf dem Miner per SSH folgende Freigabe prüfen (IP/Subnetz von <code className="font-mono">eth1</code> erlauben):
            </p>
            <pre className="rounded bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-100 overflow-x-auto">
{`[api]
listen = "0.0.0.0:4028"
allow = ["W:192.168.50.0/24"]`}
            </pre>
          </div>
        </div>

        <CodeBlock
          title="Verbindungstest direkt aus der Proxmox-VM zum Miner prüfen"
          code={`# Erreichbarkeit testen (IP des Miners anpassen):
nc -zv 192.168.10.101 4028   # Braiins OS v22
nc -zv 192.168.10.102 50051  # Braiins OS v23
curl -I http://192.168.10.103/api/v1/auth/login  # Braiins OS v25`}
        />
      </section>
    </div>
  );
};
