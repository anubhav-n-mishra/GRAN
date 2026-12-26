# Relational storage in GRAN

The `sql` module implements a small, typed SQL subset in [GRAN source](../selfhost/std/sql.gran). Keep up to 32 related tables in one file, query them with equality joins and commit changes together. It needs no SQL server, SQLite binary, native database driver or installation step. The [ledger example](../examples/portable_ledger.gran) works in both native compiler profiles.

## Run a ledger

In a fresh directory containing the kit's `examples` folder, use these commands on Linux.

~~~sh
gran build --standalone examples/portable_ledger.gran -o ledger
./ledger stock.gsql Coffee 25
./ledger stock.gsql Tea -2
~~~

The second run prints `Tea -2` followed by `Coffee 25`. Each invocation commits a row, then reads the latest five rows by descending key. The database lives in the working directory. You can move the executable and data file together.

## Choose the storage API

| Requirement | Module |
| --- | --- |
| Small named text values | `kv` |
| Small related tables, typed columns, joins and transactions | `sql` |
| Existing SQLite files, advanced queries or coordinated concurrent writers | `sqlite` in the full profile |

**Keep the formats separate.** GRAN SQL uses a UTF-8 JSON snapshot. One table keeps the `gran-sql-1` format. Creating another table upgrades the snapshot to `gran-sql-2` when the write commits. Older compilers cannot read format 2. Back up your file before upgrading. Rolling back the transaction preserves the original file. Use a distinct path such as `stock.gsql`. A SQLite database cannot be opened as GRAN SQL. To migrate, read rows through the original driver, copy values into a fresh table using bound parameters and compare row counts and values before switching the application. Keep a backup.

## Join orders to customers

Build [the orders example](../examples/portable_orders.gran) and run it twice with the same path. Both runs print `Mira ordered Espresso`. The first run creates and populates two tables in one transaction. The second reads the committed data.

~~~sh
gran build --standalone examples/portable_orders.gran -o orders
./orders demo.gsql
./orders demo.gsql
~~~

Use `JOIN` or `INNER JOIN` to match rows. A `LEFT JOIN` also retains each unmatched row from the first table and sets the second table's columns to SQL null. For example, the following query lists the customers who have no orders.

~~~sql
SELECT customers.id AS customer_id, customers.name
FROM customers LEFT JOIN orders ON customers.id = orders.customer
WHERE orders.id IS NULL
ORDER BY customers.id
~~~

- Each query can join two distinct tables on equality. Qualify both `ON` columns with the full table name. Integer keys can match integer columns. Null never matches another null.
- In a projection, qualify ambiguous names such as `orders.id`. Use `AS` to distinguish duplicate output names. With `SELECT *` on a join, look up results by qualified names such as `sql::get(rows,0,"customers.name")`.
- Joined rows follow the left primary key, then the right primary key. `ORDER BY` accepts the left key. `DESC` reverses the materialized order. The engine builds a temporary index of right-side values, then creates the joined rows before `WHERE` and `LIMIT`. The intermediate result must fit 10,000 cells.
- A transaction covers all tables including schema changes. Failed statements leave prior changes in that transaction available. Roll back explicitly if any step fails. Each table has its own primary key sequence. `last_insert_rowid()` tracks the most recent successful insert on the connection.

## Work with a connection

`sql::open(path)` returns `Result<Table,String>`. Use `:memory:` for a temporary table. A new database appears on disk at the first successful write. Treat the returned table as an opaque connection.

~~~gran
fn save(db: Table, title: Str) -> Result<Int,String> {
    let args = dictionary();
    sql::text(args,title);
    let changed = sql::exec(db,"INSERT INTO tasks(title) VALUES(?)",args)?;
    let row = sql::query(db,"SELECT last_insert_rowid() AS id",dictionary())?;
    return Ok(number(sql::get(row,0,"id")));
}
~~~

Create the table with `CREATE TABLE tasks(id INTEGER PRIMARY KEY, title TEXT NOT NULL)` first. Call `sql::integer`, `sql::text` and `sql::null` on a fresh dictionary in placeholder order. A parameter represents one value. Use fixed, reviewed identifiers in statements. Missing and extra parameters fail. Never splice input into SQL.

- Use `sql::exec(db,statement,args)` for mutations. It returns the affected row count. A failed statement leaves the previous snapshot intact.
- Use `sql::query(db,statement,args)` for reads. Iterate zero-based indexes up to `sql::rows(result)`. `sql::get(result,index,name)` returns text, including integers as exact decimal strings. Call `sql::is_null` before treating an empty string as missing.
- Group changes with `sql::begin` and `sql::commit`. A failed commit leaves the transaction active. Use `sql::rollback` to discard changes. `sql::close` discards any uncommitted changes. All four calls take the connection as their only argument.
- Each handle reads a snapshot. Reopen to see changes from another connection. Before saving, GRAN compares the original bytes to the current file and rejects stale writes. **Use one writer.** The comparison and file replacement are separate operations. There is no file lock, write-ahead log or power-loss durability guarantee.

## Supported statements

| Statement | Supported forms |
| --- | --- |
| `CREATE TABLE` | Optional `IF NOT EXISTS` with matching schema, exactly one `INTEGER PRIMARY KEY`, `TEXT` and `INTEGER` columns with optional `NOT NULL` |
| `INSERT INTO` | One `VALUES` list, optional column list. Omitting the key chooses one above the current maximum, starting at 1. Deleted keys can be reused. |
| `SELECT` | `*`, column lists, `AS` aliases, named literals and `last_insert_rowid() AS id`. Row queries accept `ORDER BY` on the key with `ASC` or `DESC` and a nonnegative `LIMIT`. |
| `UPDATE` | Set one non-key column to a value |
| `DELETE FROM` | Remove matching rows |

`SELECT`, `UPDATE` and `DELETE` accept one optional `WHERE column = value` or `WHERE column IS NULL`. Without a filter, updates and deletes affect the entire table. A single final semicolon is allowed. Names use ASCII letters, digits and underscore, start with a letter or underscore, and ignore case. Integers are signed 64-bit values. Escape a quote in a literal by doubling it.

The engine loads and validates the snapshot for every operation. Mutations serialize the entire database. Limits are 1 MiB per file, 32 tables, 32 columns per table, 10,000 cells per table or result, 64 bytes per identifier and 512 tokens per statement of up to 64 KiB. Self-joins, chained joins, table aliases, foreign key enforcement, aggregates, persistent secondary indexes, nested transactions, BLOBs and general SQL expressions are unsupported. File operations are synchronous.

## Run the standalone REST app

The kit builder derives `examples/portable_gran_tasks.gran` from the existing task API, switching its storage calls and default filename. The generated file ships with both local kits. From inside the kit run the following commands.

~~~sh
./gran build --standalone examples/portable_gran_tasks.gran -o tasks
./tasks 8081 tasks.gsql requests.log
~~~

Follow the [task API walkthrough](native-services.md#run-the-sqlite-rest-api) to create and list tasks. Restart with the same `.gsql` path to check persistence. The server listens only on loopback.
