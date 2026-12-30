import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runtime } from './php-runtime.mjs';

test('Snapshot Diff parser, refusals, side ordering, pagination, Unraid notify threshold and manual delete', async () => {
    const php = await runtime();
    try {
        php.writeFile('/app/snapshot-diff.php', await readFile('tests/snapshot-diff.php'));
        const r = await php.run({ scriptPath: '/app/snapshot-diff.php' });
        assert.equal(r.errors, '', r.text + '\n' + r.errors);
        assert.equal(r.exitCode, 0, r.text);
        assert.match(r.text, /DIFF_BACKEND_TESTS_OK/);
    } finally {
        php.exit();
    }
});
