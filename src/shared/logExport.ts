import type { AuditLogEntry } from './types';

export function buildLogExportFilename(params: {
  username?: string | null;
  action?: string | null;
  now?: Date;
}): string {
  const date = (params.now ?? new Date()).toISOString().slice(0, 10);
  const userSlug = (params.username || 'alle-benutzer')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-');
  const actionSlug = (params.action || 'alle-aktionen')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-');
  return `fleet-control-log-${userSlug}-${actionSlug}-${date}.log`;
}

export function formatAuditLogsForDownload(params: {
  logs: AuditLogEntry[];
  userFilterLabel: string;
  actionFilterLabel: string;
  exportedAt?: Date;
}): string {
  const exportedIso = (params.exportedAt ?? new Date()).toLocaleString('de-DE');
  const header = [
    '# Fleet Control - Aktivitätslog Export',
    `# Exportiert am: ${exportedIso}`,
    `# Filter Benutzer: ${params.userFilterLabel}`,
    `# Filter Aktion: ${params.actionFilterLabel}`,
    `# Anzahl Einträge: ${params.logs.length}`,
    '# --------------------------------------------------------------------------------',
  ];

  if (params.logs.length === 0) {
    return [...header, '# Keine Log-Einträge für die gewählten Filterkriterien gefunden.'].join('\n') + '\n';
  }

  const lines = params.logs.map((entry) => {
    const minerPart = entry.minerName ? `Miner: ${entry.minerName}` : 'Miner: -';
    const ipPart = entry.ipAddress ? `IP: ${entry.ipAddress}` : 'IP: -';
    return `${entry.createdAt} | ${entry.username} | ${entry.action} | ${minerPart} | ${ipPart} | ${entry.details}`;
  });

  return [...header, ...lines].join('\n') + '\n';
}
