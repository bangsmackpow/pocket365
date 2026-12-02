import {
  runAutomatedAlertChecks,
  runScheduledAlertSweep,
} from '~/server/alerts/engine'
import { pruneExpiredDatabaseRecords } from '~/server/db/maintenance'
import { drainQueuedJobs, processJobById } from '~/server/graph/jobs'
import { refreshTenantPostureSnapshot } from '~/server/graph/posture-snapshots'
import { type CloudflareEnv, type Pocket365QueueMessage } from './env'

/**
 * Executed on Cloudflare Cron Triggers (`triggers.crons` in wrangler.jsonc).
 * Drains pending async jobs, prunes expired D1 records, and runs automated alert sweeps.
 */
export async function handleCloudflareScheduled(_params: {
  controller?: ScheduledController
  env?: CloudflareEnv
}): Promise<{ jobsProcessed: number; alertsTriggered: number }> {
  let jobsProcessed = 0
  let alertsTriggered = 0

  try {
    jobsProcessed = await drainQueuedJobs(10)
  } catch (err) {
    console.error('[pocket365] Scheduled job drain error:', err)
  }

  try {
    await pruneExpiredDatabaseRecords()
  } catch (err) {
    console.error('[pocket365] Scheduled D1 maintenance error:', err)
  }

  try {
    const summary = await runScheduledAlertSweep()
    alertsTriggered = summary?.alertsTriggered ?? 0
  } catch (err) {
    console.error('[pocket365] Scheduled alert sweep error:', err)
  }

  return { jobsProcessed, alertsTriggered }
}

/**
 * Executed by Cloudflare Queues consumer when `POCKET365_QUEUE` is configured
 * (Workers Paid plan / SaaS mode).
 */
export async function handleCloudflareQueue(
  batch: MessageBatch<Pocket365QueueMessage>,
): Promise<void> {
  for (const msg of batch.messages) {
    try {
      const body = msg.body
      if (body?.kind === 'job' && typeof body.jobId === 'string') {
        await processJobById(body.jobId)
      } else if (
        body?.kind === 'posture_refresh' &&
        typeof body.organizationId === 'string' &&
        typeof body.managedTenantId === 'string'
      ) {
        await refreshTenantPostureSnapshot(
          body.organizationId,
          body.managedTenantId,
          { forceRefresh: true },
        )
      } else if (
        body?.kind === 'alert_sweep' &&
        typeof body.organizationId === 'string'
      ) {
        await runAutomatedAlertChecks(undefined, fetch, {
          organizationId: body.organizationId,
        })
      }
      msg.ack()
    } catch (err) {
      console.error('[pocket365] Queue message processing error:', err)
      msg.retry()
    }
  }
}
