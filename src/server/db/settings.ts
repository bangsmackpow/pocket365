import { z } from 'zod'
import { getDb } from './index'
import { appSettings } from './schema'

export const runtimeSettingsSchema = z.object({
  defaultPageSize: z.number().int().min(10).max(100),
  auditRetentionDays: z.number().int().min(7).max(3650),
  organizationBanner: z.string().max(240),
  bulkJobDelayMs: z.number().int().min(0).max(5000),
  autoRemediateDrift: z.boolean().default(false),
})

export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>

export const DEFAULT_RUNTIME_SETTINGS: RuntimeSettings = {
  defaultPageSize: 25,
  auditRetentionDays: 90,
  organizationBanner: '',
  bulkJobDelayMs: 150,
  autoRemediateDrift: false,
}

const RUNTIME_SETTINGS_CACHE_TTL_MS = 30_000
let runtimeSettingsCache: {
  settings: RuntimeSettings
  cachedAt: number
} | null = null

export function evictRuntimeSettingsCache(): void {
  runtimeSettingsCache = null
}

export async function getRuntimeSettings(): Promise<RuntimeSettings> {
  if (
    runtimeSettingsCache &&
    Date.now() - runtimeSettingsCache.cachedAt < RUNTIME_SETTINGS_CACHE_TTL_MS
  ) {
    return runtimeSettingsCache.settings
  }

  const db = getDb()
  const rows = await db.select().from(appSettings).all()
  const merged: Record<string, unknown> = { ...DEFAULT_RUNTIME_SETTINGS }

  for (const row of rows) {
    if (row.key in DEFAULT_RUNTIME_SETTINGS) {
      try {
        merged[row.key] = JSON.parse(row.valueJson)
      } catch {
        // Keep default if stored JSON is malformed
      }
    }
  }

  const parsed = runtimeSettingsSchema.safeParse(merged)
  const settings = parsed.success ? parsed.data : DEFAULT_RUNTIME_SETTINGS
  runtimeSettingsCache = { settings, cachedAt: Date.now() }
  return settings
}

export async function updateRuntimeSettings(
  updates: Partial<RuntimeSettings>,
  updatedBy: string,
): Promise<RuntimeSettings> {
  const current = await getRuntimeSettings()
  const next = runtimeSettingsSchema.parse({
    ...current,
    ...updates,
  })

  const db = getDb()
  const now = Date.now()
  const entries = Object.entries(next) as Array<[keyof RuntimeSettings, unknown]>

  for (const [key, value] of entries) {
    await db
      .insert(appSettings)
      .values({
        key,
        valueJson: JSON.stringify(value),
        updatedBy,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          valueJson: JSON.stringify(value),
          updatedBy,
          updatedAt: now,
        },
      })
      .run()
  }

  evictRuntimeSettingsCache()
  return next
}
