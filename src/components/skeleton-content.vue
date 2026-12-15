<template>
  <div
    class="scrollbar-thin scrollbar-gutter-stable flex h-[calc(100vh-60px)] flex-col gap-y-4 overflow-hidden bg-content-color py-2 pl-4 pr-2"
  >
    <div
      v-for="(cardCount, index) in skeletonGroups"
      :key="index"
      class="flex w-full flex-col rounded-xl border-2 border-transparent bg-card-color"
    >
      <div class="flex items-center gap-x-3 px-6 py-3.5">
        <div class="skeleton-block h-5 w-36 rounded-md" />
        <div class="skeleton-block h-4 w-16 rounded" />
      </div>
      <div
        class="grid grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-5 px-4 pb-4 pt-2"
      >
        <div
          v-for="cardIndex in cardCount"
          :key="cardIndex"
          class="rounded-md border border-border-color p-2"
        >
          <div class="flex items-center gap-x-2">
            <div class="skeleton-block h-7 w-7 shrink-0 rounded-md" />
            <div class="skeleton-block h-3.5 flex-1 rounded" />
          </div>
          <div class="mt-2.5 border-t border-border-color pt-2">
            <div class="skeleton-block h-3 w-3/4 rounded" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const skeletonGroups = [4, 3, 4]
</script>

<style scoped>
.skeleton-block {
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--textSecondary) 14%, transparent) 25%,
    color-mix(in srgb, var(--textSecondary) 26%, transparent) 50%,
    color-mix(in srgb, var(--textSecondary) 14%, transparent) 75%
  );
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.4s ease-in-out infinite;
}

@keyframes skeleton-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
</style>
