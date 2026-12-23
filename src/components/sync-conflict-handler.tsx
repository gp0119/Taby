import { NButton, useDialog, useMessage } from "naive-ui"
import { defineComponent, onBeforeUnmount } from "vue"
import "./sync-conflict.css"
import dayjs from "dayjs"
import syncManager from "@/sync/syncManager"
import type { ConflictInfo, ConflictResolution } from "@/sync/syncManager"
import {
  wouldMergeEmptyAllSpaces,
  type MergeResult,
} from "@/sync/mergeSyncData"

const formatTime = (value: string | number | null) => {
  const time = dayjs(value)
  return value && time.isValid() ? time.format("YYYY-MM-DD HH:mm:ss") : "—"
}

const buildAutoMergeSummary = (result: MergeResult) => {
  const { stats } = result
  const added = stats.addedSpaces + stats.addedCollections + stats.addedCards
  const updated =
    stats.updatedSpaces + stats.updatedCollections + stats.updatedCards
  const deleted =
    stats.deletedSpaces + stats.deletedCollections + stats.deletedCards
  const parts: string[] = []
  if (added > 0) parts.push(`新增 ${added}`)
  if (updated > 0) parts.push(`更新 ${updated}`)
  if (deleted > 0) parts.push(`删除 ${deleted}`)
  return parts.length
    ? `已自动合并云端与本地更改（${parts.join(" / ")}）`
    : "已自动合并云端与本地更改"
}

export default defineComponent({
  name: "SyncConflictHandler",
  setup() {
    const dialog = useDialog()
    const message = useMessage()

    let lastCorruptionNoticeAt = 0
    syncManager.setOnRemoteCorrupted(() => {
      const now = Date.now()
      if (now - lastCorruptionNoticeAt < 60_000) return
      lastCorruptionNoticeAt = now
      message.error(
        "云端同步数据异常，请在同步设置中手动点击“上传”用本地数据覆盖修复",
        { duration: 6000 },
      )
    })

    syncManager.setOnAutoMerged((result) => {
      message.success(buildAutoMergeSummary(result))
    })

    syncManager.setConflictHandler((info: ConflictInfo) => {
      return new Promise<ConflictResolution>((resolve) => {
        let resolved = false
        let modal: ReturnType<typeof dialog.warning> | null = null
        const decide = (r: ConflictResolution) => {
          if (resolved) return
          resolved = true
          modal?.destroy()
          resolve(r)
        }

        const wouldEmptyAllData = wouldMergeEmptyAllSpaces(
          info.mergePreview,
          info.localData,
          info.remoteData,
        )
        const hasBase = info.mergePreview.mode === "three-way"
        const mergeButtonLabel = wouldEmptyAllData
          ? "确认合并（将清空数据）"
          : hasBase
            ? "合并"
            : "合并两边数据"
        const { localData, remoteData } = info
        const rows = [
          ["Space", localData.spaces.length, remoteData.spaces.length],
          [
            "Collection",
            localData.collections.length,
            remoteData.collections.length,
          ],
          ["Card", localData.cards.length, remoteData.cards.length],
          [
            "修改时间",
            formatTime(info.localDirtyAt),
            formatTime(info.remoteUpdatedAt),
          ],
        ]
        modal = dialog.warning({
          class: "sync-conflict",
          style: { width: "min(520px, 96vw)" },
          title: "检测到同步冲突",
          maskClosable: false,
          closeOnEsc: false,
          closable: true,
          onClose: () => decide("cancel"),
          content: () => (
            <div class="text-sm leading-relaxed">
              <p>本地与云端均有修改，无法自动合并，请选择处理方式：</p>
              <table class="sync-comparison">
                <thead>
                  <tr>
                    <th scope="col">数据</th>
                    <th scope="col">本地</th>
                    <th scope="col">云端</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, local, remote]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td>{local}</td>
                      <td>{remote}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {wouldEmptyAllData ? (
                <p
                  role="alert"
                  class="font-medium text-red-700 dark:text-red-400"
                >
                  合并将清空所有空间及数据，请确认是否继续。
                </p>
              ) : hasBase ? (
                <p>
                  合并将保留双方更改，同字段冲突以本地为准，删除与修改冲突保留修改。
                </p>
              ) : (
                <p
                  role="alert"
                  class="font-medium text-amber-700 dark:text-amber-400"
                >
                  缺少上次同步基准，合并将保留两边数据，已删除内容可能重新出现。
                </p>
              )}
            </div>
          ),
          action: () => (
            <div class="sync-actions flex w-full flex-wrap items-center justify-between gap-2">
              <div class="sync-actions-secondary flex flex-wrap items-center gap-2">
                <NButton focusable={false} onClick={() => decide("remote")}>
                  云端覆盖本地
                </NButton>
                <NButton focusable={false} onClick={() => decide("local")}>
                  本地覆盖云端
                </NButton>
              </div>
              <NButton
                type={wouldEmptyAllData ? "warning" : "primary"}
                onClick={() => decide("merge")}
              >
                {mergeButtonLabel}
              </NButton>
            </div>
          ),
        })
      })
    })

    onBeforeUnmount(() => {
      syncManager.setConflictHandler(undefined)
      syncManager.setOnAutoMerged(undefined)
      syncManager.setOnRemoteCorrupted(undefined)
    })

    return () => null
  },
})
