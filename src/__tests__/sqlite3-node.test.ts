import { expect, test } from 'vitest';
import sqlite3InitModule from '../node';
import type { SqlValue } from '../index';

test('returns counts, sizes and values as plain numbers', async () => {
  const { capi, oo1, wasm } = await sqlite3InitModule();
  const db = new oo1.DB(':memory:');
  const stmt = db.prepare("SELECT printf('%050d', 1), $param");

  try {
    db.exec('CREATE TABLE t(a)');
    db.exec(
      'INSERT INTO t WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<42) SELECT x FROM c',
    );

    // `npm run check-types` rejects comparing a `Sqlite3Result` with a literal
    // which is no result code, so these also check the declared return types.
    expect(db.changes() === 42).toBe(true);
    expect(db.openStatementCount() === 1).toBe(true);
    expect(capi.sqlite3_bind_parameter_index(stmt, '$param') === 1).toBe(true);

    stmt.step();
    const value = capi.sqlite3_column_value(stmt, 0);
    expect(capi.sqlite3_value_bytes(value) === 50).toBe(true);

    const ptr = wasm.alloc(8);
    try {
      wasm.poke32(ptr, 123456);
      expect(wasm.peek32(ptr) === 123456).toBe(true);
      expect(wasm.peek(ptr, 'i32') === 123456).toBe(true);
      wasm.poke64(ptr, 2n ** 60n);
      const int64: bigint = wasm.peek(ptr, 'i64');
      expect(int64).toBe(2n ** 60n);
      const size: number = wasm.sizeofIR('i32');
      const ptrSize: number = wasm.sizeofIR('*');
      expect([size, ptrSize]).toEqual([4, 4]);
    } finally {
      wasm.dealloc(ptr);
    }

    const ppSession = wasm.allocPtr(1);
    try {
      expect(capi.sqlite3session_create(db, 'main', ppSession)).toBe(capi.SQLITE_OK);
      const session = wasm.peekPtr(ppSession);
      const memoryUsed: bigint = capi.sqlite3session_memory_used(session);
      expect(typeof memoryUsed).toBe('bigint');
      capi.sqlite3session_delete(session);
    } finally {
      wasm.dealloc(ppSession);
    }
  } finally {
    stmt.finalize();
    db.close();
  }
});

test('Node.js build sanity check', async () => {
  const sqlite3 = await sqlite3InitModule();

  // 1. Create a database
  const db = new sqlite3.oo1.DB(':memory:');
  expect(db.isOpen()).toBe(true);

  try {
    // 2. Create a table
    db.exec('CREATE TABLE test (id INTEGER PRIMARY KEY, name TEXT)');

    // 3. Insert data
    db.exec({
      sql: 'INSERT INTO test (name) VALUES (?), (?)',
      bind: ['Alice', 'Bob'],
    });

    // 4. Query data
    const rows: Record<string, SqlValue>[] = [];
    db.exec({
      sql: 'SELECT * FROM test ORDER BY id',
      rowMode: 'object',
      callback: (row: Record<string, SqlValue>) => {
        rows.push(row);
      },
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ id: 1, name: 'Alice' });
    expect(rows[1]).toEqual({ id: 2, name: 'Bob' });

    // 5. Delete data
    db.exec('DELETE FROM test WHERE id = 1');
    const rowsAfterDelete = db.selectArrays('SELECT count(*) FROM test');
    expect(rowsAfterDelete[0][0]).toBe(1);

    // 6. Joins
    db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, product TEXT)');
    db.exec("INSERT INTO orders (user_id, product) VALUES (2, 'Laptop'), (2, 'Mouse')");

    const joinedRows: Record<string, SqlValue>[] = [];
    db.exec({
      sql: `
        SELECT test.name, orders.product
        FROM test
        INNER JOIN orders ON test.id = orders.user_id
        ORDER BY orders.product
      `,
      rowMode: 'object',
      callback: (row: Record<string, SqlValue>) => {
        joinedRows.push(row);
      },
    });
    expect(joinedRows).toHaveLength(2);
    expect(joinedRows[0]).toEqual({ name: 'Bob', product: 'Laptop' });
    expect(joinedRows[1]).toEqual({ name: 'Bob', product: 'Mouse' });

    // 7. Common Table Expressions (CTE)
    const cteRows = db.selectArrays(`
      WITH RECURSIVE cnt(x) AS (
        SELECT 1
        UNION ALL
        SELECT x+1 FROM cnt LIMIT 5
      )
      SELECT x FROM cnt
    `);
    expect(cteRows).toHaveLength(5);
    expect(cteRows[4][0]).toBe(5);

    // 8. Virtual Tables (FTS5)
    // Most SQLite builds include FTS5 by default
    db.exec('CREATE VIRTUAL TABLE documents USING fts5(content)');
    db.exec(
      "INSERT INTO documents (content) VALUES ('The quick brown fox'), ('Jumped over the lazy dog')",
    );
    const ftsRows = db.selectArrays("SELECT content FROM documents WHERE documents MATCH 'fox'");
    expect(ftsRows).toHaveLength(1);
    expect(ftsRows[0][0]).toBe('The quick brown fox');

    // 9. Transactions
    db.transaction(() => {
      db.exec("INSERT INTO test (name) VALUES ('Charlie')");
      // Verify inside transaction
      expect(db.selectValue("SELECT count(*) FROM test WHERE name = 'Charlie'")).toBe(1);
    });
    expect(db.selectValue("SELECT count(*) FROM test WHERE name = 'Charlie'")).toBe(1);

    // 10. Subqueries
    const subqueryResult = db.selectValue(`
      SELECT name FROM test WHERE id = (SELECT user_id FROM orders WHERE product = 'Laptop')
    `);
    expect(subqueryResult).toBe('Bob');

    // 12. Feature Functionality Tests
    // Math functions
    expect(db.selectValue('SELECT cos(0)')).toBe(1);
    expect(db.selectValue('SELECT log2(8)')).toBe(3);

    // Percentile
    db.exec('CREATE TABLE p_percentile(x); INSERT INTO p_percentile VALUES (1),(2),(3),(4),(5);');
    expect(db.selectValue('SELECT percentile(x, 50) FROM p_percentile')).toBe(3);

    // DQS=0
    expect(() => {
      db.exec('SELECT "non_existent_column"');
    }).toThrow(/no such column/);

    // Virtual Tables and special functions
    expect(db.selectArrays('SELECT * FROM sqlite_dbpage LIMIT 1').length).toBeGreaterThanOrEqual(0);

    db.exec('CREATE VIRTUAL TABLE rtree_test USING rtree(id, minX, maxX, minY, maxY)');
    db.exec('INSERT INTO rtree_test VALUES (1, 0, 10, 0, 10)');
    expect(db.selectValue('SELECT id FROM rtree_test')).toBe(1);

    db.exec('CREATE TABLE off_test(id); INSERT INTO off_test VALUES (1);');
    expect(typeof db.selectValue('SELECT sqlite_offset(id) FROM off_test')).toBe('number');

    // 13. Blobs
    const blobData = new Uint8Array([0x00, 0xff, 0xaa, 0x55]);
    db.exec({
      sql: 'CREATE TABLE blobs (data BLOB)',
    });
    db.exec({
      sql: 'INSERT INTO blobs (data) VALUES (?)',
      bind: [blobData],
    });
    const retrievedBlob = db.selectValue('SELECT data FROM blobs');
    expect(retrievedBlob).toBeInstanceOf(Uint8Array);
    expect(retrievedBlob).toEqual(blobData);

    // 14. Error handling
    expect(() => {
      db.exec('INVALID SQL');
    }).toThrow();

    db.exec('CREATE TABLE unique_test (id INTEGER PRIMARY KEY)');
    db.exec('INSERT INTO unique_test VALUES (1)');
    expect(() => {
      db.exec('INSERT INTO unique_test VALUES (1)');
    }).toThrow(/UNIQUE constraint failed/);
  } finally {
    // 11. Close the database
    db.close();
    expect(db.isOpen()).toBe(false);
  }
});
