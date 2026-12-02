import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { DEFAULT_ORG_ID } from '~/server/orgs/service'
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
const runtimeSettingsCache = new Map<
  string,
  { settings: RuntimeSettings; cachedAt: number }
>()

export function evictRuntimeSettingsCache(organizationId?: string): void {
  if (organizationId) {
    runtimeSettingsCache.delete(organizationId.trim() || DEFAULT_ORG_ID)
  } else {
    runtimeSettingsCache.clear()
  }
}

function runtimeSettingDbKey(
  organizationId: string,
  settingKey: keyof RuntimeSettings,
): string {
  return organizationId === DEFAULT_ORG_ID
    ? settingKey
    : `org:${organizationId}:runtime.${settingKey}`
}

export async function getRuntimeSettings(
  organizationId = DEFAULT_ORG_ID,
): Promise<RuntimeSettings> {
  const orgId = organizationId.trim() || DEFAULT_ORG_ID
  const cached = runtimeSettingsCache.get(orgId)
  if (cached && Date.now() - cached.cachedAt < RUNTIME_SETTINGS_CACHE_TTL_MS) {
    return cached.settings
  }

  const settingKeys = Object.keys(DEFAULT_RUNTIME_SETTINGS) as Array<
    keyof RuntimeSettings
  >
  const keyToSetting = new Map<string, keyof RuntimeSettings>()
  for (const k of settingKeys) {
    keyToSetting.set(runtimeSettingDbKey(orgId, k), k)
  }

  const db = getDb()
  const rows = await db
    .select()
    .from(appSettings)
    .where(inArray(appSettings.key, Array.from(keyToSetting.keys())))
    .all()
  const merged: Record<string, unknown> = { ...DEFAULT_RUNTIME_SETTINGS }

  for (const row of rows) {
    const settingKey = keyToSetting.get(row.key)
    if (settingKey) {
      try {
        merged[settingKey] = JSON.parse(row.valueJson)
      } catch {
        // Keep default if stored JSON is malformed
      }
    }
  }

  const parsed = runtimeSettingsSchema.safeParse(merged)
  const settings = parsed.success ? parsed.data : DEFAULT_RUNTIME_SETTINGS
  runtimeSettingsCache.set(orgId, { settings, cachedAt: Date.now() })
  return settings
}

export async function updateRuntimeSettings(
  updates: Partial<RuntimeSettings>,
  updatedBy: string,
  organizationId = DEFAULT_ORG_ID,
): Promise<RuntimeSettings> {
  const orgId = organizationId.trim() || DEFAULT_ORG_ID
  const current = await getRuntimeSettings(orgId)
  const next = runtimeSettingsSchema.parse({
    ...current,
    ...updates,
  })

  const db = getDb()
  const now = Date.now()
  const entries = Object.entries(next) as Array<[keyof RuntimeSettings, unknown]>

  for (const [settingKey, value] of entries) {
    const dbKey = runtimeSettingDbKey(orgId, settingKey)
    await db
      .insert(appSettings)
      .values({
        key: dbKey,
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

  evictRuntimeSettingsCache(orgId)
  return next
}
