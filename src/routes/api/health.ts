import { createFileRoute } from '@tanstack/react-router'
import { isAdminRole } from '~/server/auth/roles'
import { getSessionFromRequest } from '~/server/auth/session'
import { getCloudflareEnv } from '~/server/cf/env'
import { checkDatabaseHealth } from '~/server/db'
import { getEffectiveConfigReadiness } from '~/server/setup/service'

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const dbHealth = await checkDatabaseHealth()
        const healthy = dbHealth.ok
        const timestamp = new Date().toISOString()

        let isAdminCaller = false
        try {
          const session = await getSessionFromRequest(request)
          isAdminCaller = Boolean(session && isAdminRole(session.role))
        } catch {
          isAdminCaller = false
        }

        if (!isAdminCaller) {
          return Response.json(
            {
              status: healthy ? 'ok' : 'degraded',
              app: 'pocket365',
              timestamp,
            },
            {
              status: healthy ? 200 : 503,
              headers: {
                'Cache-Control': 'no-store',
              },
            },
          )
        }

        const config = await getEffectiveConfigReadiness()
        const cfEnv = getCloudflareEnv()

        return Response.json(
          {
            status: healthy ? 'ok' : 'degraded',
            app: 'pocket365',
            runtime: 'cloudflare-workers',
            deploymentMode: config.deploymentMode,
            timestamp,
            checks: {
              database: dbHealth.ok ? 'ready' : 'unavailable',
              kvBound: Boolean(cfEnv.POCKET365_KV),
              r2Bound: Boolean(cfEnv.POCKET365_R2),
              queueBound: Boolean(cfEnv.POCKET365_QUEUE),
              singleTenantConfigured: config.singleTenantConfigured,
              oidcConfigured: config.oidcConfigured,
              graphConfigured: config.graphConfigured,
              graphAuthMode: config.graphAuthMode,
              rbacConfigured: config.rbacConfigured,
              sessionSecretConfigured: config.sessionSecretConfigured,
              encryptionKeyConfigured: config.encryptionKeyConfigured,
              httpsBaseUrl: config.appBaseUrlHttps,
            },
          },
          {
            status: healthy ? 200 : 503,
            headers: {
              'Cache-Control': 'no-store',
            },
          },
        )
      },
    },
  },
})
