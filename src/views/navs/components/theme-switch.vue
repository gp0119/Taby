<template>
  <div class="flex w-full items-center justify-between">
    <div class="flex select-none items-center gap-x-2">
      <n-button tertiary size="small" class="w-[28px]">
        <template #icon>
          <n-icon size="18" :component="ColorPalette" />
        </template>
      </n-button>
      <span class="whitespace-nowrap">{{ ft("theme") }}</span>
    </div>
    <div class="flex items-center gap-x-2">
      <n-button
        :tertiary="themePreference === 'system'"
        :quaternary="themePreference !== 'system'"
        size="small"
        class="w-[28px] px-0"
        :title="ft('theme-system')"
        :aria-label="ft('theme-system')"
        @click="setTheme('system')"
      >
        <template #icon>
          <n-icon size="18" :component="Contrast" />
        </template>
      </n-button>
      <n-button
        :tertiary="themePreference === 'light'"
        :quaternary="themePreference !== 'light'"
        size="small"
        class="w-[28px] px-0"
        :title="ft('theme-light')"
        :aria-label="ft('theme-light')"
        @click="setTheme('light')"
      >
        <template #icon>
          <n-icon size="18" :component="Light" />
        </template>
      </n-button>
      <n-button
        :tertiary="themePreference === 'dark'"
        :quaternary="themePreference !== 'dark'"
        size="small"
        class="w-[28px] px-0"
        :title="ft('theme-dark')"
        :aria-label="ft('theme-dark')"
        @click="setTheme('dark')"
      >
        <template #icon>
          <n-icon size="18" :component="Moon" />
        </template>
      </n-button>
    </div>
  </div>
</template>

<script setup lang="tsx">
import { ColorPalette, Contrast, Light, Moon } from "@vicons/carbon"
import { useHelpi18n } from "@/hooks/useHelpi18n"
import { useTheme } from "@/hooks/useTheme"

const { setTheme, themePreference } = useTheme()
const { ft } = useHelpi18n()
</script>
