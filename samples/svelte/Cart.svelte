<script lang="ts">
  import CartItem from './CartItem.svelte';

  interface Item { name: string; price: number; qty: number }
  let items: Item[] = [];

  function subtotal(item: Item) {
    return item.price * item.qty;
  }

  function total() {
    return items.reduce((sum, i) => sum + subtotal(i), 0);
  }

  function remove(name: string) {
    items = items.filter((i) => i.name !== name);
  }
</script>

<ul>
  {#each items as item}
    <CartItem {item} on:remove={() => remove(item.name)} />
  {/each}
</ul>
<p>Total: {total()}</p>
