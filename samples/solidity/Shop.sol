// SPDX-License-Identifier: MIT
// Tienda de ejemplo en Solidity: interfaz, contratos con herencia, modificadores, structs y una librería
pragma solidity ^0.8.20;

interface IInventory {
    function reserve(bytes32 productId, uint256 quantity) external;
    function priceOf(bytes32 productId) external view returns (uint256);
}

library Money {
    function format(uint256 cents) internal pure returns (uint256) {
        return cents / 100;
    }
}

contract Owned {
    address public owner;

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "solo el dueno");
        _;
    }
}

contract MemoryInventory is IInventory, Owned {
    mapping(bytes32 => uint256) private stock;
    mapping(bytes32 => uint256) private prices;

    function addProduct(bytes32 productId, uint256 price, uint256 quantity) external onlyOwner {
        prices[productId] = price;
        stock[productId] = quantity;
    }

    function available(bytes32 productId) public view returns (uint256) {
        return stock[productId];
    }

    function reserve(bytes32 productId, uint256 quantity) external override {
        require(available(productId) >= quantity, "sin existencias");
        stock[productId] -= quantity;
    }

    function priceOf(bytes32 productId) external view override returns (uint256) {
        return prices[productId];
    }
}

contract OrderService is Owned {
    struct OrderItem {
        bytes32 productId;
        uint256 quantity;
    }

    IInventory public inventory;
    uint256 public lastTotal;

    constructor(address inventoryAddress) {
        inventory = IInventory(inventoryAddress);
    }

    function lineTotal(OrderItem memory item) internal view returns (uint256) {
        return inventory.priceOf(item.productId) * item.quantity;
    }

    function calculateTotal(OrderItem[] memory items) public view returns (uint256 total) {
        for (uint256 i = 0; i < items.length; i++) {
            total += lineTotal(items[i]);
        }
    }

    function processOrder(OrderItem[] memory items) external onlyOwner returns (uint256) {
        lastTotal = calculateTotal(items);
        for (uint256 i = 0; i < items.length; i++) {
            inventory.reserve(items[i].productId, items[i].quantity);
        }
        return Money.format(lastTotal);
    }
}

contract ShopFactory {
    function open() external returns (OrderService) {
        MemoryInventory inv = new MemoryInventory();
        return new OrderService(address(inv));
    }
}
