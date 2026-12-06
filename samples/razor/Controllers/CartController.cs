namespace Shop.Controllers;

public class CartController : Controller
{
    private readonly ICartService _cart;

    public CartController(ICartService cart) { _cart = cart; }

    public IActionResult Index()
    {
        var vm = new CartViewModel(_cart.Items());
        return View(vm);
    }

    [HttpPost]
    public IActionResult Checkout()
    {
        _cart.Clear();
        return RedirectToAction("Index");
    }

    public IActionResult Summary()
    {
        return PartialView("_Summary");
    }
}
