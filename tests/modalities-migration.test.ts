import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { FORMAT_IDS, PUZZLE_IDS, attemptCount, formatsFor } from '../lib/modalities.ts';

const migrationDir = new URL('../db/', import.meta.url);
const migrationName = '011_modalities.sql';

test('migration widens format constraints without changing existing rounds or submissions', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const schema = `cubo_test_modalities_${randomUUID().replaceAll('-', '')}`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET LOCAL search_path TO "${schema}"`);
    for (const file of (await readdir(migrationDir)).filter(file => /^\d+.*\.sql$/.test(file) && file < migrationName).sort()) {
      await db.query(await readFile(new URL(file, migrationDir), 'utf8'));
    }
    const { rows: [user] } = await db.query(`INSERT INTO users(email,password_hash,display_name) VALUES('test@example.invalid','unused','Teste') RETURNING id`);
    const { rows: [event] } = await db.query(`INSERT INTO events(owner_id,name,registration_open,registration_close)
      VALUES($1,'Evento','2026-10-01','2026-10-02') RETURNING id`, [user.id]);
    await db.query('INSERT INTO participants(event_id,user_id) VALUES($1,$2)', [event.id, user.id]);
    const round = (puzzle: string, format: string, scrambles: number, multiCubeCount?: number) => {
      const values = [event.id, puzzle, format, JSON.stringify(Array(scrambles).fill('R U R\''))];
      return db.query(`INSERT INTO rounds(event_id,name,puzzle,format,opens_at,closes_at,scrambles${multiCubeCount === undefined ? '' : ',multi_cube_count'})
        VALUES($1,'Rodada',$2,$3,'2026-10-02','2026-10-03',$4${multiCubeCount === undefined ? '' : ',$5'}) RETURNING *`,
        multiCubeCount === undefined ? values : [...values, multiCubeCount]);
    };
    const submit = async (roundId: string, count: number, average: number | null, best: number) => {
      await db.query('INSERT INTO registrations(event_id,round_id,user_id) VALUES($1,$2,$3)', [event.id, roundId, user.id]);
      return db.query(`INSERT INTO submissions(round_id,user_id,attempts,average_cs,best_cs)
        VALUES($1,$2,$3,$4,$5) RETURNING attempts,average_cs,best_cs`,
        [roundId, user.id, JSON.stringify(Array(count).fill({ timeCs: best, penalty: 'NONE' })), average, best]);
    };
    const expectCheckViolation = async (reject: () => Promise<unknown>) => {
      await db.query('SAVEPOINT invalid_modality');
      try { await assert.rejects(reject, { code: '23514' }); }
      finally { await db.query('ROLLBACK TO SAVEPOINT invalid_modality'); await db.query('RELEASE SAVEPOINT invalid_modality'); }
    };

    const { rows: [legacyRound] } = await round('pyram', 'MO3', 3);
    const { rows: [legacySubmission] } = await submit(legacyRound.id, 3, 2000, 1900);
    await expectCheckViolation(() => round('clock', 'AO5', 5));
    await db.query(await readFile(new URL(migrationName, migrationDir), 'utf8'));
    const { rows: [preservedRound] } = await db.query('SELECT * FROM rounds WHERE id=$1', [legacyRound.id]);
    assert.deepEqual(preservedRound, { ...legacyRound, multi_cube_count: 2 });
    assert.deepEqual((await db.query('SELECT attempts,average_cs,best_cs FROM submissions WHERE round_id=$1', [legacyRound.id])).rows, [legacySubmission]);

    for (const puzzle of PUZZLE_IDS) {
      for (const format of FORMAT_IDS) {
        const count = attemptCount(format);
        if (!formatsFor(puzzle).includes(format)) {
          await expectCheckViolation(() => round(puzzle, format, count));
          continue;
        }
        const { rows: [newRound] } = await round(puzzle, format, count);
        assert.equal(newRound.multi_cube_count, 2);
        await expectCheckViolation(() => round(puzzle, format, count + 1));
      }
    }
    for (const count of [1, 2]) {
      const { rows: [newRound] } = await round('333mbf', count === 1 ? 'BO1' : 'BO2', count, 20);
      assert.equal(newRound.multi_cube_count, 20);
      assert.equal((await submit(newRound.id, count, null, 970020101)).rows[0].attempts.length, count);
    }
    const { rows: [fmcRound] } = await round('333fm', 'MO3', 3);
    const fmcSubmission = await submit(fmcRound.id, 3, 23.33, 22);
    assert.equal(fmcSubmission.rows[0].average_cs, 23.33);
    assert.equal(fmcSubmission.rows[0].best_cs, 22);
    for (const value of [Infinity, NaN, -1]) {
      await expectCheckViolation(() => db.query('UPDATE submissions SET average_cs=$1 WHERE round_id=$2', [value, fmcRound.id]));
    }
    for (const count of [1, 21]) await expectCheckViolation(() => round('333mbf', 'BO1', 1, count));
    for (const count of [0, 4, 6]) {
      const { rows: [newRound] } = await round('clock', 'AO5', 5);
      await expectCheckViolation(() => submit(newRound.id, count, null, 1800));
    }
    await expectCheckViolation(() => round('fto', 'AO5', 5));
  } finally {
    try { await db.query('ROLLBACK'); } finally { await db.end(); }
  }
});
