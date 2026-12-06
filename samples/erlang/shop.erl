%% Servicio de pedidos: records, varias cláusulas y llamadas a otros módulos
-module(shop).
-export([main/0, process_order/3]).

-record(item, {product_id, price = 0.0, quantity = 1}).
-record(order, {items = [] :: [#item{}], total = 0.0, status = pending}).

line_total(#item{price = Price, quantity = Qty}) ->
    Price * Qty.

order_total(#order{items = Items}) ->
    lists:sum(lists:map(fun line_total/1, Items)).

reserve_all(_Mod, Inv, []) ->
    {ok, Inv};
reserve_all(Mod, Inv, [Item | Rest]) ->
    case Mod:reserve(Inv, Item#item.product_id, Item#item.quantity) of
        {ok, Next} -> reserve_all(Mod, Next, Rest);
        Error -> Error
    end.

process_order(Mod, Inv, Order) ->
    Total = order_total(Order),
    {ok, Inv2} = reserve_all(Mod, Inv, Order#order.items),
    {Inv2, Order#order{total = Total, status = paid}}.

main() ->
    Inv = memory_inventory:new([#{id => <<"p1">>, price => 40}]),
    Order = #order{items = [#item{product_id = <<"p1">>, price = 40, quantity = 2}]},
    {_, Paid} = ?MODULE:process_order(memory_inventory, Inv, Order),
    io:format("~p~n", [Paid#order.total]).
