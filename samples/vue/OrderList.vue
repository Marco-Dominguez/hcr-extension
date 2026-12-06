<template>
  <section class="orders">
    <h2>{{ title }} ({{ countPending() }})</h2>
    <OrderRow
      v-for="order in orders"
      :key="order.id"
      :order="order"
      @cancel="cancelOrder(order.id)"
    />
    <button @click="refresh">Actualizar</button>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import OrderRow from './OrderRow.vue';
import { fetchOrders, Order } from './api';

const title = 'Pedidos';
const orders = ref<Order[]>([]);

function countPending(): number {
  return orders.value.filter((o) => o.status === 'pending').length;
}

async function refresh() {
  orders.value = await fetchOrders();
}

async function cancelOrder(id: string) {
  orders.value = orders.value.filter((o) => o.id !== id);
  await refresh();
}
</script>

<style scoped>
.orders { display: grid; gap: 8px; }
</style>
