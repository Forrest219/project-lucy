-- Isolated temporary tables only. Each order line has its own amount.
CREATE TEMPORARY TABLE superstore_orders (order_id INT, region VARCHAR(8), sales INT, is_deleted INT);
CREATE TEMPORARY TABLE superstore_returns (order_id INT, returned VARCHAR(8), is_deleted INT);
CREATE TEMPORARY TABLE superstore_people (region VARCHAR(8), regional_manager VARCHAR(8), is_deleted INT);
INSERT INTO superstore_orders VALUES
 (1,'A',10,0),(1,'A',11,0),(2,'A',20,0),(3,'A',30,0),
 (4,'B',40,0),(5,'B',50,0),(6,'B',60,1);
INSERT INTO superstore_returns VALUES
 (1,'是',0),(2,'否',0),(3,'是',1),(5,'是',0),(6,'是',0),(7,'是',0);
INSERT INTO superstore_people VALUES ('A','X',0),('B','Y',0);
