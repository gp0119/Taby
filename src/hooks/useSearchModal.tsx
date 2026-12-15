import { useHelpi18n } from "@/hooks/useHelpi18n.ts"
import { useModal, NInput, NScrollbar, NIcon } from "naive-ui"
import dataManager from "@/db"
import { debounce } from "lodash-es"
import { Card } from "@/type"
import Favicon from "@/components/favicon.vue"
import { SearchOutline } from "@vicons/ionicons5"
import { useEventListener } from "@vueuse/core"
import { hasExtensionTabs } from "@/utils/platform"
import { openWebUrl, splitHighlightedText } from "@/utils/web"
import { useSpacesStore } from "@/store/spaces"

export const useSearchModal = () => {
  const searchValue = ref("")
  const modal = useModal()
  const isOpen = ref(false)
  const cards = ref<Card[]>([])
  const currentIndex = ref(0)
  const searchCardsFromDb = debounce(async () => {
    currentIndex.value = 0
    cards.value = (await dataManager.getCardsByTitleOrUrl(
      searchValue.value,
    )) as unknown as Card[]
  }, 300)
  const { ft } = useHelpi18n()
  const spacesStore = useSpacesStore()
  const modKey = /Mac/i.test(navigator.userAgent) ? "⌘" : "Ctrl"

  const stopEnter = useEventListener(document, "keydown", (e) => {
    if (!isOpen.value) return
    if (e.key === "Enter") {
      const card = cards.value[currentIndex.value]
      if (!card) return
      if (e.ctrlKey || e.metaKey) onLocate(card)
      else onHandleClick(card)
    }
  })

  const stopArrow = useEventListener(document, "keydown", (e) => {
    if (!isOpen.value) return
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
    splitHighlightedText(String(text ?? ""), searchValue.value).map(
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
          <div class="mr-4 flex items-center gap-x-3 border-b pb-3">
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
          <NScrollbar class="mt-3 max-h-[500px] pr-4">
            {cards.value.length > 0 ? (
              cards.value.map((card, index) => {
                const active = currentIndex.value === index
                return (
                  <div
                    key={card.id}
                    data-search-index={index}
                    class={`mb-1 flex cursor-pointer items-center gap-x-3 rounded-lg border px-3 py-2 transition-colors duration-150 ${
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
              })
            ) : (
              <div class="flex-center h-full pt-2.5 text-text-secondary">
                <NIcon component={SearchOutline} />
                <span class="ml-1.5">{ft("no-search-result")}</span>
              </div>
            )}
          </NScrollbar>
        </div>
      ),
      onAfterLeave: () => {
        searchValue.value = ""
        cards.value = []
        currentIndex.value = 0
        modal.destroyAll()
        isOpen.value = false
      },
    })
    isOpen.value = true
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
