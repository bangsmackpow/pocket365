import type { AlertWebhookRow, WebhookProvider } from '~/server/db/schema'
import { decryptSecret } from '~/server/security/crypto'
import { assertSafeWebhookUrl } from '~/server/security/ssrf'

export interface OutgoingAlert {
  ruleKey: string
  dedupeKey: string
  severity: 'critical' | 'high' | 'medium' | 'info'
  title: string
  message: string
  details?: Record<string, unknown>
}

export function formatWebhookPayload(
  provider: WebhookProvider,
  alert: OutgoingAlert,
): Record<string, unknown> {
  const colorHex =
    alert.severity === 'critical'
      ? 'DC2626'
      : alert.severity === 'high'
        ? 'EA580C'
        : alert.severity === 'medium'
          ? 'D97706'
          : '4F46E5'

  switch (provider) {
    case 'teams':
      return {
        '@type': 'MessageCard',
        '@context': 'https://schema.org/extensions',
        themeColor: colorHex,
        summary: `[Pocket365] ${alert.title}`,
        title: `[Pocket365 ${alert.severity.toUpperCase()}] ${alert.title}`,
        text: alert.message,
        sections: alert.details
          ? [
              {
                facts: Object.entries(alert.details).map(([name, value]) => ({
                  name,
                  value:
                    typeof value === 'string' ? value : JSON.stringify(value),
                })),
              },
            ]
          : [],
      }
    case 'slack':
      return {
        text: `*[Pocket365 ${alert.severity.toUpperCase()}] ${alert.title}*\n${alert.message}`,
      }
    case 'discord':
      return {
        embeds: [
          {
            title: `[Pocket365 ${alert.severity.toUpperCase()}] ${alert.title}`,
            description: alert.message,
            color: Number.parseInt(colorHex, 16),
            timestamp: new Date().toISOString(),
          },
        ],
      }
    case 'generic':
    default:
      return {
        source: 'pocket365',
        timestamp: new Date().toISOString(),
        ...alert,
      }
  }
}

export async function deliverAlertToWebhooks(
  alert: OutgoingAlert,
  webhooks: AlertWebhookRow[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ delivered: number; failed: number; errors: string[] }> {
  const enabledHooks = webhooks.filter((w) => w.enabled === 1)
  if (enabledHooks.length === 0) {
    return { delivered: 0, failed: 0, errors: [] }
  }

  let delivered = 0
  let failed = 0
  const errors: string[] = []

  const rawFetch = fetchImpl ?? globalThis.fetch
  for (const hook of enabledHooks) {
    try {
      const targetUrl = decryptSecret(hook.url)
      await assertSafeWebhookUrl(targetUrl)
      const res = await rawFetch.call(globalThis, targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formatWebhookPayload(hook.provider, alert)),
      })
      if (res.ok) {
        delivered++
      } else {
        failed++
        errors.push(`${hook.name}: HTTP ${res.status}`)
      }
    } catch (err) {
      failed++
      errors.push(
        `${hook.name}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  return { delivered, failed, errors }
}
