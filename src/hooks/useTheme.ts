import { createSharedComposable, usePreferredDark } from "@vueuse/core"
import { useSettingStore } from "@/store/setting"
import { THEME_COLOR } from "@/utils/constants"
import type { Theme, ThemePreference } from "@/type"
import type { GlobalThemeOverrides } from "naive-ui"

export const useTheme = createSharedComposable(() => {
  const settingStore = useSettingStore()
  const prefersDark = usePreferredDark()
  const themePreference = computed(() => settingStore.getSetting("theme"))
  const theme = computed<Theme>(() => {
    if (themePreference.value === "system") {
      return prefersDark.value ? "dark" : "light"
    }
    return themePreference.value
  })
  const currentThemeColor = computed(() => THEME_COLOR[theme.value])

  const themeOverrides: ComputedRef<GlobalThemeOverrides> = computed(() => ({
    common: {
      primaryColor: currentThemeColor.value.primary,
      primaryColorHover: currentThemeColor.value.primaryHover,
      inputColor: currentThemeColor.value.cardBg,
      popoverColor: currentThemeColor.value.cardBg,
      hoverColor: currentThemeColor.value.hoverColor,
    },
    Button: {
      colorPressedPrimary: currentThemeColor.value.primaryHover,
      waveOpacity: 0,
      borderRadiusSmall: "6px",
      borderRadiusMedium: "6px",
    },
    Dialog: {
      borderRadius: "18px",
    },
    Input: {
      color: currentThemeColor.value.cardBg,
      textColor: currentThemeColor.value.textPrimary,
      boxShadowActive: "none",
      boxShadowFocus: "none",
      borderRadius: "6px",
    },
    Select: {
      boxShadowFocus: "none",
      boxShadowActive: "none",
    },
    SelectOption: {
      color: currentThemeColor.value.cardBg,
      textColor: currentThemeColor.value.textPrimary,
    },
    Form: {
      labelTextColor: currentThemeColor.value.textPrimary,
    },
    Radio: {
      buttonColor: currentThemeColor.value.cardBg,
      buttonTextColor: currentThemeColor.value.textPrimary,
      buttonColorActive: currentThemeColor.value.primary,
      buttonBorderColorActive: currentThemeColor.value.primary,
      buttonTextColorActive: "#fff",
      buttonBorderRadius: "6px",
    },
    Tag: {
      colorBordered: currentThemeColor.value.cardBg,
      closeIconColor: currentThemeColor.value.textPrimary,
    },
    LoadingBar: {
      colorLoading: "#18A058",
    },
    Popover: {
      borderRadius: "12px",
    },
    Dropdown: {
      borderRadius: "12px",
    },
    Card: {
      borderRadius: "12px",
    },
  }))

  const setTheme = (value: ThemePreference) => {
    settingStore.setSetting("theme", value)
  }

  let rafId1: number | null = null
  let rafId2: number | null = null

  const clearThemeSwitching = () => {
    if (rafId1 !== null) {
      cancelAnimationFrame(rafId1)
      rafId1 = null
    }
    if (rafId2 !== null) {
      cancelAnimationFrame(rafId2)
      rafId2 = null
    }
  }

  const applyThemeAttribute = (_theme: Theme, disableTransition: boolean) => {
    const root = document.documentElement
    if (!root) return

    if (!disableTransition) {
      root.dataset.theme = _theme
      return
    }

    clearThemeSwitching()
    root.classList.add("theme-switching")
    root.dataset.theme = _theme

    rafId1 = requestAnimationFrame(() => {
      rafId1 = null
      rafId2 = requestAnimationFrame(() => {
        rafId2 = null
        root.classList.remove("theme-switching")
      })
    })
  }

  watch(
    theme,
    (nextTheme, prevTheme) => {
      applyThemeAttribute(
        nextTheme,
        prevTheme !== undefined && prevTheme !== nextTheme,
      )
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    clearThemeSwitching()
    document.documentElement?.classList.remove("theme-switching")
  })

  return {
    theme,
    themePreference,
    themeOverrides,
    setTheme,
  }
})
