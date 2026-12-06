namespace Shop.Services;

public interface ICartService
{
    List<int> Items();
    void Clear();
    string Currency();
}

public class CartService : ICartService
{
    private readonly List<int> _items = new();
    public List<int> Items() { return _items; }
    public void Clear() { _items.Clear(); }
    public string Currency() { return "MXN"; }
}
