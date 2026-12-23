import { expect, test } from 'vitest';
import sqlite3InitModule from '../node';
import type { SqlValue } from '../index';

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

test('implements a virtual table with vtab.setupModule()', async () => {
  const { capi, oo1, vtab } = await sqlite3InitModule();
  const db = new oo1.DB(':memory:');
  const rowids = new Map<number, number>();
  const last = 3;

  const module = vtab.setupModule({
    catchExceptions: true,
    methods: {
      xCreate: (pDb, _pAux, _argc, _argv, ppVtab) => {
        let rc = 0;
        rc = capi.sqlite3_declare_vtab(pDb, 'CREATE TABLE x(value)');
        if (rc === capi.SQLITE_OK) vtab.xVtab.create(ppVtab);
        return rc;
      },
      xConnect: true,
      xDisconnect: (pVtab) => {
        vtab.xVtab.unget(pVtab)?.dispose();
        return 0;
      },
      xDestroy: true,
      xBestIndex: (_pVtab, pIdxInfo) => {
        const info = vtab.xIndexInfo(pIdxInfo);
        const constraint = info.nthConstraint(0);
        const usage = info.nthConstraintUsage(0);
        if (constraint && usage && constraint.$op === capi.SQLITE_INDEX_CONSTRAINT_EQ) {
          usage.$argvIndex = 1;
          info.$idxNum = 1;
        }
        info.$estimatedCost = 10;
        info.dispose();
        return 0;
      },
      xOpen: (_pVtab, ppCursor) => {
        rowids.set(vtab.xCursor.create(ppCursor).pointer, 1);
        return 0;
      },
      xClose: (pCursor) => {
        rowids.delete(pCursor);
        vtab.xCursor.dispose(pCursor);
        return 0;
      },
      xFilter: (pCursor, idxNum, _idxStr, argc, argv) => {
        const [first] = capi.sqlite3_values_to_js(argc, argv, true);
        rowids.set(pCursor, idxNum === 1 ? Number(first) : 1);
        return 0;
      },
      xNext: (pCursor) => {
        rowids.set(pCursor, rowids.get(pCursor)! + 1);
        return 0;
      },
      xEof: (pCursor) => (rowids.get(pCursor)! > last ? 1 : 0),
      xColumn: (pCursor, pContext) => {
        capi.sqlite3_result_int(pContext, rowids.get(pCursor)!);
        return 0;
      },
      xRowid: (pCursor, pRowid) => {
        vtab.xRowid(pRowid, rowids.get(pCursor)!);
        return 0;
      },
    },
  });

  try {
    expect(module).toBeInstanceOf(capi.sqlite3_module);
    expect(module.$iVersion).toBe(1);
    db.checkRc(capi.sqlite3_create_module(db, 'counter', module, 0));
    db.exec('CREATE VIRTUAL TABLE c USING counter');
    expect(db.selectValues('SELECT value FROM c')).toEqual([1, 2, 3]);
    expect(db.selectValues('SELECT value FROM c WHERE value = 2')).toEqual([2]);
  } finally {
    db.close();
    module.dispose();
  }
});
