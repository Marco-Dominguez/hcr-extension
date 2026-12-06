' Tienda de ejemplo en VB.NET: clases, interfaz, módulo, propiedades y constructores
Imports System.Collections.Generic

Public Class Product
    Public Property Id As String
    Public Property Name As String
    Public Property Price As Decimal
End Class

Public Class OrderItem
    Public Property Product As Product
    Public Property Quantity As Integer

    Public ReadOnly Property LineTotal As Decimal
        Get
            Return Product.Price * Quantity
        End Get
    End Property
End Class

Public Class Order
    Public Property Items As New List(Of OrderItem)
    Public Property Total As Decimal
    Public Property Status As String = "pending"
End Class

Public Interface IInventory
    Function GetProduct(id As String) As Product
    Sub Reserve(productId As String, quantity As Integer)
End Interface

Public Class MemoryInventory
    Implements IInventory

    Private ReadOnly _products As New Dictionary(Of String, Product)
    Private ReadOnly _stock As New Dictionary(Of String, Integer)

    Public Sub New(products As IEnumerable(Of Product))
        For Each p In products
            _products(p.Id) = p
            _stock(p.Id) = 10
        Next
    End Sub

    Public Function GetProduct(id As String) As Product Implements IInventory.GetProduct
        Dim p As Product = Nothing
        If Not _products.TryGetValue(id, p) Then Throw New KeyNotFoundException("producto desconocido: " & id)
        Return p
    End Function

    Public Overridable Sub Reserve(productId As String, quantity As Integer) Implements IInventory.Reserve
        Dim product = GetProduct(productId)
        Dim left = _stock(product.Id) - quantity
        If left < 0 Then Throw New InvalidOperationException("sin existencias")
        _stock(product.Id) = left
    End Sub
End Class

Public Class LoggedInventory
    Inherits MemoryInventory

    Public Sub New(products As IEnumerable(Of Product))
        MyBase.New(products)
    End Sub

    Public Overrides Sub Reserve(productId As String, quantity As Integer)
        Console.WriteLine("reservando " & productId)
        MyBase.Reserve(productId, quantity)
    End Sub
End Class

Public Class OrderService
    Private ReadOnly _inventory As IInventory

    Public Sub New(inventory As IInventory)
        _inventory = inventory
    End Sub

    Public Function CalculateTotal(order As Order) As Decimal
        Dim total As Decimal = 0
        For Each item As OrderItem In order.Items
            total += item.LineTotal
        Next
        Return total
    End Function

    Public Function ProcessOrder(order As Order) As Order
        order.Total = Me.CalculateTotal(order)
        For Each item In order.Items
            _inventory.Reserve(item.Product.Id, item.Quantity)
        Next
        order.Status = "paid"
        Return order
    End Function
End Class

Module Program
    Function Money(value As Decimal) As String
        Return value.ToString("C")
    End Function

    Sub Main()
        Dim keyboard As New Product With {.Id = "p1", .Name = "Teclado", .Price = 40}
        Dim service = New OrderService(New LoggedInventory({keyboard}))
        Dim order = service.ProcessOrder(New Order())
        Console.WriteLine(Money(order.Total))
    End Sub
End Module
