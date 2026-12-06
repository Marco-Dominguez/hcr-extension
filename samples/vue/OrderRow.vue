<template>
  <div class="row" :class="statusClass">
    <span>{{ order.id }}</span>
    <span>{{ formatTotal(order.total) }}</span>
    <button @click="cancel">Cancelar</button>
  </div>
</template>

<script>
export default {
  name: 'OrderRow',
  props: { order: Object },
  computed: {
    statusClass() {
      return 'status-' + this.order.status;
    },
  },
  methods: {
    formatTotal(value) {
      return '$' + value.toFixed(2);
    },
    cancel() {
      if (this.canCancel()) this.$emit('cancel');
    },
    canCancel() {
      return this.order.status === 'pending';
    },
  },
};
</script>
