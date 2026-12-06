# Tienda de ejemplo en R: clases R6, genéricas S4 y S3, y funciones pasadas por nombre
library(R6)

line.total <- function(item) {
  item$product$price * item$quantity
}

Inventory <- R6Class("Inventory",
  public = list(
    products = NULL,
    stock = NULL,
    initialize = function(products) {
      self$products <- setNames(products, sapply(products, function(p) p$id))
      self$stock <- setNames(rep(10, length(products)), names(self$products))
    },
    get_product = function(id) {
      p <- self$products[[id]]
      if (is.null(p)) stop("producto desconocido: ", id)
      p
    },
    reserve = function(product_id, quantity) {
      product <- self$get_product(product_id)
      left <- self$stock[[product$id]] - quantity
      if (left < 0) stop("sin existencias")
      self$stock[[product$id]] <- left
      invisible(self)
    }
  )
)

LoggedInventory <- R6Class("LoggedInventory",
  inherit = Inventory,
  public = list(
    reserve = function(product_id, quantity) {
      message("reservando ", product_id)
      super$reserve(product_id, quantity)
    }
  )
)

OrderService <- R6Class("OrderService",
  public = list(
    inventory = NULL,
    initialize = function(inventory) {
      self$inventory <- Inventory$new(list())
      self$inventory <- inventory
    },
    calculate_total = function(order) {
      sum(sapply(order$items, line.total))
    },
    process_order = function(order) {
      order$total <- self$calculate_total(order)
      for (item in order$items) self$inventory$reserve(item$product$id, item$quantity)
      order$status <- "paid"
      order
    }
  )
)

# S4: recibos con una genérica y un método por clase
setClass("Receipt", representation(total = "numeric"))
setClass("GiftReceipt", contains = "Receipt")
setGeneric("describe", function(receipt) standardGeneric("describe"))
setMethod("describe", "Receipt", function(receipt) {
  paste("Total:", money(receipt@total))
})
setMethod("describe", "GiftReceipt", function(receipt) "Regalo")

# S3
money <- function(value) UseMethod("money")
money.default <- function(value) sprintf("$%.2f", value)

keyboard <- list(id = "p1", name = "Teclado", price = 40)
inventory <- LoggedInventory$new(list(keyboard))
service <- OrderService$new(inventory)
order <- service$process_order(list(items = list(list(product = keyboard, quantity = 2))))
print(describe(new("Receipt", total = order$total)))
