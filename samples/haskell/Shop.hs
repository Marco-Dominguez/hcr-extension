-- Tienda de ejemplo en Haskell: records, una clase de tipos con su instancia y funciones con guardas
module Shop where

import qualified Data.Map as Map

data OrderStatus = Pending | Paid
  deriving (Show, Eq)

data Product = Product
  { productId :: String
  , price :: Double
  }

data OrderItem = OrderItem
  { product :: Product
  , quantity :: Int
  }

data Order = Order
  { items :: [OrderItem]
  , status :: OrderStatus
  }

class Inventory a where
  findProduct :: a -> String -> Maybe Product
  reserve :: a -> String -> Int -> Either String a

newtype MemoryInventory = MemoryInventory (Map.Map String Int)

instance Inventory MemoryInventory where
  findProduct _ pid = Just (Product pid 40)
  reserve inv@(MemoryInventory stock) pid qty
    | left < 0 = Left "sin existencias"
    | otherwise = Right (MemoryInventory (Map.insert pid left stock))
    where
      left = available inv pid - qty

available :: MemoryInventory -> String -> Int
available (MemoryInventory stock) pid = Map.findWithDefault 0 pid stock

lineTotal :: OrderItem -> Double
lineTotal item = price (product item) * fromIntegral (quantity item)

orderTotal :: Order -> Double
orderTotal order = sum (map lineTotal (items order))

reserveAll :: Inventory a => a -> [OrderItem] -> Either String a
reserveAll inv [] = Right inv
reserveAll inv (item : rest) = do
  next <- reserve inv (productId (product item)) (quantity item)
  reserveAll next rest

processOrder :: Inventory a => a -> Order -> Either String (a, Order)
processOrder inv order = do
  inv' <- reserveAll inv (items order)
  return (inv', order { status = Paid })

main :: IO ()
main = do
  let inventory = MemoryInventory (Map.fromList [("p1", 10)])
      order = Order [OrderItem (Product "p1" 40) 2] Pending
  case processOrder inventory order of
    Left err -> putStrLn err
    Right (_, paid) -> print (orderTotal paid)
