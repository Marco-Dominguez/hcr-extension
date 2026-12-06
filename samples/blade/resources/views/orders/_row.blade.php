<tr>
    <td><a href="{{ route('orders.show', $order) }}">{{ $order->formattedTotal() }}</a></td>
    <td><x-status-badge :status="$order->status" /></td>
    <td>
        <form method="POST" action="{{ route('orders.cancel', $order) }}">
            @csrf
            <button>Cancelar</button>
        </form>
    </td>
</tr>
