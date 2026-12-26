<script setup lang="ts">
import { useProtocolRefusal } from "./protocol";

const refusal = useProtocolRefusal();

const reload = () => globalThis.location.reload();
</script>

<template>
  <main
    v-if="refusal"
    class="bg-muted flex min-h-screen items-center justify-center p-5"
    data-protocol-refused
  >
    <section
      class="border-default bg-default grid w-full max-w-md gap-4 rounded-xl border p-8"
    >
      <h1 class="text-highlighted text-xl font-semibold">
        This dashboard does not match its server
      </h1>
      <p class="text-muted text-sm">
        The dashboard speaks DMS protocol {{ refusal.dashboard }} and the server
        speaks {{ refusal.server }}. Nothing you do here would be read
        correctly, so the server refuses it.
      </p>
      <p class="text-muted text-sm">
        Reload the page to get the current dashboard. If this message stays, the
        older of the two needs an update.
      </p>
      <UButton label="Reload" class="justify-self-start" @click="reload" />
    </section>
  </main>
  <slot v-else />
</template>
