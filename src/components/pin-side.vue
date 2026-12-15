<template>
  <div
    class="group/side fixed bottom-0 top-0 z-10 h-full translate-x-0 rounded-xl bg-body-color transition-[width,padding,transform,box-shadow] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
    :data-collapsed="isCollapsed ? 'true' : 'false'"
    :class="[
      side === 'left' ? 'left-0' : 'right-0',
      mode === 'hover' && hoverActive ? 'shadow-collection-shadow' : '',
      isCollapsed ? 'p-0' : 'px-2',
    ]"
    :style="{
      width: `${isCollapsed ? collapsedWidth : width}px`,
    }"
    @mouseleave="handleMouseAction('leave')"
  >
    <aside
      class="flex h-full flex-col gap-y-2 py-2"
      @mouseenter="handleMouseAction('enter')"
    >
      <div
        class="relative isolate flex-1 overflow-y-hidden rounded-xl before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-xl before:bg-card-color before:transition-opacity before:duration-[220ms] before:ease-[cubic-bezier(0.22,1,0.36,1)] before:content-['']"
        :class="isCollapsed ? 'before:opacity-0' : 'before:opacity-100'"
      >
        <slot />
      </div>
      <div
        v-if="$slots.footer"
        class="relative isolate rounded-xl p-[13px] before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-xl before:bg-card-color before:transition-opacity before:duration-[220ms] before:ease-[cubic-bezier(0.22,1,0.36,1)] before:content-['']"
        :class="isCollapsed ? 'before:opacity-0' : 'before:opacity-100'"
      >
        <slot name="footer" />
      </div>
    </aside>
    <!-- <div
      v-if="side === 'left'"
      class="absolute right-0 top-0 z-10 h-full w-2 cursor-ew-resize"
      style="background: transparent"
    /> -->
    <div
      v-if="mode === 'hover' && hoverActive"
      class="absolute top-0 z-[99999] h-full w-10 bg-transparent"
      :class="{
        '-right-10': side === 'left',
        '-left-10': side === 'right',
      }"
    />
  </div>
</template>

<script setup lang="ts">
import { debounce } from "lodash-es"
import type { layoutMode } from "@/type"
import { useCanHover } from "@/hooks/useCanHover"

const props = withDefaults(
  defineProps<{
    side: "left" | "right"
    hovering: boolean
    mode: layoutMode
    collapsedWidth?: number
    width?: number
  }>(),
  {
    collapsedWidth: 60,
    width: 220,
  },
)

const emit = defineEmits<{
  (e: "update:hovering", hovering: boolean): void
}>()

const canHover = useCanHover()
const hoverActive = computed(() => canHover.value && props.hovering)
const isCollapsed = computed(
  () =>
    props.mode === "collapse" || (props.mode === "hover" && !hoverActive.value),
)
let openPopconfirms = 0
let pointerInside = false

provide("onPopconfirmShowChange", (show: boolean) => {
  openPopconfirms += show ? 1 : -1
  if (openPopconfirms === 0 && !pointerInside) handleMouseAction("leave")
})

const handleMouseAction = debounce((type: "enter" | "leave") => {
  pointerInside = type === "enter"
  if (!canHover.value || props.mode !== "hover") return
  if (type === "enter") {
    if (!props.hovering) {
      emit("update:hovering", true)
    }
  } else {
    if (props.hovering && openPopconfirms === 0) {
      emit("update:hovering", false)
    }
  }
}, 120)

onUnmounted(() => {
  handleMouseAction.cancel()
})
</script>
