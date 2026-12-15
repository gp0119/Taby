import { useHelpi18n } from "@/hooks/useHelpi18n.ts"
import { useModal, NInput, NScrollbar, NIcon } from "naive-ui"
import dataManager from "@/db"
import { debounce } from "lodash-es"
import { Card } from "@/type"
import Favicon from "@/components/favicon.vue"
import { SearchOutline } from "@vicons/ionicons5"
import {
  useEventListener,
  useLocalStorage,
  useResizeObserver,
} from "@vueuse/core"
import { hasExtensionTabs } from "@/utils/platform"
import { openWebUrl, splitHighlightedText } from "@/utils/web"
import { useSpacesStore } from "@/store/spaces"

const FREQUENT_LIMIT = 10

export const useSearchModal = () => {
  const searchValue = ref("")
  const modal = useModal()
  const isOpen = ref(false)
  const cards = ref<Card[]>([])
  const currentIndex = ref(0)
  // 结果清空时保留旧条目，等高度收起动画结束再移除；高亮词随条目一起更新
  const displayCards = ref<Card[]>([])
  const highlightQuery = ref("")
  // 没有搜索词时展示常用网站，按打开次数排序
  const frequentRecords = useLocalStorage<
    { id: number; count: number; lastUsed: number }[]
  >("search-frequent-cards", [])

  function recordFrequent(cardId: number) {
    const prev = frequentRecords.value.find((r) => r.id === cardId)
    const rest = frequentRecords.value.filter((r) => r.id !== cardId)
    // 新网站挤掉排在最后的一个，否则次数为 1 的新网站永远进不来
    if (!prev) rest.splice(FREQUENT_LIMIT - 1)
    frequentRecords.value = [
      ...rest,
      { id: cardId, count: (prev?.count ?? 0) + 1, lastUsed: Date.now() },
    ].sort((a, b) => b.count - a.count || b.lastUsed - a.lastUsed)
  }

  async function getFrequentCards() {
    const result = await dataManager.getCardsByIds(
      frequentRecords.value.map((r) => r.id),
    )
    if (result.length < frequentRecords.value.length) {
      const ids = new Set(result.map((card) => card.id))
      frequentRecords.value = frequentRecords.value.filter((r) => ids.has(r.id))
    }
    return result
  }

  async function loadCards() {
    const query = searchValue.value
    const result = (
      query
        ? await dataManager.getCardsByTitleOrUrl(query)
        : await getFrequentCards()
    ) as Card[]
    currentIndex.value = 0
    cards.value = result
    if (result.length) {
      displayCards.value = result
      highlightQuery.value = query
    }
  }
  const searchCardsFromDb = debounce(loadCards, 300)
  const { ft } = useHelpi18n()
  const spacesStore = useSpacesStore()
  const modKey = /Mac/i.test(navigator.userAgent) ? "⌘" : "Ctrl"
  const listRef = ref<HTMLElement>()
  const listHeight = ref(0)
  useResizeObserver(listRef, ([entry]) => {
    listHeight.value = entry.borderBoxSize[0].blockSize
  })

  // 输入法组字时的按键用于上屏或选字；Safari 上屏回车的 isComposing 为 false，需靠 keyCode 229 识别
  const isImeKey = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229

  const stopEnter = useEventListener(document, "keydown", (e) => {
    if (!isOpen.value || isImeKey(e)) return
    if (e.key === "Enter") {
      const card = cards.value[currentIndex.value]
      if (!card) return
      if (e.ctrlKey || e.metaKey) onLocate(card)
      else onHandleClick(card)
    }
  })

  const stopArrow = useEventListener(document, "keydown", (e) => {
    if (!isOpen.value || isImeKey(e)) return
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault()
      if (currentIndex.value === 0 && e.key === "ArrowUp") {
        currentIndex.value = cards.value.length - 1
        return
      }
      if (
        currentIndex.value === cards.value.length - 1 &&
        e.key === "ArrowDown"
      ) {
        currentIndex.value = 0
        return
      }
      if (e.key === "ArrowUp") {
        currentIndex.value--
      } else if (e.key === "ArrowDown") {
        currentIndex.value++
      }
      const activeItem = document.querySelector(
        `[data-search-index="${currentIndex.value}"]`,
      )
      activeItem?.scrollIntoView({ block: "nearest" })
    }
  })

  onUnmounted(() => {
    stopEnter()
    stopArrow()
    modal.destroyAll()
  })

  const debounceUpdateCardFavicon = debounce(
    async (cardId: number, favicon: string) => {
      await dataManager.updateCardFavicon(cardId, favicon)
    },
    1000,
    {
      leading: true,
      trailing: false,
    },
  )

  function onLocate(card: Card) {
    modal.destroyAll()
    spacesStore.locateCard(card)
  }

  async function onHandleClick(child: any) {
    modal.destroyAll()
    recordFrequent(child.id)
    if (!hasExtensionTabs()) {
      openWebUrl(child.url)
      return
    }
    const tab = await chrome.tabs.create({ url: child.url })
    if (child.favicon) return
    const tabId = tab.id!
    chrome.tabs.onUpdated.addListener(
      async function listener(updatedTabId, changeInfo) {
        if (updatedTabId === tabId && changeInfo.favIconUrl) {
          const favicon = changeInfo.favIconUrl
          if (!favicon) return
          debounceUpdateCardFavicon(child.id, favicon)
          chrome.tabs.onUpdated.removeListener(listener)
        }
      },
    )
  }

  const renderHighlightedText = (text: unknown) =>
    splitHighlightedText(String(text ?? ""), highlightQuery.value).map(
      (part, index) =>
        part.highlighted ? (
          <span key={index} class="font-semibold text-primary">
            {part.text}
          </span>
        ) : (
          part.text
        ),
    )

  const openModal = () => {
    modal.create({
      class: "min-w-[800px] max-w-[1000px] w-[50vw] !bg-card-color",
      closable: false,
      autoFocus: true,
      preset: "card",
      style:
        "position: fixed; top: 200px; left: 50%; transform: translateX(-50%);",
      content: () => (
        <div>
          <div class="mr-4 flex items-center gap-x-3">
            <NIcon
              size={22}
              class="shrink-0 text-text-secondary"
              component={SearchOutline}
            />
            <NInput
              class="flex-1"
              size="large"
              bordered={false}
              themeOverrides={{
                color: "transparent",
                colorFocus: "transparent",
                paddingLarge: "0",
                fontSizeLarge: "18px",
              }}
              v-model:value={searchValue.value}
              on-input={searchCardsFromDb}
              placeholder={ft("search-placeholder")}
            ></NInput>
            <span class="shrink-0 rounded border px-1.5 text-xs text-text-secondary">
              Esc
            </span>
          </div>
          <div
            class={`overflow-hidden transition-[height] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
              cards.value.length > 0 ? "" : "pointer-events-none"
            }`}
            style={{
              height: `${cards.value.length > 0 ? listHeight.value : 0}px`,
            }}
            onTransitionend={(e: TransitionEvent) => {
              if (e.target === e.currentTarget && !cards.value.length) {
                displayCards.value = []
              }
            }}
          >
            <div ref={listRef} class="flow-root">
              {displayCards.value.length > 0 && (
                <>
                  <div class="mr-4 mt-3 border-t" />
                  {!highlightQuery.value && (
                    <div class="mt-3 px-3 text-xs text-text-secondary">
                      {ft("frequent-sites")}
                    </div>
                  )}
                  <NScrollbar
                    class={`max-h-[500px] pr-4 ${
                      highlightQuery.value ? "mt-3" : "mt-1.5"
                    }`}
                  >
                    {displayCards.value.map((card, index) => {
                      const active = currentIndex.value === index
                      return (
                        <div
                          key={card.id}
                          data-search-index={index}
                          style={{
                            animationDelay: `${Math.min(index, 10) * 30}ms`,
                          }}
                          class={`mb-1 flex animate-fade-in-up cursor-pointer items-center gap-x-3 rounded-lg border px-3 py-2 transition-colors duration-150 motion-reduce:animate-none ${
                            active
                              ? "border-primary bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]"
                              : "border-transparent"
                          }`}
                          onMousemove={() => {
                            currentIndex.value = index
                          }}
                          onClick={() => {
                            currentIndex.value = index
                            onHandleClick(card)
                          }}
                        >
                          <div class="flex-center h-9 w-9 shrink-0 rounded-md border bg-card-color">
                            <Favicon child={card} lazyload={false} />
                          </div>
                          <div class="flex min-w-0 flex-1 flex-col gap-y-0.5">
                            <div class="flex min-w-0 items-center text-text-primary">
                              <span class="truncate">
                                {renderHighlightedText(card.title)}
                              </span>
                              {card.description && (
                                <>
                                  <span class="mx-2 h-3 w-px shrink-0 bg-border-color"></span>
                                  <span class="truncate text-text-secondary">
                                    {renderHighlightedText(card.description)}
                                  </span>
                                </>
                              )}
                            </div>
                            <div class="truncate text-xs text-text-secondary">
                              {renderHighlightedText(card.url)}
                            </div>
                          </div>
                          <div
                            class={`flex shrink-0 items-center gap-x-1.5 text-xs text-text-secondary transition-opacity duration-150 ${
                              active ? "opacity-100" : "opacity-0"
                            }`}
                          >
                            <kbd class="rounded border px-1.5 font-sans">↵</kbd>
                            <span>{ft("search-open")}</span>
                            <kbd class="ml-1.5 rounded border px-1.5 font-sans">
                              {modKey} ↵
                            </kbd>
                            <span>{ft("search-locate")}</span>
                          </div>
                        </div>
                      )
                    })}
                  </NScrollbar>
                </>
              )}
            </div>
          </div>
        </div>
      ),
      onAfterLeave: () => {
        searchValue.value = ""
        cards.value = []
        displayCards.value = []
        currentIndex.value = 0
        modal.destroyAll()
        isOpen.value = false
      },
    })
    isOpen.value = true
    loadCards()
  }

  const closeModal = () => {
    modal.destroyAll()
    isOpen.value = false
  }

  const toggleModal = () => {
    if (isOpen.value) closeModal()
    else openModal()
  }

  return {
    openModal,
    toggleModal,
  }
}
