import { useLocalStorage } from "@vueuse/core"
import { defineStore } from "pinia"
import type { iSetting } from "@/type"
import {
  DEFAULT_SHORTCUT_SETTINGS,
  DEFAULT_SYNC_INTERVAL_MINUTES,
  SYNC_INTERVAL_MINUTES,
} from "@/utils/constants"
import syncManager from "@/sync/syncManager"
import { useI18n } from "vue-i18n"
import { hasExtensionLocalStorage } from "@/utils/platform"

export const useSettingStore = defineStore("Setting", () => {
  const { locale } = useI18n()
  const setting = useLocalStorage<iSetting>("setting", {
    language: "en-US",
    theme: "system",
    openInNewWindow: true,
    rememberScrollPosition: false,
    openCardsInGroup: false,
    hideRightClickMenu: false,
    saveAfterOperationTime: DEFAULT_SYNC_INTERVAL_MINUTES,
    shortcutSettings: { ...DEFAULT_SHORTCUT_SETTINGS },
  })

  setting.value.saveAfterOperationTime ??= DEFAULT_SYNC_INTERVAL_MINUTES

  // 主题跟随系统是默认行为；旧版本中显式选择的浅色/深色会保留。
  if (!["system", "light", "dark"].includes(setting.value.theme)) {
    setting.value.theme = "system"
  }

  // 迁移：为旧版本用户补齐缺失的快捷键配置
  const defaultShortcutSettings: iSetting["shortcutSettings"] = {
    ...DEFAULT_SHORTCUT_SETTINGS,
  }
  if (!setting.value.shortcutSettings) {
    // 整个字段不存在，直接填默认
    ;(setting.value as iSetting).shortcutSettings = defaultShortcutSettings
  } else {
    // 字段存在但缺键，做一次性补齐（保留用户已有配置）
    ;(setting.value as iSetting).shortcutSettings = {
      ...defaultShortcutSettings,
      ...setting.value.shortcutSettings,
    }
  }

  const setSetting = <K extends keyof iSetting>(key: K, value: iSetting[K]) => {
    setting.value[key] = value
  }

  const getSetting = <K extends keyof iSetting>(key: K) => {
    return setting.value[key]
  }

  watchEffect(() => {
    syncManager.setInterval(setting.value.saveAfterOperationTime)
  })

  watchEffect(async () => {
    if (!hasExtensionLocalStorage()) return
    const hideRightClickMenu = setting.value.hideRightClickMenu
    const syncIntervalMinutes = setting.value.saveAfterOperationTime
    await chrome.storage.local.set({
      hideRightClickMenu,
      [SYNC_INTERVAL_MINUTES]: syncIntervalMinutes,
    })
  })

  watchEffect(() => {
    locale.value = setting.value.language
  })

  return {
    setting,
    setSetting,
    getSetting,
  }
})
