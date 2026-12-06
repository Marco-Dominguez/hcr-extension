// Tienda de ejemplo en F#: records, unión, interfaz, clases con constructor primario y funciones con pipes
module Shop

type OrderStatus =
    | Pending
    | Paid

type Product = { Id: string; Name: string; Price: decimal }

type OrderItem = { Product: Product; Quantity: int }

type Order = { Items: OrderItem list; mutable Total: decimal; mutable Status: OrderStatus }

let lineTotal (item: OrderItem) =
    item.Product.Price * decimal item.Quantity

type IInventory =
    abstract member GetProduct: string -> Product
    abstract member Reserve: string * int -> unit

type MemoryInventory(products: Product list) =
    let stock = System.Collections.Generic.Dictionary<string, int>()
    do
        for p in products do
            stock.[p.Id] <- 10

    member this.Find(id: string) =
        products |> List.find (fun p -> p.Id = id)

    interface IInventory with
        member this.GetProduct(id) = this.Find id

        member this.Reserve(productId, quantity) =
            let product = this.Find productId
            let left = stock.[product.Id] - quantity
            if left < 0 then failwith "sin existencias"
            stock.[product.Id] <- left

type OrderService(inventory: IInventory) =
    member this.CalculateTotal(order: Order) =
        order.Items |> List.sumBy lineTotal

    member this.ProcessOrder(order: Order) =
        order.Total <- this.CalculateTotal order
        for item in order.Items do
            inventory.Reserve(item.Product.Id, item.Quantity)
        order.Status <- Paid
        order

let money (value: decimal) = sprintf "$%.2f" value

[<EntryPoint>]
let main argv =
    let keyboard = { Id = "p1"; Name = "Teclado"; Price = 40m }
    let service = OrderService(MemoryInventory [ keyboard ])
    let order = service.ProcessOrder { Items = [ { Product = keyboard; Quantity = 2 } ]; Total = 0m; Status = Pending }
    printfn "%s" (money order.Total)
    0
