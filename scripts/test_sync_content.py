import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import sync_content as sync


class ContentTest(unittest.TestCase):
    def test_collects_payload_without_losing_markdown(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'modules').mkdir()
            (root / 'datasets').mkdir()
            label = '## Checklist\n\n- [ ] {#step-one} Check this\n'
            (root / 'modules/a.md').write_text('---\nid: a\norder: 1\ntitle: A\nminutes: 5\nwalkaways: [1, 3]\nsummary: >\n  A summary.\n---\n' + label)
            (root / 'datasets/a.csv').write_bytes(b'id,name\r\n1,Practice\r\n')
            (root / 'sources.json').write_text('[{"id":"a","title":"A","publisher":"P","url":"https://example.org","verified_on":"2026-02-01","covers":"Policy","key_points":["One"]}]')
            (root / 'glossary.md').write_text('## Sample\nDefinition\n')
            rows = sync.collect(root)
            self.assertEqual(rows['modules'][0]['body_md'], label)
            self.assertEqual(rows['modules'][0]['ord'], 1)
            self.assertEqual(rows['modules'][0]['walkaways'], [1, 3])
            self.assertEqual(rows['datasets'][0]['csv_text'], 'id,name\r\n1,Practice\r\n')
            self.assertEqual(rows['sources'][0]['key_points'], ['One'])
            self.assertEqual(rows['course_pages'][0]['id'], 'glossary')

    def test_duplicate_steps_fail_before_upload(self):
        with TemporaryDirectory() as directory:
            file = Path(directory) / 'a.md'
            file.write_text('---\nid: a\norder: 1\ntitle: A\nminutes: 1\nwalkaways: [1]\nsummary: A\n---\n- [ ] {#same} First\n- [ ] {#same} Second\n')
            with self.assertRaisesRegex(ValueError, 'duplicate checklist'):
                sync.read_module(file)


if __name__ == '__main__':
    unittest.main()
