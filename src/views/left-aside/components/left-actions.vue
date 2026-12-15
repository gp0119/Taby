<template>
  <div class="flex flex-col gap-y-3">
    <popoverWrapper
      :message="ft('import')"
      :disabled="!layoutStore.isLeftCollapsed"
      placement="right"
    >
      <n-button
        tertiary
        class="w-full overflow-hidden !px-0 !shadow-btn-shadow"
        :focusable="false"
        @click="onImport"
      >
        <n-icon
          size="18"
          class="flex w-[34px] flex-shrink-0 items-center justify-center"
          :component="DocumentImport"
        />
        <span
          class="grid grid-cols-[1fr] transition-[grid-template-columns,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[collapsed=true]/side:grid-cols-[0fr] group-data-[collapsed=true]/side:opacity-0"
        >
          <span class="overflow-hidden whitespace-nowrap">
            {{ ft("import") }}
          </span>
        </span>
      </n-button>
    </popoverWrapper>
    <popoverWrapper
      :message="ft('export')"
      :disabled="!layoutStore.isLeftCollapsed"
      placement="right"
    >
      <n-button
        tertiary
        class="w-full overflow-hidden !px-0 !shadow-btn-shadow"
        :focusable="false"
        @click="onExport"
      >
        <n-icon
          size="18"
          class="flex w-[34px] flex-shrink-0 items-center justify-center"
          :component="DocumentExport"
        />
        <span
          class="grid grid-cols-[1fr] transition-[grid-template-columns,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[collapsed=true]/side:grid-cols-[0fr] group-data-[collapsed=true]/side:opacity-0"
        >
          <span class="overflow-hidden whitespace-nowrap">
            {{ ft("export") }}
          </span>
        </span>
      </n-button>
    </popoverWrapper>

    <popoverWrapper
      :message="ft('sync')"
      :disabled="!layoutStore.isLeftCollapsed"
      placement="right"
    >
      <n-button
        tertiary
        class="w-full overflow-hidden !px-0 !shadow-btn-shadow"
        :focusable="false"
        @click="showSyncDialog = true"
      >
        <n-icon
          size="18"
          class="flex w-[34px] flex-shrink-0 items-center justify-center"
          :component="CloudDataOps"
        />
        <span
          class="grid grid-cols-[1fr] transition-[grid-template-columns,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[collapsed=true]/side:grid-cols-[0fr] group-data-[collapsed=true]/side:opacity-0"
        >
          <span class="overflow-hidden whitespace-nowrap">
            {{ ft("sync") }}
          </span>
        </span>
      </n-button>
    </popoverWrapper>
  </div>
  <SyncDialog v-if="loaded" v-model:show="showSyncDialog" />
</template>

<script setup lang="tsx">
import { useHelpi18n } from "@/hooks/useHelpi18n"
import {
  DocumentImport,
  DocumentExport,
  CloudDataOps,
  Upload,
} from "@vicons/carbon"
import { UploadFileInfo } from "naive-ui"
import { useSpacesStore } from "@/store/spaces"
import { useLoadingBar } from "naive-ui"
import { useEditDialog } from "@/hooks/useEditDialog"
import { useImport } from "@/views/left-aside/hooks/useImport"
import { useExport } from "@/views/left-aside/hooks/useExport"
import { useRefresh } from "@/hooks/useRresh"
import SpaceSelect from "@/components/space-select.vue"
const SyncDialog = defineAsyncComponent(
  () => import("@/views/left-aside/components/sync-dialog.vue"),
)
import { useLayoutStore } from "@/store/layout"
import popoverWrapper from "@/components/popover-wrapper.vue"
import Bookmarks from "@/views/left-aside/components/bookmarks.vue"
import { isWeb } from "@/utils/platform"

const { ft } = useHelpi18n()
const spacesStore = useSpacesStore()
const loadingBar = useLoadingBar()
const { open } = useEditDialog()
const { importFromToby, importFromTaby } = useImport()
const { exportFromTaby } = useExport()
const { updateContextMenus } = useRefresh()
const message = useMessage()
const layoutStore = useLayoutStore()
const showSyncDialog = ref(false)
const loaded = ref(false)
watch(showSyncDialog, (value) => {
  if (value) loaded.value = true
})

function onImport() {
  const type = ref("taby")
  const formModel = ref<{
    spaceId: number
    fileList: UploadFileInfo[]
  }>({
    spaceId: spacesStore.activeId,
    fileList: [],
  })
  open({
    title: ft("import"),
    className: "!w-[600px]",
    renderContent: () => {
      return (
        <n-form model={formModel.value}>
          <n-form-item>
            <n-radio-group class="w-full" v-model:value={type.value}>
              <n-radio-button class="flex-1 text-center" value="taby">
                {ft("import-from", "taby")}
              </n-radio-button>
              <n-radio-button class="flex-1 text-center" value="toby">
                {ft("import-from", "toby")}
              </n-radio-button>
              {!isWeb && (
                <n-radio-button class="flex-1 text-center" value="bookmarks">
                  {ft("import-from-bookmarks")}
                </n-radio-button>
              )}
            </n-radio-group>
          </n-form-item>
          {type.value === "taby" || type.value === "toby" ? (
            <n-form-item label-placement="left">
              <n-upload
                directory-dnd
                v-model:fileList={formModel.value.fileList}
                accept=".json"
                max={1}
              >
                <n-upload-dragger class="flex flex-col items-center bg-card-color text-text-secondary">
                  <n-icon size="32" component={Upload} />
                  <span class="mt-2.5">{ft("select-file")}</span>
                </n-upload-dragger>
              </n-upload>
            </n-form-item>
          ) : (
            <Bookmarks />
          )}
        </n-form>
      )
    },
    onPositiveClick: async () => {
      if (type.value === "bookmarks") return
      if (!formModel.value.fileList.length) return false
      loadingBar.start()
      try {
        if (type.value === "toby") {
          await importFromToby(formModel.value.fileList[0].file!)
        } else {
          await importFromTaby(formModel.value.fileList[0].file!)
        }
        await updateContextMenus()
        message.success(ft("success", "import"))
      } finally {
        loadingBar.finish()
      }
    },
  })
}

function onExport() {
  const formModel = ref({
    spaceIds: [spacesStore.activeId],
  })
  open({
    title: ft("export"),
    renderContent: () => {
      return (
        <n-form model={formModel.value}>
          <n-form-item label={`${ft("space")}:`}>
            <SpaceSelect
              multiple
              addable={false}
              v-model:value={formModel.value.spaceIds}
            />
          </n-form-item>
        </n-form>
      )
    },
    onPositiveClick: () => {
      if (!formModel.value.spaceIds.length) return false
      return exportFromTaby(formModel.value.spaceIds)
    },
  })
}
</script>
