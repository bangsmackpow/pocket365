export type OffboardingStepKey =
  | 'block_signin'
  | 'revoke_sessions'
  | 'scramble_password'
  | 'remove_directory_roles'
  | 'remove_groups'
  | 'clear_manager'
  | 'set_auto_reply'
  | 'remove_licenses'

export interface OffboardingStepOutcome {
  step: OffboardingStepKey
  label: string
  status: 'success' | 'skipped' | 'failed'
  detail: string
  executedAt: string
}

export interface OffboardingCertificateData {
  certificateId: string
  executedAt: string
  tenantName: string
  primaryDomain: string
  operatorUpn: string
  operatorName: string
  ticketRef?: string | null
  targetUser: {
    id: string
    displayName: string
    userPrincipalName: string
    jobTitle?: string | null
    department?: string | null
  }
  outcomes: OffboardingStepOutcome[]
}

export function escapeHtml(value: string | null | undefined): string {
  const s = value ?? ''
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Generates an executive & compliance-ready Offboarding & Access Revocation
 * Certificate HTML document (safe for printing / PDF save / archiving).
 * Never includes generated passwords or cleartext credentials.
 */
export function buildOffboardingCertificateHtml(
  cert: OffboardingCertificateData,
): string {
  const succeeded = cert.outcomes.filter((o) => o.status === 'success').length
  const skipped = cert.outcomes.filter((o) => o.status === 'skipped').length
  const failed = cert.outcomes.filter((o) => o.status === 'failed').length

  const statusBadge = (status: OffboardingStepOutcome['status']) => {
    if (status === 'success') {
      return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;">COMPLETED</span>'
    }
    if (status === 'skipped') {
      return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;">SKIPPED</span>'
    }
    return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:#fff1f2;color:#be123c;border:1px solid #fecdd3;">FAILED</span>'
  }

  const rowsHtml = cert.outcomes
    .map(
      (o) => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#0f172a;">${escapeHtml(o.label)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;white-space:nowrap;">${statusBadge(o.status)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#334155;">${escapeHtml(o.detail)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;font-family:monospace;font-size:11px;white-space:nowrap;">${escapeHtml(o.executedAt)}</td>
      </tr>`,
    )
    .join('\n')

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Offboarding Certificate — ${escapeHtml(cert.targetUser.userPrincipalName)}</title>
  <style>
    @media print {
      body { background: #fff !important; padding: 0 !important; }
      .sheet { box-shadow: none !important; border: 1px solid #cbd5e1 !important; }
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      margin: 0;
      padding: 32px;
      line-height: 1.5;
    }
    .sheet {
      max-width: 880px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: 32px 36px;
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px 24px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 16px;
      margin: 20px 0;
      font-size: 13px;
    }
    .label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
      font-weight: 700;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      margin-top: 12px;
    }
    th {
      text-align: left;
      padding: 10px 12px;
      background: #f1f5f9;
      color: #475569;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1px solid #cbd5e1;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:16px;">
      <div>
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#4f46e5;">Pocket365 Access Governance</div>
        <h1 style="margin:4px 0 0 0;font-size:22px;color:#0f172a;">Employee Offboarding &amp; Access Revocation Certificate</h1>
      </div>
      <div style="text-align:right;font-size:12px;color:#475569;">
        <div><strong>Certificate ID:</strong> <span style="font-family:monospace;">${escapeHtml(cert.certificateId)}</span></div>
        <div><strong>Executed (UTC):</strong> ${escapeHtml(cert.executedAt)}</div>
      </div>
    </div>

    <div class="grid">
      <div>
        <div class="label">Offboarded Identity</div>
        <div style="font-weight:700;color:#0f172a;">${escapeHtml(cert.targetUser.displayName)}</div>
        <div style="color:#475569;font-family:monospace;font-size:12px;">${escapeHtml(cert.targetUser.userPrincipalName)}</div>
        ${
          cert.targetUser.jobTitle || cert.targetUser.department
            ? `<div style="color:#64748b;font-size:12px;margin-top:2px;">${escapeHtml(
                [cert.targetUser.jobTitle, cert.targetUser.department].filter(Boolean).join(' • '),
              )}</div>`
            : ''
        }
      </div>
      <div>
        <div class="label">Tenant &amp; Authorization</div>
        <div style="font-weight:700;color:#0f172a;">${escapeHtml(cert.tenantName)}</div>
        <div style="color:#475569;font-size:12px;">Domain: ${escapeHtml(cert.primaryDomain || '—')}</div>
        <div style="color:#475569;font-size:12px;">Authorized Operator: ${escapeHtml(cert.operatorName)} (${escapeHtml(cert.operatorUpn)})</div>
        ${
          cert.ticketRef
            ? `<div style="color:#475569;font-size:12px;">Ticket / HR Reference: <strong>${escapeHtml(cert.ticketRef)}</strong></div>`
            : ''
        }
      </div>
    </div>

    <div style="display:flex;gap:12px;margin-bottom:16px;font-size:13px;">
      <div style="padding:8px 14px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;"><strong>${succeeded}</strong> Completed</div>
      <div style="padding:8px 14px;border-radius:8px;background:#f1f5f9;border:1px solid #cbd5e1;color:#334155;"><strong>${skipped}</strong> Skipped</div>
      <div style="padding:8px 14px;border-radius:8px;background:${failed > 0 ? '#fff1f2' : '#f8fafc'};border:1px solid ${failed > 0 ? '#fecdd3' : '#e2e8f0'};color:${failed > 0 ? '#9f1239' : '#64748b'};"><strong>${failed}</strong> Failed</div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Runbook Control</th>
          <th>Outcome</th>
          <th>Execution Details</th>
          <th>Timestamp (UTC)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Attestation: This certificate records Microsoft Graph API identity revocation and license reclamation actions executed under RBAC-authenticated control. Temporary/randomized credentials are never retained in plaintext logs or certificates. Retain for SOC 2 CC6.2 / ISO 27001 A.9.2.6 / NIST AC-2(3) audit evidence.
    </div>
  </div>
</body>
</html>`
}
