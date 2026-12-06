-- Tienda de ejemplo (PostgreSQL)
CREATE TABLE products (
    id      TEXT PRIMARY KEY,
    name    TEXT NOT NULL,
    price   NUMERIC(10, 2) NOT NULL
);

CREATE TABLE inventory (
    product_id TEXT REFERENCES products (id),
    stock      INT NOT NULL DEFAULT 10
);

CREATE TABLE orders (
    id      TEXT PRIMARY KEY,
    status  TEXT NOT NULL DEFAULT 'pending',
    total   NUMERIC(10, 2) DEFAULT 0
);

CREATE TABLE order_items (
    order_id   TEXT REFERENCES orders (id),
    product_id TEXT REFERENCES products (id),
    quantity   INT NOT NULL
);

CREATE VIEW order_totals AS
SELECT oi.order_id, SUM(p.price * oi.quantity) AS total
FROM order_items oi
JOIN products p ON p.id = oi.product_id
GROUP BY oi.order_id;

CREATE OR REPLACE FUNCTION calculate_order_total(p_order TEXT) RETURNS NUMERIC AS $$
DECLARE
    v_total NUMERIC;
BEGIN
    SELECT total INTO v_total FROM order_totals WHERE order_id = p_order;
    RETURN COALESCE(v_total, 0);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE PROCEDURE reserve_order_stock(p_order TEXT)
LANGUAGE plpgsql AS $$
DECLARE
    item RECORD;
BEGIN
    FOR item IN SELECT product_id, quantity FROM order_items WHERE order_id = p_order LOOP
        UPDATE inventory SET stock = stock - item.quantity WHERE product_id = item.product_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Producto % no existe', item.product_id;
        END IF;
    END LOOP;
END;
$$;

CREATE OR REPLACE PROCEDURE process_order(p_order TEXT)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE orders SET total = calculate_order_total(p_order) WHERE id = p_order;
    CALL reserve_order_stock(p_order);
    UPDATE orders SET status = 'paid' WHERE id = p_order;
END;
$$;

CREATE OR REPLACE FUNCTION log_order_change() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO order_audit (order_id, status) VALUES (NEW.id, NEW.status);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE order_audit (
    order_id TEXT REFERENCES orders (id),
    status   TEXT,
    at       TIMESTAMP DEFAULT now()
);

CREATE TRIGGER orders_audit AFTER UPDATE ON orders
FOR EACH ROW EXECUTE FUNCTION log_order_change();

INSERT INTO products VALUES ('p1', 'Teclado', 40);
INSERT INTO orders (id) VALUES ('o1');
CALL process_order('o1');
