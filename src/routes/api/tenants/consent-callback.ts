import { createFileRoute } from '@tanstack/react-router'
import { handleTenantAdminConsentCallback } from '~/server/tenants/consent-handler'

export const Route = createFileRoute('/api/tenants/consent-callback')({
  server: {
    handlers: {
      GET: async ({ request }) => handleTenantAdminConsentCallback(request),
    },
  },
})
