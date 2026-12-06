<script>
  import { createEventDispatcher } from 'svelte';
  export let item;
  const dispatch = createEventDispatcher();

  function label() {
    return `${item.name} × ${item.qty}`;
  }
</script>

<li>{label()} <button on:click={() => dispatch('remove')}>×</button></li>
