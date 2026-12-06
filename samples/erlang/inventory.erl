%% Behaviour de inventario: cualquier módulo que lo implemente debe definir estas funciones
-module(inventory).

-callback find_product(Inventory :: term(), Id :: binary()) -> {ok, map()} | error.
-callback reserve(Inventory :: term(), Id :: binary(), Qty :: integer()) -> {ok, term()} | {error, atom()}.
