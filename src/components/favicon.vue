<template>
  <n-avatar
    v-if="innerFavicon"
    :src="innerFavicon"
    :lazy="lazyload"
    :img-props="IMG_PROPS"
    class="card-avatar favicon h-5 w-5"
    @error="onImageError"
  >
    <template #placeholder>
      <FaviconUnknown />
    </template>
    <template #fallback>
      <FaviconUnknown />
    </template>
  </n-avatar>
  <div v-else class="flex-center favicon h-5 w-5">
    <n-icon
      class="text-text-secondary"
      size="18"
      :component="DocumentUnknown"
    />
  </div>
</template>

<script setup lang="tsx">
import type { ImgHTMLAttributes } from "vue"
import { Card } from "@/type.ts"
import { getFaviconCandidates } from "@/utils"
import { DocumentUnknown } from "@vicons/carbon"

const IMG_PROPS: ImgHTMLAttributes = {
  referrerpolicy: "no-referrer",
}

const FaviconUnknown = () => (
  <div class="flex-center favicon h-5 w-5">
    <n-icon class="text-text-secondary" size="18" component={DocumentUnknown} />
  </div>
)

const props = withDefaults(
  defineProps<{
    child: Card
    lazyload?: boolean
  }>(),
  {
    lazyload: false,
  },
)

const candidates = computed(() =>
  getFaviconCandidates(props.child.favicon, props.child.url),
)
const candidateIndex = ref(0)

watch(candidates, () => {
  candidateIndex.value = 0
})

const innerFavicon = computed(
  () => candidates.value[candidateIndex.value] ?? "",
)

const onImageError = () => {
  if (candidateIndex.value < candidates.value.length - 1) {
    candidateIndex.value += 1
  }
}
</script>

<style scoped>
.card-avatar {
  @apply inline-block flex-shrink-0 select-none bg-transparent;
}
</style>
