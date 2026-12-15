<template>
  <template v-if="!draggableStore.draggable">
    <template v-if="isContentLoading">
      <SkeletonContent v-if="showSkeleton" class="content-fade-in" />
      <div v-else class="h-[calc(100vh-60px)] bg-content-color" />
    </template>
    <DynamicScroller
      v-else-if="collections?.length"
      ref="scrollerRef"
      :key="spacesStore.activeId"
      :data-space-id="spacesStore.activeId"
      :items="collections"
      :min-item-size="160"
      class="dynamic-scroller-optimize content-fade-in scrollbar-thin scrollbar-gutter-stable h-[calc(100vh-60px)] overflow-y-auto"
      key-field="id"
      @scroll.passive="handleScroll"
    >
      <template #default="{ item, index, active }">
        <DynamicScrollerItem
          :item="item"
          :index="index"
          :active="active"
          :data-index="index"
          :data-collection-id="item.id"
          :data-active="active"
          class="py-2 pl-4 pr-2"
        >
          <CollectionCollapse :collection="item">
            <template #cards="{ collection }">
              <CardsWrapper
                :cards="collection.cards"
                :collection-id="collection.id"
              />
            </template>
          </CollectionCollapse>
        </DynamicScrollerItem>
      </template>
    </DynamicScroller>
    <EmptySpace v-else class="content-fade-in" />
    <BatchCardAction />
    <BatchCollectionAction />
  </template>
  <template v-else>
    <title-dragable :collections="sortedCollections" />
  </template>
</template>

<script setup lang="ts">
import { useDraggableStore } from "@/store/draggable.ts"
import { useSortStore } from "@/store/sort.ts"
import { useSpacesStore } from "@/store/spaces.ts"
import { useTagsStore } from "@/store/tags.ts"
import { useExpandStore } from "@/store/expand"
import CardsWrapper from "@/views/content/components/cards-wrapper.vue"
import TitleDragable from "@/views/content/components/title-draggable.vue"
import { DynamicScroller, DynamicScrollerItem } from "vue-virtual-scroller"
import "vue-virtual-scroller/dist/vue-virtual-scroller.css"
import BatchCardAction from "./components/batch-card-action.vue"
import CollectionCollapse from "./components/collection-collapse.vue"
import BatchCollectionAction from "./components/batch-collection-action.vue"
import SkeletonContent from "@/components/skeleton-content.vue"
import { Collection } from "@/type"
import EmptySpace from "@/components/empty-space.vue"
import {
  useScrollPosition,
  type MainScrollerRef,
} from "@/hooks/useScrollPosition"

const spacesStore = useSpacesStore()
const tagsStore = useTagsStore()
const sortStore = useSortStore()
const draggableStore = useDraggableStore()
const expandStore = useExpandStore()

const { loading } = inject<{ loading: Ref<boolean> | boolean }>("loading", {
  loading: false,
})

const isContentLoading = computed(
  () => unref(loading) || !spacesStore.isCollectionsReady,
)

const showSkeleton = ref(false)
let skeletonTimer: ReturnType<typeof setTimeout> | null = null

watch(
  isContentLoading,
  (isLoading) => {
    if (skeletonTimer) {
      clearTimeout(skeletonTimer)
      skeletonTimer = null
    }
    if (!isLoading) {
      showSkeleton.value = false
      return
    }
    skeletonTimer = setTimeout(() => {
      showSkeleton.value = true
      skeletonTimer = null
    }, 120)
  },
  { immediate: true },
)

onUnmounted(() => {
  if (skeletonTimer) {
    clearTimeout(skeletonTimer)
    skeletonTimer = null
  }
})

const zhCollator = new Intl.Collator("zh")

const filteredCollections = computed(() => {
  let baseCollections = spacesStore.collections
  if (tagsStore.selectedTagIds.length) {
    return baseCollections.filter((item) => {
      if (tagsStore.tagFilterType === "AND") {
        return tagsStore.selectedTagIds.every((id) =>
          item.labelIds.includes(id),
        )
      }
      return tagsStore.selectedTagIds.some((id) => item.labelIds.includes(id))
    })
  }
  return baseCollections
})

const sortedCollections = computed(() => {
  if (sortStore.sortOrder === "draggable") {
    return filteredCollections.value
  }
  return [...filteredCollections.value].sort(sortCollections)
})

const collections = computed(() => {
  const draft = spacesStore.draftCollection
  if (!draft) return sortedCollections.value
  const list = [...sortedCollections.value]
  const anchorIndex = list.findIndex((c) => c.id === draft.anchorId)
  const index =
    anchorIndex === -1 ? 0 : anchorIndex + (draft.side === "after" ? 1 : 0)
  list.splice(index, 0, draft.item)
  return list
})

// 排序函数抽离
function sortCollections(a: Collection, b: Collection) {
  switch (sortStore.sortOrder) {
    case "title-asc":
      return zhCollator.compare(a.title, b.title)
    case "title-desc":
      return -zhCollator.compare(a.title, b.title)
    case "created-at-asc":
      return (a.createdAt ?? 0) - (b.createdAt ?? 0)
    case "created-at-desc":
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    default:
      return 0
  }
}

const scrollerRef = ref<MainScrollerRef | null>(null)

const { handleScroll, scrollToCard } = useScrollPosition(
  scrollerRef,
  () => collections.value,
)

watch(
  () =>
    [
      spacesStore.locateTarget,
      spacesStore.isCollectionsReady,
      scrollerRef.value,
    ] as const,
  async ([target, ready, scroller]) => {
    if (!target || !ready || spacesStore.activeId !== target.spaceId) return
    const { collectionId, cardId } = target
    if (draggableStore.draggable) draggableStore.setDraggable(false)
    if (!filteredCollections.value.some((c) => c.id === collectionId)) {
      tagsStore.resetSelectedTag()
    }
    if (!expandStore.isCollectionExpanded(collectionId)) {
      expandStore.toggleCollection(collectionId)
    }
    // 退出拖拽或清空过滤后 scroller 会重新挂载，届时再次触发
    if (!scroller) return
    spacesStore.locateTarget = undefined
    const cardEl = await scrollToCard(collectionId, cardId)
    cardEl?.animate(
      [
        { outline: "2px solid var(--primary)", outlineOffset: "3px" },
        { outline: "2px solid transparent", outlineOffset: "3px" },
      ],
      { duration: 700, iterations: 3, easing: "ease-in-out" },
    )
  },
)

watch(
  () => spacesStore.draftCollection,
  async (draft) => {
    if (!draft || draft.anchorId !== undefined) return
    await nextTick()
    scrollerRef.value?.scrollToItem(0)
  },
)
</script>

<style scoped>
.dynamic-scroller-optimize :deep(.vue-recycle-scroller__item-view) {
  overflow: visible !important;
}
</style>
