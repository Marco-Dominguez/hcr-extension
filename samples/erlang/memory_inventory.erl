%% Inventario en memoria (implementa el behaviour inventory)
-module(memory_inventory).
-behaviour(inventory).

-export([new/1, find_product/2, reserve/3]).

new(Products) ->
    maps:from_list([{maps:get(id, P), {P, 10}} || P <- Products]).

find_product(Stock, Id) ->
    case maps:find(Id, Stock) of
        {ok, {Product, _}} -> {ok, Product};
        error -> error
    end.

reserve(Stock, Id, Qty) ->
    {ok, Product} = find_product(Stock, Id),
    Left = available(Stock, Id) - Qty,
    if
        Left < 0 -> {error, sin_existencias};
        true -> {ok, maps:put(Id, {Product, Left}, Stock)}
    end.

available(Stock, Id) ->
    {_, Qty} = maps:get(Id, Stock),
    Qty.
