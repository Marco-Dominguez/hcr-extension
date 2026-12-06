namespace Shop.Models;

public class CartViewModel
{
    public CartViewModel(List<int> items) { Items = items; }
    public List<int> Items { get; }
    public decimal Total() { return Items.Sum(); }
    public bool IsEmpty() { return Items.Count == 0; }
}
