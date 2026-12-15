<template>
  <VueDraggable
    :model-value="spaces"
    item-key="id"
    class="flex flex-col gap-y-1"
    ghost-class="sortable-ghost-dashed-border"
    :disabled="isMobileWeb || layoutStore.isLeftCollapsed"
    @end="onDragEnd"
  >
    <div
      v-for="item in spaces"
      :key="item.title"
      class="space-item flex w-full cursor-pointer flex-nowrap items-center gap-x-2.5 whitespace-nowrap rounded-lg px-2 py-1.5 font-medium text-text-primary"
      :data-id="item.id"
      :class="
        activeSpaceId === item.id
          ? 'bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] font-semibold !text-primary'
          : 'hover:bg-[color-mix(in_srgb,var(--textPrimary)_6%,transparent)]'
      "
      @click="onHandleSpaceClick(item)"
    >
      <popoverWrapper
        :message="item.title"
        :disabled="!layoutStore.isLeftCollapsed"
        placement="right"
      >
        <n-button
          :tertiary="activeSpaceId !== item.id"
          :secondary="activeSpaceId === item.id"
          size="small"
          :type="activeSpaceId === item.id ? 'primary' : 'default'"
          class="w-[28px] flex-shrink-0 !shadow-btn-shadow !transition-none"
        >
          <template #icon>
            <n-icon
              size="18"
              :component="item.icon ? ICON_LIST[item.icon] : StorefrontOutline"
            />
          </template>
        </n-button>
      </popoverWrapper>
      <div
        class="select-none text-ellipsis transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[collapsed=true]/side:-translate-x-1 group-data-[collapsed=true]/side:opacity-0"
      >
        {{ item.title }}
      </div>
    </div>
  </VueDraggable>
</template>

<script setup lang="ts">
import { VueDraggable, SortableEvent } from "vue-draggable-plus"
import { Space } from "@/type.ts"
import { ICON_LIST } from "@/utils/constants.ts"
import { StorefrontOutline } from "@vicons/ionicons5"
import { useLayoutStore } from "@/store/layout"
import popoverWrapper from "@/components/popover-wrapper.vue"
import { isWeb } from "@/utils/platform"
import { useMediaQuery } from "@vueuse/core"

const layoutStore = useLayoutStore()
const mobileLayoutQuery = useMediaQuery("(max-width: 999px)")
const isMobileWeb = computed(() => isWeb && mobileLayoutQuery.value)

defineProps<{
  spaces: Space[]
  activeSpaceId: number
}>()

const emit = defineEmits<{
  (e: "click", tab: Space): void
  (e: "dragEnd", event: SortableEvent): void
}>()

const onDragEnd = (e: SortableEvent) => {
  emit("dragEnd", e)
}

const onHandleSpaceClick = (item: Space) => {
  emit("click", item)
}
</script>
