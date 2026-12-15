<template>
  <div class="right-aside-area group/right-aside h-full rounded-lg">
    <WindowIconWrapper
      :tabs="tabs"
      :active="activeWindowId"
      @update:active="updateActiveWindowId"
      @close-all-tabs="closeAllTabsExceptCurrent"
      @save-all-tabs="onSaveAllTabs"
      @save-all-tabs-and-close="onSaveAllTabsAndClose"
      @close-duplicate-tabs="onCloseDuplicateTabs"
    />
    <div class="scrollbar-none h-[calc(100vh-76px)] overflow-y-auto px-3 py-1">
      <TabsWrapper
        v-if="tabs[activeWindowId] && !isEmpty(tabs[activeWindowId])"
        class="content-fade-in"
        :tabs="tabs[activeWindowId]"
        :window-id="activeWindowId"
        :selected-tab-ids="batchTabsStore.selectedTabIds"
        :show-checkbox="
          batchCollectionStore.selectedCollectionIds.length <= 0 &&
          batchCardStore.selectedCardIds.length <= 0 &&
          !duplicateCardStore.isFindDuplicate &&
          !draggableStore.draggable
        "
        @remove-tab="removeTab"
        @active-tab="activeTab"
        @drag-end="onDragEnd"
        @check="onHandleCheckbox"
      />
      <div
        v-else-if="tabs[activeWindowId] && isEmpty(tabs[activeWindowId])"
        class="flex-nowrap overflow-hidden whitespace-nowrap py-3 text-center font-thin text-text-secondary transition-opacity duration-200 ease-out group-data-[collapsed=true]/side:pointer-events-none group-data-[collapsed=true]/side:opacity-0"
      >
        {{ ft("no-tabs") }}
      </div>
    </div>
  </div>
  <BatchTabAction />
</template>

<script setup lang="ts">
import dataManager from "@/db"
import { db } from "@/db/database"
import { useChromeTabs } from "@/hooks/useChromeTabs.ts"
import { debounce } from "lodash-es"
import TabsWrapper from "./components/tabs-wrapper.vue"
import type { SortableEvent } from "vue-draggable-plus"
import type { Card as iCard } from "@/type"
import { useBatchTabsStore } from "@/store/batch-tabs"
import { useBatchCollectionStore } from "@/store/batch-collection"
import { useBatchCardStore } from "@/store/batch-card"
import BatchTabAction from "./components/batch-tab-action.vue"
import { useDraggableStore } from "@/store/draggable"
import { useDuplicateCardStore } from "@/store/duplicate-card"
import WindowIconWrapper from "./components/window-icon-wrapper.vue"
import { useHelpi18n } from "@/hooks/useHelpi18n"
import { isNewTabPage } from "@/utils"
import dayjs from "dayjs"
import { useSpacesStore } from "@/store/spaces"
import { useSettingStore } from "@/store/setting"
import { useShortcutHotkeys } from "@/hooks/useShortcutHotkeys"
import { useDeleteDialog } from "@/hooks/useDeleteDialog.tsx"

const { ft } = useHelpi18n()
const draggableStore = useDraggableStore()
const duplicateCardStore = useDuplicateCardStore()
const {
  tabs,
  getTabs,
  removeTab,
  removeTabs,
  activeTab,
  moveTab,
  activeWindowId,
  updateActiveWindowId,
  closeAllTabsExceptCurrent,
} = useChromeTabs()
const batchTabsStore = useBatchTabsStore()
const batchCollectionStore = useBatchCollectionStore()
const batchCardStore = useBatchCardStore()
const spaceStore = useSpacesStore()

async function refreshTabs() {
  await getTabs()
}

const isEmpty = (tabs: any[]) => {
  return tabs.filter((tab) => !isNewTabPage(tab.url)).length <= 0
}

const debounceRefreshTabs = debounce(refreshTabs, 300, {
  leading: false,
  trailing: true,
})

chrome.tabs.onUpdated.addListener(debounceRefreshTabs)
chrome.tabs.onMoved.addListener(debounceRefreshTabs)
chrome.tabs.onRemoved.addListener(debounceRefreshTabs)
chrome.tabs.onAttached.addListener(debounceRefreshTabs)

const onDragEnd = async (evt: SortableEvent) => {
  const { item: itemEl, to, oldIndex, newIndex, from } = evt
  const { id, windowid } = itemEl.dataset
  if (from === to && oldIndex === newIndex) return
  if (to.classList.contains("card-wrapper")) {
    const toClollectionId = to.getAttribute("data-collectionid")
    const title = itemEl.getAttribute("data-title") as string
    const url = itemEl.getAttribute("data-url") as string
    const favicon = itemEl.getAttribute("data-favicon") as string
    let faviconId = null
    if (favicon) {
      faviconId = await dataManager.addFavicon(favicon)
    }
    await dataManager.addCard(
      {
        title,
        url,
        collectionId: Number(toClollectionId),
        description: "",
        ...(faviconId && { faviconId }),
      },
      newIndex!,
    )
  } else {
    await moveTab(
      Number(id),
      Number(newIndex),
      Number(to.dataset.windowid ?? windowid),
    )
    await refreshTabs()
  }
}

onMounted(async () => {
  await refreshTabs()
  window.addEventListener("beforeunload", removeListener)
})

const removeListener = () => {
  chrome.tabs.onUpdated.removeListener(debounceRefreshTabs)
  chrome.tabs.onMoved.removeListener(debounceRefreshTabs)
  chrome.tabs.onRemoved.removeListener(debounceRefreshTabs)
  chrome.tabs.onAttached.removeListener(debounceRefreshTabs)
  window.removeEventListener("beforeunload", removeListener)
}

const onHandleCheckbox = (e: boolean, tab: iCard) => {
  if (e) {
    batchTabsStore.addSelectedTab(tab)
  } else {
    batchTabsStore.removeSelectedTab(tab.id)
  }
}

const onSaveAllTabs = async (windowId: number | string) => {
  const filteredTabs = tabs.value[windowId].filter(
    (tab) => !isNewTabPage(tab.url),
  )
  if (filteredTabs.length <= 0) return
  await db.transaction(
    "rw",
    db.collections,
    db.cards,
    db.favicons,
    async () => {
      const newCollectionId = await dataManager.addCollection({
        title: dayjs().format("MMM DD [at] HH:mm"),
        spaceId: spaceStore.activeId,
        labelIds: [],
      })
      await dataManager.saveTabsToCollection(filteredTabs, newCollectionId!)
    },
  )
}

const onSaveAllTabsAndClose = async (windowId: number | string) => {
  await onSaveAllTabs(windowId)
  await closeAllTabsExceptCurrent(Number(windowId))
}

const onCloseDuplicateTabs = async (windowId: number | string) => {
  const currentTabs = tabs.value[windowId]
  const urlMap = new Set<string>()
  const duplicateTabsIds: number[] = []
  for (const tab of currentTabs) {
    if (urlMap.has(tab.url)) {
      duplicateTabsIds.push(tab.id!)
    } else {
      urlMap.add(tab.url)
    }
  }
  await removeTabs(duplicateTabsIds)
  await refreshTabs()
}

const { open: openConfirmDialog } = useDeleteDialog()

const shortcuts = computed(() => {
  const sc = useSettingStore().getSetting("shortcutSettings")
  return [
    {
      shortcut: sc.saveAllTabs,
      handler: () =>
        openConfirmDialog({
          title: ft("tips-title"),
          content: ft("save-all-tabs-confirm"),
          onPositiveClick: () => onSaveAllTabs(activeWindowId.value),
        }),
    },
    {
      shortcut: sc.saveAllTabsAndClose,
      handler: () =>
        openConfirmDialog({
          title: ft("tips-title"),
          content: ft("save-all-tabs-and-close-confirm"),
          onPositiveClick: () => onSaveAllTabsAndClose(activeWindowId.value),
        }),
    },
    {
      shortcut: sc.closeDuplicateTabs,
      handler: () =>
        openConfirmDialog({
          title: ft("tips-title"),
          content: ft("close-duplicate-tabs-confirm"),
          onPositiveClick: () => onCloseDuplicateTabs(activeWindowId.value),
        }),
    },
    {
      shortcut: sc.closeAllTabs,
      handler: () =>
        openConfirmDialog({
          title: ft("tips-title"),
          content: ft("close-all-tabs-confirm"),
          onPositiveClick: () =>
            closeAllTabsExceptCurrent(activeWindowId.value),
        }),
    },
  ]
})
useShortcutHotkeys(shortcuts)
</script>
